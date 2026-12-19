# sometoolkits
mihomo version: mihomo-linux-amd64-v3-v1.19.28

ctrl+shift+p: Preferences: Open Remote Settings (JSON)

/root/.vscode-server/data/Machine/settings.json

{
    "http.proxy": "http://127.0.0.1:7890",
    "http.proxySupport": "override",
    "http.useLocalProxyConfiguration": false
}

codex cli version: [codex-x86_64-unknown-linux-musl.tar.gz](https://github.com/openai/codex/releases/latest/download/codex-x86_64-unknown-linux-musl.tar.gz)

tar -xzf codex.tar.gz

install -m 755 codex-x86_64-unknown-linux-musl /path/to/codex

echo 'export PATH="/path/to/codex:$PATH"' >> ~/.bashrc

codex --version

codex login --device-auth

codex login status

codex --no-daemon

codex app-server --help

codex app-server

ctrl+shift+p: Ports: Focus on Ports View


