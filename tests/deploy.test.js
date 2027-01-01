// 一鍵更新後台：用假的 Google 測，不連網路。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { deploy } = require('../tools/deploy-backend.js');

const ID = 'fake-script-id-'.padEnd(40, 'x');
const KEY = JSON.stringify({ client_id: 'c', client_secret: 'SECRET1', refresh_token: 'SECRET2' });
const OLD = "/**\nconst BACKEND_VERSION = '2000-01-01';\n";
const NEW = "/**\nconst BACKEND_VERSION = '2000-01-02';\n";
const web = (id, n) => ({ deploymentId: id, deploymentConfig: { versionNumber: n, manifestFileName: 'appsscript' }, entryPoints: [{ entryPointType: 'WEB_APP' }] });

function google(opts = {}) {
  const g = {
    files: [{ name: 'appsscript', type: 'JSON', source: '{"timeZone":"Asia/Taipei"}' }, { name: 'Code', type: 'SERVER_JS', source: opts.source || OLD }, { name: 'other', type: 'SERVER_JS', source: 'function x(){}' }],
    versions: { 7: OLD }, deployments: opts.deployments || [{ deploymentId: 'HEAD', deploymentConfig: {} }, web('LIVE', 7)], writes: [], logs: []
  };
  const res = (status, body) => ({ ok: status < 300, status, json: async () => body });
  g.fetch = async (url, o = {}) => {
    if (url.includes('oauth2')) return opts.badKey ? res(400, {}) : res(200, { access_token: 'SECRET3' });
    const p = url.split(ID)[1], body = o.body && JSON.parse(o.body);
    if (o.method !== 'GET') g.writes.push(o.method + ' ' + p);
    if (opts.fail && p.startsWith(opts.fail) && o.method !== 'GET') return res(500, { error: 'SECRET' });
    if (p === '/content' && o.method === 'PUT') { g.files = body.files; return res(200, body); }
    const at = p.match(/^\/content\?versionNumber=(\d+)/);
    if (at) return res(200, { files: [{ name: 'Code', type: 'SERVER_JS', source: g.versions[at[1]] }] });
    if (p === '/content') return res(200, { files: g.files });
    if (p === '/versions') { g.versions[8] = g.files.find(f => f.name === 'Code').source; return res(200, { versionNumber: 8 }); }
    if (p.startsWith('/deployments?')) return res(200, { deployments: g.deployments });
    const d = g.deployments.find(x => p === '/deployments/' + x.deploymentId);
    d.deploymentConfig = body.deploymentConfig; return res(200, d);
  };
  g.run = (more = {}) => deploy(Object.assign({ key: KEY, scriptId: ID, source: NEW, history: [OLD, NEW], fetch: g.fetch, log: m => g.logs.push(m) }, more));
  return g;
}

test('一鍵更新：只換後台那個檔案，原本的部署換成新版本', async () => {
  const g = google();
  assert.strictEqual(await g.run(), 'updated');
  assert.deepStrictEqual(g.files.map(f => f.source), ['{"timeZone":"Asia/Taipei"}', NEW, 'function x(){}']);
  assert.strictEqual(g.deployments[1].deploymentConfig.versionNumber, 8);
  assert.ok(!/SECRET|LIVE|fake-script/.test(g.logs.join()));
  g.writes.length = 0;
  assert.strictEqual(await g.run(), 'current');       // 再按一次不會多做
  assert.deepStrictEqual(g.writes, []);
});

test('一鍵更新：Apps Script 上有沒存回 GitHub 的修改就停下來，勾了蓋掉才做', async () => {
  const g = google({ source: OLD + '// 手動改的\n' });
  await assert.rejects(g.run(), /可能有人直接在那裡改過/);
  assert.deepStrictEqual(g.writes, []);
  assert.strictEqual(await g.run({ overwrite: true }), 'updated');
});

test('一鍵更新：換行格式不同不算修改過', async () => {
  assert.strictEqual(await google({ source: OLD.replace(/\n/g, '\r\n') }).run(), 'updated');
});

test('一鍵更新：找不到後台檔、部署不只一個、金鑰失效都不會動到任何東西', async () => {
  for (const [opts, re] of [[{ source: 'function y(){}' }, /找不到唯一/], [{ deployments: [web('A', 1), web('B', 2)] }, /實際有 2 個/], [{ badKey: true }, /不接受這把金鑰/]]) {
    const g = google(opts);
    await assert.rejects(g.run(), re);
    assert.deepStrictEqual(g.writes, []);
  }
});

test('一鍵更新：做到一半失敗會說清楚，再按一次能接著做完', async () => {
  const opts = { fail: '/deployments' }, g = google(opts);
  await assert.rejects(g.run(), e => /再按一次/.test(e.message) && !/SECRET|LIVE/.test(e.message));
  opts.fail = '';
  assert.strictEqual(await g.run(), 'updated');
  assert.strictEqual(g.deployments[1].deploymentConfig.versionNumber, 8);
});

test('一鍵更新只能手動按，而且只在 main 執行', () => {
  const y = fs.readFileSync(path.join(__dirname, '../.github/workflows/deploy-backend.yml'), 'utf8').replace(/^\s*#.*$/gm, '');
  assert.ok(!/^\s+(push|pull_request|pull_request_target|schedule|workflow_run|repository_dispatch):/m.test(y));
  assert.ok(/if: github\.ref == 'refs\/heads\/main'/.test(y));
});
