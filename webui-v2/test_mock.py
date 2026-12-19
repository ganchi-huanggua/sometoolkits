"""Offline protocol integration tests; no model calls or real Codex data."""
import base64
import json
import os
import subprocess
import shutil
import sys
import tempfile
import time
import unittest
import threading
from http.client import HTTPConnection
from pathlib import Path

from server import App, RPCError, Handler, ThreadingHTTPServer, HERE


def mock():
    threads = {"old": {"id": "old", "name": "VS Code session", "cwd": os.getcwd(),
                       "source": "vscode", "turns": []}}
    active = None
    counter = 0

    def send(d):
        print(json.dumps(d), flush=True)

    def event(method, **params):
        send(dict(method=method, params=params))

    def result(i, value):
        send(dict(id=i, result=value))

    for line in sys.stdin:
        q = json.loads(line)
        method, p, i = q.get("method"), q.get("params", {}), q.get("id")
        if method == "initialize":
            result(i, {"codexHome": os.environ["MOCK_CODEX_HOME"]})
        elif method == "initialized":
            continue
        elif method == "model/list":
            result(i, {"data": [{"model": "test", "defaultReasoningEffort": "low",
                        "supportedReasoningEfforts": [{"reasoningEffort": "low"}],
                        "inputModalities": ["text", "image"]}], "nextCursor": None})
        elif method == "thread/list":
            values = [t for t in threads.values() if t.get("archived", False) == p.get("archived", False)]
            result(i, {"data": values, "nextCursor": None})
        elif method == "thread/start":
            counter += 1
            tid = "new-" + str(counter)
            threads[tid] = {"id": tid, "cwd": p["cwd"], "turns": []}
            result(i, {"thread": threads[tid]})
        elif method in ("thread/read", "thread/resume"):
            result(i, {"thread": threads[p["threadId"]]})
        elif method == "thread/turns/list":
            result(i, {"data": threads[p["threadId"]]["turns"], "nextCursor": None})
        elif method == "thread/name/set":
            threads[p["threadId"]]["name"] = p["name"]
            result(i, {})
        elif method == "thread/archive":
            threads[p["threadId"]]["archived"] = True
            result(i, {})
        elif method == "thread/unarchive":
            threads[p["threadId"]]["archived"] = False
            result(i, {})
        elif method == "thread/delete":
            del threads[p["threadId"]]
            result(i, {})
        elif method == "turn/start":
            assert p["effort"] == "low"
            assert p["approvalPolicy"] == "on-request"
            assert p["sandboxPolicy"]["type"] in ("readOnly", "workspaceWrite")
            tid = p["threadId"]
            turn = {"id": "turn-" + str(len(threads[tid]["turns"])), "status": "inProgress",
                    "items": [{"type":"userMessage", "id":"user", "content":p["input"]}]}
            threads[tid]["turns"].append(turn)
            active = (tid, turn)
            result(i, {"turn": turn})
            event("turn/started", threadId=tid, turn=turn)
            event("item/started", threadId=tid, turnId=turn["id"], item={"type":"commandExecution","id":"cmd","command":"echo test","status":"inProgress"})
            send({"id":"approve-"+tid, "method":"item/commandExecution/requestApproval",
                  "params":{"threadId":tid,"turnId":turn["id"],"itemId":"cmd","command":"echo test"}})
        elif method is None and i and str(i).startswith("approve-"):
            tid, turn = active
            decision = q["result"]["decision"]
            event("serverRequest/resolved", threadId=tid, requestId=i)
            item = {"type":"agentMessage","id":"answer", "text":"Approved: "+decision+"; $x^2$"}
            event("item/agentMessage/delta", threadId=tid, turnId=turn["id"], itemId="answer", delta=item["text"])
            event("item/completed", threadId=tid, turnId=turn["id"], item=item)
            event("turn/diff/updated", threadId=tid, turnId=turn["id"], diff="@@\n-old\n+new")
            turn["items"].append(item)
            turn["status"]="completed"
            event("turn/completed", threadId=tid, turn=turn)
        elif method == "turn/interrupt":
            tid,turn=active
            result(i,{})
            turn["status"]="interrupted"
            event("turn/completed",threadId=tid,turn=turn)
        else:
            send({"id":i,"error":{"code":-32601,"message":"unsupported"}})


class TestApp(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)/"project"
        self.root.mkdir()
        os.environ["MOCK_CODEX_HOME"] = str(Path(self.temp.name)/"codex")
        self.app = App(self.root, [sys.executable, str(Path(__file__).resolve()), "--mock"])
    def tearDown(self):
        self.app.rpc.close()
        self.temp.cleanup()
    def wait(self, job, predicate):
        until=time.monotonic()+8
        while time.monotonic()<until:
            state=self.app.poll(job,0)
            if predicate(state):return state
            time.sleep(0.03)
        self.fail("Timed out: "+str(state))
    def start(self, tid=None, attachments=None):
        return self.app.start(dict(threadId=tid,cwd=str(self.root),model="test",effort="low",
                                   mode="read-only",text="Test",attachments=attachments or []))["jobId"]
    def pending(self, job):
        s=self.wait(job,lambda s:any(e["method"]=="ui/approval" for e in s["events"]))
        return next(e["params"]["token"] for e in s["events"] if e["method"]=="ui/approval")
    def test_approval_resume_history_diff_and_management(self):
        self.assertEqual(self.app.threads(False)[0]["source"],"vscode")
        j=self.start("old");token=self.pending(j)
        with self.assertRaises(ValueError): self.app.decide(token,"acceptForSession")
        self.assertFalse(self.app.poll(j,0)["job"]["done"])
        self.app.decide(token,"decline")
        done=self.wait(j,lambda s:s["job"]["done"])
        self.assertTrue(any(e["method"]=="turn/diff/updated" for e in done["events"]))
        self.assertEqual(self.app.history("old")["turns"][0]["items"][-1]["text"],"Approved: decline; $x^2$")
        j=self.start("old");self.app.decide(self.pending(j),"accept")
        self.wait(j,lambda s:s["job"]["done"])
        self.assertEqual(len(self.app.history("old")["turns"]),2)
        self.app.rpc.call("thread/name/set",{"threadId":"old","name":"Renamed"})
        self.app.rpc.call("thread/archive",{"threadId":"old"})
        self.assertEqual(self.app.threads(True)[0]["name"],"Renamed")
        self.app.rpc.call("thread/unarchive",{"threadId":"old"})
        self.app.rpc.call("thread/delete",{"threadId":"old"})
        self.assertFalse(self.app.threads(False))
    def test_stop_and_upload(self):
        # Actual 1x1 PNG fixture.
        png="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a/1sAAAAASUVORK5CYII="
        image=self.app.upload({"name":"a.png","data":png})
        j=self.start(attachments=[image["id"]]);self.pending(j)
        self.app.interrupt()
        state=self.wait(j,lambda s:s["job"]["done"])
        self.assertEqual(state["job"]["status"],"interrupted")
        items=self.app.history(state["job"]["threadId"])["turns"][0]["items"][0]["content"]
        self.assertEqual(items[-1]["type"],"localImage")
        self.assertTrue(Path(items[-1]["path"]).is_file())
        with self.assertRaises(ValueError):self.app.upload({"name":"bad.png","data":base64.b64encode(b"no").decode()})
    def test_project_scope(self):
        project=self.root/"nested";project.mkdir()
        self.assertIn(str(project.resolve()),self.app.add_project(str(project)))
        self.assertNotIn(str(project.resolve()),self.app.add_project(str(project),True))
        with self.assertRaises(ValueError):self.app.cwd(str(self.root.parent))

    @unittest.skipUnless(shutil.which("pdftotext"), "poppler-utils missing")
    def test_pdf_parse_and_send(self):
        stream=b"BT /F1 12 Tf 30 100 Td (Continual learning) Tj ET"
        objects=[b"<< /Type /Catalog /Pages 2 0 R >>",
                 b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                 b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
                 b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
                 b"<< /Length "+str(len(stream)).encode()+b" >>\nstream\n"+stream+b"\nendstream"]
        pdf=b"%PDF-1.4\n";offsets=[0]
        for i,obj in enumerate(objects,1):
            offsets.append(len(pdf));pdf+=str(i).encode()+b" 0 obj\n"+obj+b"\nendobj\n"
        pos=len(pdf);pdf+=b"xref\n0 6\n0000000000 65535 f \n"
        for x in offsets[1:]:pdf+=("%010d 00000 n \n"%x).encode()
        pdf+=b"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n"+str(pos).encode()+b"\n%%EOF\n"
        uploaded=self.app.upload({"name":"paper.pdf","data":base64.b64encode(pdf).decode()})
        self.assertGreater(uploaded["characters"],0)
        j=self.start(attachments=[uploaded["id"]]);self.app.decide(self.pending(j),"decline")
        state=self.wait(j,lambda s:s["job"]["done"])
        content=self.app.history(state["job"]["threadId"])["turns"][0]["items"][0]["content"]
        self.assertIn("[Page 1]",content[-1]["text"])
        self.assertIn("Continual learning",content[-1]["text"])

    def test_http_auth_and_start(self):
        http=ThreadingHTTPServer(("127.0.0.1",0),Handler)
        http.host="127.0.0.1:"+str(http.server_port)
        http.app=self.app
        http.assets={HERE/"index.html"}
        worker=threading.Thread(target=http.serve_forever,daemon=True);worker.start()
        def get(path,key=None):
            c=HTTPConnection("127.0.0.1",http.server_port,timeout=5)
            c.request("GET",path,headers={"X-Key":key} if key else {})
            r=c.getresponse();data=r.read();c.close();return r.status,data
        try:
            self.assertEqual(get("/")[0],200)
            self.assertEqual(get("/server.py")[0],404)
            self.assertEqual(get("/api/info")[0],403)
            status,data=get("/api/info",self.app.key)
            self.assertEqual(status,200)
            self.assertEqual(json.loads(data)["models"][0]["model"],"test")
            self.assertEqual(get("/api/history?id=old",self.app.key)[0],200)
        finally:
            http.shutdown();http.server_close();worker.join()


if __name__ == "__main__":
    if "--mock" in sys.argv: mock()
    else: unittest.main(verbosity=2)
