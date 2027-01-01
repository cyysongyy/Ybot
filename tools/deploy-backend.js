// 把 ybot-backend.gs 更新到 Apps Script，並讓原本的部署改用新版本（網址不變）。
// 由 .github/workflows/deploy-backend.yml 執行，使用者在 GitHub 按「Run workflow」才會跑。
//
// 這個 repo 是公開的，執行紀錄誰都看得到：不可以印出金鑰、指令碼 ID、部署 ID、網址，
// 也不要把 Google 回傳的內容原封不動印出來。
const fs = require('fs');
const { execFileSync } = require('child_process');

const API = 'https://script.googleapis.com/v1/projects/';
const FILE = 'ybot-backend.gs';
// 貼上時換行和行尾空白可能被改掉，比對時不算差異
const norm = s => String(s).replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').trimEnd();
const versionOf = s => (String(s).match(/^const BACKEND_VERSION = '([^']+)'/m) || [])[1] || '';

function gitHistory() {
  const git = (...a) => execFileSync('git', a, { maxBuffer: 1e9 }).toString();
  return git('log', '--format=%H', '--', FILE).trim().split('\n').filter(Boolean)
    .map(h => { try { return git('show', h + ':' + FILE); } catch (e) { return ''; } }).filter(Boolean);
}

async function deploy({ key, scriptId, source, history, overwrite, fetch, log }) {
  let k;
  try { k = JSON.parse(key); } catch (e) { throw new Error('GAS_KEY 的格式不對，請重新產生一次金鑰'); }
  if (!k || !k.refresh_token || !k.client_id || !k.client_secret) throw new Error('GAS_KEY 內容不完整，請重新產生一次金鑰');
  scriptId = String(scriptId || '').trim();
  if (!/^[\w-]{30,}$/.test(scriptId)) throw new Error('GAS_SCRIPT_ID 的格式不對，請到 Apps Script「專案設定」重新複製「指令碼 ID」');

  const tr = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: k.refresh_token, client_id: k.client_id, client_secret: k.client_secret }).toString()
  });
  const token = tr.ok ? (await tr.json()).access_token : '';
  if (!token) throw new Error('Google 不接受這把金鑰（可能已過期或被撤銷），請重新產生一次金鑰');

  const call = async (what, method, path, body) => {
    const r = await fetch(API + scriptId + path, {
      method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body)
    });
    if (r.ok) return r.json();
    const hint = r.status === 403 ? '：請確認 script.google.com/home/usersettings 的「Google Apps Script API」已開啟，而且金鑰是同一個 Google 帳號產生的'
      : r.status === 404 ? '：找不到專案，請確認 GAS_SCRIPT_ID' : '';
    throw new Error(what + '失敗（' + r.status + '）' + hint);
  };
  const backendFile = files => {
    const hit = (files || []).filter(f => f.type === 'SERVER_JS' && versionOf(f.source));
    if (hit.length !== 1) throw new Error('在 Apps Script 專案裡找不到唯一的 Ybot 後台程式檔，沒有做任何更動');
    return hit[0];
  };

  // 1. 先全部讀完、檢查完，才開始改
  const now = await call('讀取目前程式', 'GET', '/content');
  const file = backendFile(now.files);
  const same = norm(file.source) === norm(source);
  if (!same && !overwrite && !history.some(h => norm(h) === norm(file.source))) {
    throw new Error('Apps Script 上的程式和 GitHub 的每一版都不一樣，可能有人直接在那裡改過。沒有做任何更動。請先告訴 Claude；確定不要那些修改，才勾選「蓋掉」再按一次');
  }
  const deployments = [];
  let page = '';
  do {
    const d = await call('讀取部署', 'GET', '/deployments?pageSize=50' + (page ? '&pageToken=' + encodeURIComponent(page) : ''));
    deployments.push(...(d.deployments || []));
    page = d.nextPageToken || '';
  } while (page);
  const live = deployments.filter(d => d.deploymentConfig && d.deploymentConfig.versionNumber && (d.entryPoints || []).some(e => e.entryPointType === 'WEB_APP'));
  if (live.length !== 1) throw new Error('預期只有一個網頁應用程式部署，實際有 ' + live.length + ' 個，不確定要更新哪一個。沒有做任何更動');
  const target = live[0];
  if (same) {
    const cur = await call('讀取部署中的程式', 'GET', '/content?versionNumber=' + target.deploymentConfig.versionNumber);
    if (norm(backendFile(cur.files).source) === norm(source)) { log('已經是最新版 ' + versionOf(source) + '，不用更新'); return 'current'; }
  }

  // 2. 只換掉後台那一個檔案，其他檔案和設定檔原樣送回（這個 API 會刪掉沒送的檔案）
  if (!same) {
    await call('更新程式', 'PUT', '/content', { files: now.files.map(f => ({ name: f.name, type: f.type, source: f === file ? source : f.source })) });
  }
  const after = '程式已經更新，但部署還沒換成新版。再按一次就會接著做完。';
  try {
    const v = await call('建立版本', 'POST', '/versions', { description: 'Ybot ' + versionOf(source) });
    const d = await call('更新部署', 'PUT', '/deployments/' + target.deploymentId, {
      deploymentConfig: { scriptId, versionNumber: v.versionNumber, manifestFileName: target.deploymentConfig.manifestFileName || 'appsscript', description: 'Ybot ' + versionOf(source) }
    });
    if (!d.deploymentConfig || d.deploymentConfig.versionNumber !== v.versionNumber) throw new Error('部署的版本沒有換成新版');
  } catch (e) { throw new Error(e.message + '。' + after); }
  log('✅ 後台已更新到 ' + versionOf(source) + '（原本是 ' + versionOf(file.source) + '），網址不變');
  return 'updated';
}

module.exports = { deploy };

if (require.main === module) {
  const say = m => { console.log(m); if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, m + '\n'); };
  const { GAS_KEY, GAS_SCRIPT_ID, OVERWRITE } = process.env;
  Promise.resolve().then(() => {
    if (!GAS_KEY || !GAS_SCRIPT_ID) throw new Error('還沒設定 GAS_KEY 或 GAS_SCRIPT_ID');
    return deploy({ key: GAS_KEY, scriptId: GAS_SCRIPT_ID, source: fs.readFileSync(FILE, 'utf8'), history: gitHistory(), overwrite: OVERWRITE === 'true', fetch, log: say });
  }).catch(e => { say('❌ ' + e.message); process.exitCode = 1; });
}
