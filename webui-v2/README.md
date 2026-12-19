# Research Desk · Codex WebUI V2

Private, single-user client for Codex App Server, using an existing ChatGPT login.
English interface. Python 3.8+, no Node.js runtime, no API key required if Codex
is already authenticated. Designed for the Linux server and SSH tunnel setup
used by V1. Native Codex sessions stay in the existing CODEX_HOME.

## Upgrade from V1

Stop V1 with Ctrl+C (only the Python WebUI process). Upload this ZIP to
`/liuhezhao/codex`, then:

```bash
cd /liuhezhao/codex
mkdir -p webui-v2
python3 -m zipfile -e research-ui-v2.zip webui-v2
cd webui-v2
python3 --version
codex login status
cp -a ../webui/vendor .
python3 test_mock.py
```

If the old vendor folder is missing or incomplete, run `python3 assets.py`
with the network proxy enabled. Alternatively run assets.py on Windows and
copy the vendor folder over. V2 uses the same markdown-it and KaTeX assets.

For paper parsing, install Poppler on Ubuntu 20.04 if missing:

```bash
command -v pdftotext || (apt update && apt install -y poppler-utils)
pdftotext -v
```

If not permitted to install packages, skip PDF attachments until pdftotext
is available; all other features can still be used.

Launch in the intended project root (adjust as desired):

```bash
cd /liuhezhao
python3 /liuhezhao/codex/webui-v2/server.py --root /liuhezhao
```

Keep your existing SSH forwarding to remote 127.0.0.1:8765. For example on
Windows: `ssh -N -L 127.0.0.1:8765:127.0.0.1:8765 YOUR_SSH_HOST`.
Open the complete NEW URL printed by V2 (including the random fragment key).
Do not share the key. A different port is available via `--port 8766`, with
both ends of your SSH forwarding changed to 8766.

## Operation

- New conversation starts a new native Codex thread on first send.
- Sidebar searches titles, filters by bookmarked workspace, and switches
  between Active and Archived sessions. It includes CLI, VS Code, App Server
  and exec sessions discoverable by Codex in the same CODEX_HOME and provider.
- Select a session to load its persisted history. Rename, Archive, Restore,
  and Delete use native App Server methods. Delete is irreversible and
  requires confirmation. A backend returning unsupported-method errors
  requires an updated Codex package for that operation.
- Add or remove workspace bookmarks with + / −. The root is always retained.
  Bookmarks are not file-system mounts and removing one does not remove files.
  Directory selection resolves symlinks and requires an existing directory
  below --root. This checks the chosen cwd, not all possible filesystem reads.
- Model and Reasoning use the results of model/list at startup, including
  per-model reasoning choices. Switch either before sending a new turn.
- Read only is the default. Workspace write allows automatic commands and
  edits permitted by the Codex sandbox. Both request explicit approval when
  Codex sends a command or file-change approval request. "Allow once" can
  approve an escalation, potentially with the current OS user's permissions.
  Not every command requires approval under the on-request policy. Unsupported
  request types are rejected. Pending approvals are normally declined after
  five minutes. Stop uses turn/interrupt.
- Attach PDF, PNG, JPEG or WebP. PDF files are parsed by pdftotext with layout
  and page markers. This is text extraction, not OCR or full-page multimodal
  PDF understanding. For figures, scanned pages and complex equations,
  attach screenshots separately. Limit 20 MiB per file, 120,000 extracted
  characters per PDF, 180,000 total prompt characters; oversized input is
  rejected rather than silently truncated. Images are native localImage inputs.
- In a message, use LaTeX copy buttons on equations and code copy buttons
  on fenced blocks. Markdown and math render at completion (streamed plaintext
  is shown while generating). Markdown math accepts dollar and bracket delimiters.
- Tool cards are collapsible; commands show output and file changes display
  colored unified diffs. Aggregated diffs come from turn/diff/updated.
  History displays saved fileChange items when present (not reconstructed
  git diffs for unrelated shell changes).
- Export .md downloads the conversation currently displayed, including
  available tool cards. For the full saved history, reopen the conversation
  in the sidebar before exporting.

## Data and safety

Use a private SSH tunnel and trusted project/configuration. Do not expose the
HTTP server publicly. The HTTP origin and Host are validated and API requests
require the random fragment key. This is a single-user app and only one active
turn is supported. Avoid using several clients to edit the same thread at once.
Restarting the browser reattaches to the active job when possible. A new
thread is displayed if idle; select a saved thread to resume. Browser
disconnection alone does not cancel a turn.

V2 does not touch auth.json, config.toml, ordinary session data or V1 files.
Workspace bookmarks are in CODEX_HOME/research-webui/projects.json. Image
uploads remain under CODEX_HOME/research-webui/uploads so the original
input can be referenced; PDF text becomes part of the Codex conversation and
the uploaded PDF copy is removed after parsing. Unsent image uploads also
remain on disk. Deleting a thread does not automatically delete its image
files. Review and clean this uploads folder separately if desired. Attachment
text and images can be sent to the model provider; use only data you're
authorized to share. Running as root increases consequences of an approved
escalation. Prefer a regular user where feasible. If sandboxing fails due to
container namespace restrictions, investigate the sandbox instead of
disabling it.

## Verification

`python3 test_mock.py` uses a simulated subprocess and temporary directories;
it does not touch your real sessions or consume your model quota. It checks
session resume, history and deletion, approvals, diff events, interruption,
uploaded image forwarding, project scope, authenticated HTTP routes and PDF
parsing when Poppler is present. Python syntax and JS syntax are checked.
The actual v0.179.0 App Server and account must be verified on the server.
Local dependency downloads were blocked during development, so live browser
rendering with the real KaTeX/markdown-it files has not been verified.

Deployment smoke test: create a new read-only thread, select a model and effort,
ask for an equation and code block, copy each, attach a small paper and image,
reopen it through the sidebar, export markdown. Then test a disposable Git
folder in workspace-write mode. Approval prompts are conditional on Codex's
policy; lack of a prompt for an allowed sandbox command is normal.

To roll back, stop V2 and launch the original /liuhezhao/codex/webui/server.py.
