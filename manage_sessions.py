import json
import subprocess
from datetime import datetime

p = subprocess.Popen(
    ["codex", "app-server"],
    stdin=subprocess.PIPE,
    stdout=subprocess.PIPE,
    stderr=subprocess.DEVNULL,
    text=True
)

request_id = 0


def send(data):
    p.stdin.write(json.dumps(data) + "\n")
    p.stdin.flush()


def rpc(method, params):
    global request_id

    request_id += 1

    send({
        "id": request_id,
        "method": method,
        "params": params
    })

    while True:
        line = p.stdout.readline()

        if not line:
            raise RuntimeError("App Server exited")

        data = json.loads(line)

        if data.get("id") != request_id or "method" in data:
            continue

        if "error" in data:
            raise RuntimeError(data["error"])

        return data["result"]


def initialize():
    rpc("initialize", {
        "clientInfo": {
            "name": "session_manager",
            "version": "1.0.0"
        }
    })

    send({
        "method": "initialized",
        "params": {}
    })


def get_sessions(archived=False):
    sessions = []
    cursor = None

    while True:
        result = rpc("thread/list", {
            "limit": 100,
            "cursor": cursor,
            "archived": archived,
            "sourceKinds": [
                "cli", "vscode", "appServer", "exec"
            ]
        })

        sessions.extend(result["data"])

        cursor = result.get("nextCursor")

        if not cursor:
            break

    return sessions


try:
    initialize()

    sessions = []

    for archived in [False, True]:
        for item in get_sessions(archived):
            sessions.append((item, archived))

    print(f"\Found {len(sessions)} sessions\n")

    for i, (item, archived) in enumerate(sessions, 1):
        title = item.get("name") or item.get("preview") or ""
        title = " ".join(title.split())[:80]

        time = datetime.fromtimestamp(
            item["updatedAt"]
        ).strftime("%Y-%m-%d %H:%M")

        print(f"[{i}] {title}")
        print(f"    source: {item.get('source', 'unknown')}")
        print(f"    time: {time}")
        print(f"    work dir: {item.get('cwd', '')}")
        print(f"    status: {'archived' if archived else 'active'}")
        print(f"    ID: {item['id']}")
        print()

    choice = input(
        "Enter the IDs wish to permanently delete, separated by spaces; press Enter to exit: "
    ).strip()

    if choice:
        numbers = sorted(set(map(int, choice.split())))

        if any(i < 1 or i > len(sessions) for i in numbers):
            raise ValueError("Out of range")

        print("\nThe following conversation and its sub-conversations are about to be permanently deleted:")

        for i in numbers:
            item = sessions[i - 1][0]
            print(i, item.get("name") or item.get("preview", "")[:80])

        confirm = input("\nEnter DELETE to confirm the operation: ")

        if confirm == "DELETE":
            for i in numbers:
                item = sessions[i - 1][0]

                rpc("thread/delete", {
                    "threadId": item["id"]
                })

                print(f"Delete session: {item['id']}")
        else:
            print("Cancel operation")

finally:
    p.terminate()
    p.wait()