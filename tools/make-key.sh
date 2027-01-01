#!/usr/bin/env bash
# 產生「一鍵更新後台」用的金鑰（GAS_KEY）。在 Google Cloud Shell 執行。
# 只要求兩種權限：修改 Apps Script 專案、修改部署。讀不到信件和雲端硬碟。
set -euo pipefail
umask 077
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
cd "$d"
echo '{"scriptId":"not-used"}' > .clasp.json
echo '{"timeZone":"Asia/Taipei","oauthScopes":["https://www.googleapis.com/auth/script.projects","https://www.googleapis.com/auth/script.deployments"]}' > appsscript.json
HOME="$d" npx -y @google/clasp@3.4.1 login --no-localhost --use-project-scopes
echo
echo '===== 下面這一整行就是 GAS_KEY，只貼到 GitHub，不要截圖、不要傳給任何人（包括 Claude）====='
node -e '
  const t = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).tokens.default;
  if (!t || !t.refresh_token) { console.error("沒有拿到金鑰，請再執行一次"); process.exit(1); }
  console.log(JSON.stringify({ client_id: t.client_id, client_secret: t.client_secret, refresh_token: t.refresh_token }));
' "$d/.clasprc.json"
