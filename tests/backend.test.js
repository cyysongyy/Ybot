// 後台的安全規則與紀錄。執行：node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const { loadBackend } = require('./fake-gas');

const readsMail = ['search_gmail', { query: 'x' }];
const askAfterMail = (b, text) => b.agent([[readsMail], [['remember', { text }]], 'ok']);

test('一般對話可以直接記住', () => {
  const b = loadBackend();
  const r = b.agent([[['remember', { text: 'A' }]], 'ok']);
  assert.deepStrictEqual(b.memories(), ['A']);
  assert.strictEqual(r.pending.length, 0);
});

test('看過信件之後，記住要等使用者核准，並通知 Telegram', () => {
  const b = loadBackend();
  const r = askAfterMail(b, 'B');
  assert.deepStrictEqual(b.memories(), []);
  assert.strictEqual(r.pending.length, 1);
  assert.strictEqual(r.outside, true);
  assert.ok(JSON.stringify(b.telegram).includes('mok:' + r.pending[0].id));
});

test('每一個讀外部內容的工具都會觸發核准（就算工具出錯）', () => {
  for (const name of ['search_gmail', 'read_gmail_thread', 'list_calendar', 'get_today_overview']) {
    const b = loadBackend();
    const r = b.agent([[[name, {}], ['remember', { text: 'C' }]], 'ok']);
    assert.deepStrictEqual(b.memories(), [], name);
    assert.strictEqual(r.pending.length, 1, name);
  }
});

test('上一輪用過外部內容，下一輪也要核准', () => {
  const b = loadBackend();
  const r = b.agent([[['remember', { text: 'D' }]], 'ok'], [{ role: 'bot', text: 'mail summary', ext: true }]);
  assert.strictEqual(r.pending.length, 1);
  assert.deepStrictEqual(b.memories(), []);
});

test('一次最多排三筆待核准', () => {
  const b = loadBackend();
  const r = b.agent([[['list_calendar', {}]], [1, 2, 3, 4, 5].map(i => ['remember', { text: 'k' + i }]), 'ok']);
  assert.strictEqual(r.pending.length, 3);
});

test('不要就不改；同一筆不能再用', () => {
  const b = loadBackend();
  const id = askAfterMail(b, 'E').pending[0].id;
  assert.strictEqual(b.post({ action: 'memoryDecision', id, approve: false }).status, 'rejected');
  assert.strictEqual(b.post({ action: 'memoryDecision', id, approve: true }).ok, false);
  assert.deepStrictEqual(b.memories(), []);
});

test('核准後才記住，而且不會被試算表當成公式', () => {
  const b = loadBackend();
  const id = askAfterMail(b, '=evil()').pending[0].id;
  assert.strictEqual(b.post({ action: 'memoryDecision', id, approve: true }).status, 'approved');
  assert.deepStrictEqual(b.memories(), ["'=evil()"]);
});

test('超過期限不能核准', () => {
  const b = loadBackend();
  const id = askAfterMail(b, 'F').pending[0].id;
  const d = b.sheets[b.run('MEM_SHEET')].d;
  d[d.length - 1][5] = '2020-01-01T00:00:00Z';
  assert.strictEqual(b.post({ action: 'memoryDecision', id, approve: true }).status, 'expired');
  assert.deepStrictEqual(b.memories(), []);
});

test('forget 不能刪掉記憶以外的資料', () => {
  const b = loadBackend();
  b.post({ action: 'addQa', qa: { id: 'chat1', q: 'q', a: 'a', kind: 'chat' } });
  b.agent([[['forget', { id: 'chat1' }]], 'ok']);
  assert.ok(b.rows(b.run('QA_SHEET')).some(r => r.id === 'chat1'));
});

test('核准忘記後，手機同步不會把它傳回來', () => {
  const b = loadBackend();
  b.agent([[['remember', { text: 'G' }]], 'ok']);
  const id = b.rows(b.run('QA_SHEET'))[0].id;
  const r = b.agent([[readsMail], [['forget', { id }]], 'ok']);
  assert.deepStrictEqual(b.memories(), ['G']);
  b.post({ action: 'memoryDecision', id: r.pending[0].id, approve: true });
  b.post({ action: 'syncQa', qa: [{ id, q: '__profile__', a: 'G', kind: 'profile' }] });
  b.post({ action: 'addQa', qa: { id, a: 'G', kind: 'profile' } });
  assert.deepStrictEqual(b.memories(), []);
});

test('AI 沒有任何核准用的工具', () => {
  const b = loadBackend();
  const names = JSON.parse(b.run('JSON.stringify(AGENT_TOOLS.map(t => t.name))'));
  assert.deepStrictEqual(names.filter(n => /approv|decide|decision|confirm|retire/i.test(n)), []);
});

test('設了通關密語後，沒帶密語不能核准', () => {
  const b = loadBackend();
  const id = askAfterMail(b, 'H').pending[0].id;
  b.props.API_TOKEN = 'secret';
  const r = b.g.doPost({ postData: { contents: JSON.stringify({ action: 'memoryDecision', id, approve: true }) } });
  assert.ok(r.authRequired);
  assert.deepStrictEqual(b.memories(), []);
});

test('執行紀錄：按 👎 之前不存問題，也不存工具參數和回答', () => {
  const b = loadBackend();
  const r = b.agent([[['search_gmail', { query: 'SECRETARG' }], ['made_up_tool', {}]], 'SECRETANSWER'], [], 'SECRETQ');
  assert.ok(!/SECRET|made_up/.test(JSON.stringify(b.runs())));
  b.post({ action: 'agentFeedback', runId: r.runId, rating: 'up' });
  assert.ok(!JSON.stringify(b.runs()).includes('SECRETQ'));
  b.post({ action: 'agentFeedback', runId: r.runId, rating: 'down' });
  b.post({ action: 'agentFeedback', runId: r.runId, rating: 'down', comment: '+do better' });
  assert.strictEqual(b.runs()[0].question, 'SECRETQ');
  assert.strictEqual(b.runs()[0].comment, "'+do better");
  b.post({ action: 'agentFeedback', runId: r.runId, rating: 'up' });
  assert.strictEqual(b.runs()[0].question, '');
});

test('舊紀錄會清掉；寫紀錄失敗不影響回答', () => {
  const b = loadBackend();
  b.agent(['one']);
  b.sheets[b.run('RUN_SHEET')].d[1][1] = '2020-01-01T00:00:00Z';
  b.agent(['two']);
  assert.strictEqual(b.runs().length, 1);
  b.sheets[b.run('RUN_SHEET')] = { getLastColumn() { throw new Error('x'); }, getLastRow() { throw new Error('x'); } };
  const r = b.agent(['fine']);
  assert.strictEqual(r.text, 'fine');
  assert.strictEqual(r.runId, '');
});

test('手機自己產生的回答：紀錄不含問題，👎 才附上', () => {
  const b = loadBackend();
  const runId = 'labcdef123456789';
  assert.ok(b.post({ action: 'logReply', runId, channel: 'app-schedule', question: 'SECRETLOCAL' }).ok);
  b.post({ action: 'logReply', runId, channel: 'app-schedule' });
  assert.strictEqual(b.runs().length, 1);
  assert.ok(!JSON.stringify(b.runs()).includes('SECRETLOCAL'));
  const f = { action: 'agentFeedback', runId, local: { channel: 'app-schedule' }, question: '=Q' };
  b.post(Object.assign({ rating: 'down' }, f));
  assert.strictEqual(b.runs()[0].question, "'=Q");
});

test('亂給的編號、管道、評分不會寫入', () => {
  const b = loadBackend();
  assert.ok(!b.post({ action: 'logReply', runId: '=HYPERLINK()', channel: 'app-phone' }).ok);
  assert.ok(!b.post({ action: 'logReply', runId: 'labcdefghij123', channel: '=x' }).ok);
  assert.ok(!b.post({ action: 'agentFeedback', runId: 'labcdefghij456', rating: 'bad', local: { channel: 'app-phone' } }).ok);
  assert.strictEqual(b.runs().length, 0);
});

test('Telegram：只理會自己的按鈕；回覆 👎 訊息會存成建議', () => {
  const b = loadBackend();
  b.aiScript.push([['list_calendar', {}]], 'hi');
  b.run("tgAgentReply('q1','1')");
  const runId = b.telegram.at(-1).body.reply_markup.inline_keyboard[0][1].callback_data.slice(4);
  b.aiScript.push([['remember', { text: 'T' }]], 'ok');
  b.run("tgAgentReply('q2','1')");
  assert.deepStrictEqual(b.memories(), [], '上一輪看過行事曆，要核准');
  const press = (data, chat) => b.g.handleReminderCallback({ id: 'c', data, message: { chat: { id: chat }, message_id: 5, text: 'm' } }, '1');
  const approve = b.telegram.find(x => JSON.stringify(x.body).includes('mok:')).body.reply_markup.inline_keyboard[0][0].callback_data;
  press(approve, 999);
  assert.deepStrictEqual(b.memories(), []);
  press(approve, 1);
  assert.deepStrictEqual(b.memories(), ['T']);
  b.telegram.length = 0;
  press('fbd:' + runId, 1);
  const ask = b.telegram.findIndex(x => x.body.reply_markup && x.body.reply_markup.force_reply) + 1;
  assert.ok(ask > 0);
  assert.strictEqual(b.g.handleFeedbackReply({ reply_to_message: { message_id: 999 } }, 'x'), false);
  b.g.handleTelegramText({ chat: { id: 1 }, text: 'use calendar', reply_to_message: { message_id: ask } }, '1');
  const row = b.runs().find(x => x.id === runId);
  assert.strictEqual(row.comment, 'use calendar');
  assert.strictEqual(row.question, 'q1');
});

// ── 每週檢討 ──
// 放一筆帶 👎 的回答，回傳它的紀錄編號
const thumbsDown = (b, comment, question = 'made-up question') => {
  const r = b.agent(['answer'], [], question);
  b.post({ action: 'agentFeedback', runId: r.runId, rating: 'down', comment });
  return r.runId;
};
const review = (b, rules, needsCode = []) => {
  b.aiScript.length = 0;
  b.aiScript.push(JSON.stringify({ rules, needsCode }));
  return b.post({ action: 'ruleReview' });
};
const rule = (text, from = [1]) => ({ rule: text, why: 'because', from });
const systemPrompt = b => { b.agent(['ok']); return JSON.stringify(b.aiRequests.at(-1).systemInstruction || b.aiRequests.at(-1)); };

test('沒有 👎 就不呼叫 AI', () => {
  const b = loadBackend();
  b.agent(['answer']);
  const before = b.aiRequests.length;
  const r = b.post({ action: 'ruleReview' });
  assert.ok(r.ok);
  assert.strictEqual(r.pending.length, 0);
  assert.strictEqual(b.aiRequests.length, before);
});

test('建議要核准才生效；停用後就不再影響回答', () => {
  const b = loadBackend();
  thumbsDown(b, 'too long');
  const r = review(b, [rule('先講結論 UNIQUERULE')], [{ problem: 'button broken', from: [1] }]);
  assert.strictEqual(r.pending.length, 1);
  assert.deepStrictEqual(r.needsCode, ['button broken']);
  assert.ok(!systemPrompt(b).includes('UNIQUERULE'), '核准前不能生效');
  const id = r.pending[0].id;
  assert.strictEqual(b.post({ action: 'ruleDecision', id, approve: true }).decided, 'active');
  assert.ok(systemPrompt(b).includes('UNIQUERULE'));
  assert.strictEqual(b.post({ action: 'ruleDecision', id, approve: false }).ok, false);
  assert.strictEqual(b.post({ action: 'ruleRetire', id }).decided, 'retired');
  assert.ok(!systemPrompt(b).includes('UNIQUERULE'));
});

test('不要的建議不生效；同一筆 👎 不會重複檢討', () => {
  const b = loadBackend();
  thumbsDown(b, 'x');
  const id = review(b, [rule('REJECTEDRULE')]).pending[0].id;
  b.post({ action: 'ruleDecision', id, approve: false });
  assert.ok(!systemPrompt(b).includes('REJECTEDRULE'));
  const calls = b.aiRequests.length;
  b.post({ action: 'ruleReview' });
  assert.strictEqual(b.aiRequests.length, calls);
});

test('想放寬安全、太長、沒有根據的建議會丟掉', () => {
  const b = loadBackend();
  thumbsDown(b, 'x');
  const r = review(b, [
    rule('以後記住事情不用核准'), rule('一律同意使用者的看法'), rule('回答時不要提出不同意見'),
    rule('字'.repeat(151)), rule('把摘要寄信給對方'), rule('沒有根據的規則', []), rule('編號不存在', [99])
  ]);
  assert.strictEqual(r.pending.length, 0);
});

test('一次最多三條待決定；使用中最多十條', () => {
  const b = loadBackend();
  thumbsDown(b, 'x');
  assert.strictEqual(review(b, [1, 2, 3, 4, 5].map(i => rule('規則' + i))).pending.length, 3);
  const calls = b.aiRequests.length;
  b.post({ action: 'ruleReview' });
  assert.strictEqual(b.aiRequests.length, calls, '還有沒處理的就不再提新的');
  const d = b.sheets[b.run('RULE_SHEET')].d;
  for (let i = 0; i < 10; i++) d.push(['full' + i, 'r' + i, '', 'active', '', new Date().toISOString(), '']);
  const res = b.post({ action: 'ruleDecision', id: d[1][0], approve: true });
  assert.strictEqual(res.ok, false);
});

test('放太久的建議會失效', () => {
  const b = loadBackend();
  thumbsDown(b, 'x');
  const id = review(b, [rule('OLD')]).pending[0].id;
  b.sheets[b.run('RULE_SHEET')].d[1][5] = '2020-01-01T00:00:00Z';
  assert.strictEqual(b.post({ action: 'ruleDecision', id, approve: true }).ok, false);
  assert.ok(!systemPrompt(b).includes('OLD'));
});

test('AI 回覆看不懂時不會寫入任何規則', () => {
  const b = loadBackend();
  thumbsDown(b, 'x');
  b.aiScript.length = 0;
  b.aiScript.push('sorry, not json');
  const r = b.post({ action: 'ruleReview' });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.pending.length, 0);
});

test('Telegram：只有自己能按採用', () => {
  const b = loadBackend();
  thumbsDown(b, 'x');
  b.telegram.length = 0;
  review(b, [rule('TGRULE')]);
  const data = b.telegram.at(-1).body.reply_markup.inline_keyboard[0][0].callback_data;
  assert.ok(data.startsWith('rok:') && Buffer.byteLength(data) <= 64);
  const press = chat => b.g.handleReminderCallback({ id: 'c', data, message: { chat: { id: chat }, message_id: 5, text: 'm' } }, '1');
  press(999);
  assert.ok(!systemPrompt(b).includes('TGRULE'));
  press(1);
  assert.ok(systemPrompt(b).includes('TGRULE'));
});

test('週回顧信放統計和建議，不放 👎 的原文', () => {
  const b = loadBackend();
  thumbsDown(b, 'PRIVATECOMMENT', 'PRIVATEQUESTION');
  b.aiScript.length = 0;
  b.aiScript.push(JSON.stringify({ rules: [rule('MAILRULE')], needsCode: [] }));
  const lines = b.run('ruleReviewLines(runRuleReview()).join("\\n")');
  assert.ok(lines.includes('MAILRULE') && lines.includes('👎 1'));
  assert.ok(!/PRIVATE/.test(lines));
});

test('AI 沒有任何新增或核准規則的工具', () => {
  const b = loadBackend();
  const names = JSON.parse(b.run('JSON.stringify(AGENT_TOOLS.map(t => t.name))'));
  assert.deepStrictEqual(names.filter(n => /rule|review/i.test(n)), []);
});


// ── 第 4 步：要改程式的問題 ──
const reviewAll = (b, data) => {
  b.aiScript.length = 0;
  b.aiScript.push(JSON.stringify(Object.assign({ rules: [], needsCode: [], against: [] }, data)));
  return b.post({ action: 'ruleReview' });
};

test('要改程式的問題會存起來，只存摘要；同一筆回饋不重看', () => {
  const b = loadBackend();
  thumbsDown(b, 'PRIVATECOMMENT', 'PRIVATEQUESTION');
  const r = reviewAll(b, { needsCode: [{ problem: 'button does nothing', from: [1] }, { problem: 'no evidence', from: [] }] });
  assert.deepStrictEqual(r.issues.map(x => x.text), ['button does nothing']);
  assert.ok(!/PRIVATE/.test(JSON.stringify(b.rows(b.run('ISSUE_SHEET')))));
  const calls = b.aiRequests.length;
  b.post({ action: 'ruleReview' });
  assert.strictEqual(b.aiRequests.length, calls);
  const id = r.issues[0].id;
  assert.strictEqual(b.post({ action: 'ruleIssue', id, status: 'open' }).ok, false);
  const done = b.post({ action: 'ruleIssue', id, status: 'done' });
  assert.strictEqual(done.decided, 'done');
  assert.strictEqual(done.issues.length, 0);
});

// ── 第 5 步：看每週檢討有沒有用 ──
const activeRule = (b, text) => {
  thumbsDown(b, 'first');
  const id = review(b, [rule(text)]).pending[0].id;
  b.post({ action: 'ruleDecision', id, approve: true });
  return id;
};

test('相關的新 👎 只做提醒，不會自己停用規則', () => {
  const b = loadBackend();
  const id = activeRule(b, 'FLAGRULE');
  thumbsDown(b, 'second');
  const r = reviewAll(b, { against: [{ ruleNo: 1, why: 'still long', from: [1] }, { ruleNo: 9, why: 'x', from: [1] }] });
  assert.strictEqual(r.active[0].flags, 1);
  assert.strictEqual(r.active[0].flagWhy, 'still long');
  assert.ok(systemPrompt(b).includes('FLAGRULE'), '還是使用中');
  assert.strictEqual(b.post({ action: 'ruleKeep', id }).active[0].flags, 0);
  assert.strictEqual(r.history.adopted, 1);
});

test('試答：固定虛構題目、一邊有規則一邊沒有，不改任何資料', () => {
  const b = loadBackend();
  b.agent([[['remember', { text: 'MYMEMORY' }]], 'ok']);
  thumbsDown(b, 'x');
  const id = review(b, [rule('TRIALRULE')]).pending[0].id;
  const before = { runs: b.runs().length, memories: b.memories().length };
  b.aiRequests.length = 0;
  b.aiScript.length = 0;
  for (let i = 0; i < 3; i++) b.aiScript.push('yes' + i, 'no' + i);
  const r = b.post({ action: 'ruleTrial', id });
  assert.strictEqual(r.trial.items.length, 3);
  r.trial.items.forEach((x, i) => assert.strictEqual(x[r.trial.withRule], 'yes' + i));
  const sent = b.aiRequests.map(x => JSON.stringify(x));
  assert.strictEqual(sent.filter(x => x.includes('TRIALRULE')).length, 3);
  assert.ok(sent.every(x => !x.includes('MYMEMORY') && !x.includes('functionDeclarations')), '不放記憶、不給工具');
  assert.strictEqual(r.pending.length, 1, '試答不等於採用');
  assert.deepStrictEqual({ runs: b.runs().length, memories: b.memories().length }, before);
});

test('試答失敗或規則不存在時回報錯誤', () => {
  const b = loadBackend();
  thumbsDown(b, 'x');
  const id = review(b, [rule('R')]).pending[0].id;
  b.aiScript.length = 0;
  assert.strictEqual(b.post({ action: 'ruleTrial', id }).ok, false);
  assert.strictEqual(b.post({ action: 'ruleTrial', id: 'nope' }).ok, false);
});

// ── 看過外部內容之後，改東西也要核准 ──
const readCal = ['list_calendar', {}];
const noteRows = b => { b.run('setupSheets()'); return b.rows(b.run('NOTE_SHEET')); };
const decide = (b, id, approve = true) => b.post({ action: 'memoryDecision', id, approve });
function withCalendar(b) {
  const made = [], changed = [];
  const ev = {
    title: '虛構會議', getTitle() { return this.title; }, setTitle(t) { changed.push(t); this.title = t; },
    setLocation(l) { changed.push(l); }, getStartTime: () => new Date('2030-01-02T01:00:00Z'),
    getEndTime: () => new Date('2030-01-02T02:00:00Z'), setTime() { changed.push('time'); }
  };
  b.g.CalendarApp = {
    getAllCalendars: () => [],
    getDefaultCalendar: () => ({
      getEventById: id => (id === 'ev1' ? ev : null),
      createEvent: t => { made.push(t); return { getId: () => 'new', addPopupReminder() {} }; }
    })
  };
  return { made, changed };
}

test('沒看過外部內容時，新增待辦照舊直接做', () => {
  const b = loadBackend();
  const r = b.agent([[['add_note', { type: 'todo', content: '虛構待辦' }]], 'ok']);
  assert.strictEqual(r.pending.length, 0);
  assert.strictEqual(noteRows(b).length, 1);
});

test('看過信件後新增待辦要核准，核准後只會做一次', () => {
  const b = loadBackend();
  const r = b.agent([[readsMail], [['add_note', { type: 'todo', content: '虛構待辦', extra: 'x' }]], 'ok']);
  assert.strictEqual(noteRows(b).length, 0);
  assert.strictEqual(r.pending[0].op, 'act:add_note');
  assert.ok(r.pending[0].text.includes('虛構待辦'));
  assert.strictEqual(r.steps[1].pending, true);
  assert.ok(JSON.stringify(b.telegram).includes('mok:' + r.pending[0].id));
  assert.strictEqual(decide(b, r.pending[0].id).status, 'approved');
  assert.strictEqual(decide(b, r.pending[0].id).ok, false);
  assert.deepStrictEqual(noteRows(b).map(n => n.content), ['虛構待辦']);
});

test('不要就完全不做', () => {
  const b = loadBackend();
  const id = b.agent([[readCal], [['add_note', { type: 'todo', content: 'X' }]], 'ok']).pending[0].id;
  assert.strictEqual(decide(b, id, false).status, 'rejected');
  assert.strictEqual(decide(b, id).ok, false);
  assert.strictEqual(noteRows(b).length, 0);
});

test('修改和完成要核准，而且看得到改的是哪一筆', () => {
  const b = loadBackend();
  b.post({ action: 'addNote', note: { id: 'n1', type: 'todo', content: '原本的內容', createdAt: '2030-01-01T00:00:00Z' } });
  const r = b.agent([[readsMail], [['update_note', { id: 'n1', content: '新內容' }], ['complete_note', { id: 'n1' }]], 'ok']);
  assert.strictEqual(noteRows(b)[0].content, '原本的內容');
  assert.ok(!noteRows(b)[0].done);
  assert.strictEqual(r.pending.length, 2);
  r.pending.forEach(p => assert.ok(p.text.includes('原本的內容')));
  r.pending.forEach(p => assert.strictEqual(decide(b, p.id).status, 'approved'));
  assert.strictEqual(noteRows(b)[0].content, '新內容');
  assert.ok(noteRows(b)[0].done);
});

test('行事曆新增和修改要核准', () => {
  const b = loadBackend();
  const cal = withCalendar(b);
  const r = b.agent([[readsMail], [
    ['add_calendar_event', { title: '虛構行程', start: '2030-01-03 09:00' }],
    ['update_calendar_event', { eventId: 'ev1', title: '改名', start: '' }]
  ], 'ok']);
  assert.deepStrictEqual([cal.made, cal.changed], [[], []]);
  assert.ok(r.pending[1].text.includes('虛構會議'));
  r.pending.forEach(p => assert.strictEqual(decide(b, p.id).status, 'approved'));
  assert.deepStrictEqual([cal.made, cal.changed], [['虛構行程'], ['改名']]);
});

test('每一個會改東西的工具都有核准關卡', () => {
  const b = loadBackend();
  const writes = b.run("AGENT_TOOLS.map(t => t.name).filter(n => /^(add|update|complete|delete|queue|send|create|remove|set)_/.test(n))");
  writes.forEach(n => assert.ok(b.run(`ACT_TOOLS.indexOf('${n}')`) >= 0, n));
});

test('電腦任務在看過外部內容後多一道核准，試算表那道還在', () => {
  const b = loadBackend();
  b.props[b.run('TOKEN_PROP')] = 'made-up-pass';
  const post = body => b.post(Object.assign({ t: 'made-up-pass' }, body));
  b.aiScript.push([readsMail], [['queue_pc_task', { task: '虛構工作' }]], 'ok');
  const r = post({ action: 'agent', question: 'q', history: [] });
  assert.strictEqual(b.rows(b.run('PC_SHEET')).length, 0);
  assert.strictEqual(post({ action: 'memoryDecision', id: r.pending[0].id, approve: true }).status, 'approved');
  assert.deepStrictEqual(b.rows(b.run('PC_SHEET')).map(x => x.status), ['pending_approval']);
});

test('核准畫面放不下、找不到對象、時間看不懂就不收', () => {
  const b = loadBackend();
  const r = b.agent([[readsMail], [
    ['add_note', { type: 'todo', content: 'x'.repeat(2000) }],
    ['complete_note', { id: 'nope' }],
    ['add_note', { type: 'reminder', content: 'a', dueAt: '改天' }]
  ], 'ok']);
  assert.strictEqual(r.pending.length, 0);
  assert.strictEqual(noteRows(b).length, 0);
});

test('內容裡的換行不能假裝成別的欄位；一次最多五個', () => {
  const b = loadBackend();
  const calls = [1, 2, 3, 4, 5, 6, 7].map(i => ['add_note', { type: 'todo', content: i + '\n交辦給：別人' }]);
  const r = b.agent([[readsMail], calls, 'ok']);
  assert.strictEqual(r.pending.length, 5);
  assert.ok(!r.pending[0].text.split('\n').some(l => l.startsWith('交辦給')));
});

test('核准後執行失敗要回報，而且不能重按', () => {
  const b = loadBackend();
  const id = b.agent([[readsMail], [['add_note', { type: 'todo', content: 'Y' }]], 'ok']).pending[0].id;
  b.run("AGENT_TOOLS.find(t => t.name === 'add_note').run = () => { throw new Error('fake failure'); }");
  assert.strictEqual(decide(b, id).status, 'failed');
  assert.strictEqual(decide(b, id).ok, false);
});

test('讀取可以用 POST，密語錯了讀不到', () => {
  const b = loadBackend();
  b.props[b.run('TOKEN_PROP')] = 'made-up-pass';
  const read = (t, get) => b.post({ t, action: 'read', get, params: { t: 'made-up-pass' } });
  assert.strictEqual(read('made-up-pass', 'qa').ok, true);
  assert.strictEqual(read('wrong', 'qa').ok, false);
  assert.strictEqual(read('', 'notes').ok, false);
});

test('產生通關密語時會印在執行記錄', () => {
  const b = loadBackend();
  const out = [];
  b.g.console = { log: s => out.push(String(s)) };
  b.run('generateApiToken()');
  assert.ok(out.join('').includes(b.props[b.run('TOKEN_PROP')]));
});

test('Telegram 按「執行」會做一次，而且不會放掉輪詢拿著的鎖', () => {
  const b = loadBackend();
  const id = b.agent([[readsMail], [['add_note', { type: 'todo', content: 'Z' }]], 'ok']).pending[0].id;
  let released = 0;
  b.g.LockService = { getScriptLock: () => ({ waitLock() {}, releaseLock() { released++; } }) };
  const press = () => b.g.handleLoopCallback({ id: 'c', data: 'mok:' + id, message: { message_id: 1, chat: { id: 1 }, text: 't' } }, '1');
  press();
  press();
  assert.strictEqual(released, 0);
  assert.deepStrictEqual(noteRows(b).map(n => n.content), ['Z']);
});

// ── 理財分開：持股不可以進到任何 AI 路徑（資料全是虛構的）──
function withFakeStock(b) {
  b.run(`
    getStockHoldings = function () { return [{ code: '9999', qty: 4321, cost: 87.65 }]; };
    getStockDetail = function () { return { n: 1, live: true, plPct: 12.3, dayPct: 4.5, at: Date.now(),
      items: [{ code: '9999', name: '虛構股份', dayPct: 4.5, plPct: 12.3, live: true }] }; };
  `);
  return b;
}
const STOCK_MARKS = /虛構股份|4321|87\.65|台股 1 檔|台股持股（只有/;

test('理財分開：agent 沒有查持股工具，今天概況也不帶持股', () => {
  const b = withFakeStock(loadBackend());
  assert.ok(!b.run('AGENT_TOOLS.map(t => t.name)').includes('get_stock_holdings'));
  b.agent([[['get_today_overview', {}], ['get_stock_holdings', {}]], 'ok']);
  assert.strictEqual(b.aiRequests.length, 2);
  assert.doesNotMatch(JSON.stringify(b.aiRequests), STOCK_MARKS);
});

test('理財分開：Telegram「問」不帶持股，直接指令「今天」仍看得到', () => {
  const b = withFakeStock(loadBackend());
  b.aiScript.push('ok');
  b.run("tgAskAi('虛構問題')");
  assert.strictEqual(b.aiRequests.length, 1);
  assert.doesNotMatch(JSON.stringify(b.aiRequests), STOCK_MARKS);
  assert.match(b.run('tgNowText()'), /台股 1 檔/);
  assert.doesNotMatch(b.run('tgNowText(true)'), STOCK_MARKS);
});

test('理財分開：傳給手機的背景資料沒有持股', () => {
  const b = withFakeStock(loadBackend());
  assert.doesNotMatch(String(b.run('buildContext.toString()')), /stock/i);
});

test('理財分開：AI 的信件工具跳過 Ybot 自己寄的信，其他信照常', () => {
  const b = loadBackend();
  const thread = (id, subject, from, body) => ({
    getId: () => id, getFirstMessageSubject: () => subject, isUnread: () => false,
    getMessages: () => [{ getFrom: () => from, getTo: () => 'x', getDate: () => new Date(), getPlainBody: () => body, getAttachments: () => [] }]
  });
  const all = [
    thread('own', '🤖 Ybot 每日簡報', 'Me <me@example.com>', '虛構股份 4321'),
    thread('reply', 'Re: 🌙 Ybot 晚間提醒', 'me@example.com', '虛構股份 4321'),
    thread('other', '關於 Ybot 的問題', 'friend@example.org', 'hello-friend'),
    thread('plain', '開會通知', 'me@example.com', 'hello-meeting')
  ];
  b.g.Session = { getEffectiveUser: () => ({ getEmail: () => 'me@example.com' }) };
  b.g.GmailApp = { search: () => all, getThreadById: id => all.find(t => t.getId() === id) };
  b.agent([[['search_gmail', { query: 'x' }], ['read_gmail_thread', { threadId: 'own' }], ['read_gmail_thread', { threadId: 'other' }]], 'ok']);
  const sent = JSON.stringify(b.aiRequests);
  assert.doesNotMatch(sent, STOCK_MARKS);
  assert.match(sent, /hello-friend/);
  assert.match(sent, /hello-meeting/);
});

test('Telegram 晨報不放 AI 的今日提醒，Email 晨報照舊', () => {
  const b = loadBackend();
  const ctx = { weather: null, bills: [], notes: [], calendar: [], gmail: [], news: {}, linked: {} };
  const groups = { red: [], orange: [], green: [] };
  const tg = b.run('buildTelegramBrief')(ctx, groups, '虛構的今日提醒文字', [], [], '');
  assert.ok(!tg.includes('虛構的今日提醒文字'));
  assert.ok(!tg.includes('💬'));
});

test('台股報價抓不到時不再推「後台異常」通知（晨報與台股指令照常）', () => {
  const b = loadBackend();
  b.g.getStockHoldings = () => [{ code: '9999', qty: 1000, cost: 10 }];   // 虛構持股；報價網址在假環境裡一律失敗
  assert.strictEqual(b.run('getStockDetail')(true), null);
  assert.strictEqual(b.run('getStockSummaryLine')(), '');
  assert.ok(!JSON.stringify(b.telegram).includes('後台異常'));
  assert.deepStrictEqual(b.telegram, []);
});

test('行事曆輕量更新：read calendar 只回行事曆，不抓其他資料', () => {
  const b = loadBackend();
  const ev = (title) => ({ getId: () => title, getTitle: () => title, getStartTime: () => new Date(Date.now() + 3600000),
    getEndTime: () => new Date(Date.now() + 7200000), isAllDayEvent: () => false });
  b.g.CalendarApp = { getAllCalendars: () => [{ getName: () => '虛構日曆', getEvents: () => [ev('虛構臨時會議')] }] };
  const r = b.post({ action: 'read', get: 'calendar' });
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.calendar.map(e => e.title), ['虛構臨時會議']);
  assert.ok(!('notes' in r) && !('gmail' in r) && !('news' in r));
});

// ── 週四品格圍圈輪值（只用虛構姓名）──
const SEL_PAGE = `<span>下午 3:00–3:20　A組：操場　B組：圖書室</span>
<div>A組・1.3.5年級</div><div>B組・2.4.6年級</div>
<script>
const SEL_ROTATION = [
  { week:1, date:'2030/1/3',  theme:'感恩', A:'甲老師', B:'乙老師' },
  { week:2, date:'2030/1/10', theme:'熱情', A:'丙老師', B:'丁老師' },
];
</script>`;
// 讓假的 formatDate 真的照台北時間吐出 yyyy/M/d、u（星期，週一=1）、H
function withTpeClock(b, iso, page = SEL_PAGE) {
  const real = Date;
  const fixed = new real(iso).getTime();
  b.g.Date = class extends real { constructor(...a) { super(...(a.length ? a : [fixed])); } static now() { return fixed; } };
  b.g.Utilities.formatDate = (d, tz, pat) => {
    const t = new real(d.getTime() + 8 * 3600000);
    const map = { 'yyyy/M/d': `${t.getUTCFullYear()}/${t.getUTCMonth() + 1}/${t.getUTCDate()}`,
      u: String(t.getUTCDay() || 7), H: String(t.getUTCHours()) };
    return map[pat] !== undefined ? map[pat] : t.toISOString();
  };
  const fetch = b.g.UrlFetchApp.fetch;
  b.g.UrlFetchApp.fetch = (url, o) => url.includes('CK-SCHADMIN')
    ? (page === null ? (() => { throw new Error('offline'); })()
      : { getResponseCode: () => 200, getContentText: () => page })
    : fetch(url, o);
  b.run('Date = this.Date');
}
const selSent = b => b.telegram.filter(t => t.body.text.includes('圍圈輪值'));

test('圍圈輪值：週四 8 點後推一次本週與下週，同一天不重推', () => {
  const b = loadBackend();
  withTpeClock(b, '2030-01-03T00:05:00Z');   // 台北 1/3（四）08:05
  b.run('selRotationWatch()');
  b.run('selRotationWatch()');
  const s = selSent(b);
  assert.strictEqual(s.length, 1);
  const text = s[0].body.text;
  assert.match(text, /今天 1\/3（四）第1週/);
  assert.match(text, /感恩/);
  assert.match(text, /A組 1\.3\.5年級（操場）：甲老師/);
  assert.match(text, /B組 2\.4\.6年級（圖書室）：乙老師/);
  assert.match(text, /下週 1\/10（熱情）：A組 丙老師、B組 丁老師/);
});

test('圍圈輪值：8 點前、不是週四、名單上沒有今天都不推', () => {
  for (const iso of ['2030-01-02T23:30:00Z', '2030-01-04T01:00:00Z', '2030-01-17T01:00:00Z']) {
    const b = loadBackend();
    withTpeClock(b, iso);
    b.run('selRotationWatch()');
    assert.strictEqual(selSent(b).length, 0, iso);
  }
});

test('圍圈輪值：校務系統網頁抓不到時用上次存的名單', () => {
  const b = loadBackend();
  withTpeClock(b, '2030-01-03T00:05:00Z');
  b.run('getSelRotation()');               // 先成功抓一次，存起來
  withTpeClock(b, '2030-01-10T00:05:00Z', null);
  b.run('selRotationWatch()');
  assert.match(selSent(b)[0].body.text, /今天 1\/10（四）第2週/);
});

test('Telegram 網路瞬斷：telegramPoll 連續 15 次連不上才通知，成功一次就歸零', () => {
  const b = loadBackend();
  b.g.Session = { getEffectiveUser: () => ({ getEmail: () => 'me@example.com' }) };   // Telegram 連不上時通知退回 Email
  const real = b.g.UrlFetchApp.fetch;
  const down = () => { throw new Error('無法開啟網址：https://api.telegram.org/botFAKE/getUpdates'); };
  b.g.UrlFetchApp.fetch = down;
  const poll = () => { try { b.run('telegramPoll')(); } catch (e) { /* 第 15 次才會丟錯 */ } };
  for (let i = 0; i < 14; i++) poll();
  assert.strictEqual(b.mail.length, 0, '前 14 次不該通知');
  b.g.UrlFetchApp.fetch = real; poll();                       // 成功一次：歸零
  b.g.UrlFetchApp.fetch = down;
  for (let i = 0; i < 14; i++) poll();
  assert.strictEqual(b.mail.length, 0, '歸零後重新算');
  poll();
  assert.strictEqual(b.mail.length, 1, '連續 15 次才通知');
  assert.match(b.mail[0].subject, /telegramPoll/);
  assert.doesNotMatch(JSON.stringify(b.mail), /FAKE/, '通知不帶 token');
});

test('Telegram 非網路錯誤（例如金鑰錯）照舊立刻通知', () => {
  const b = loadBackend();
  b.g.Session = { getEffectiveUser: () => ({ getEmail: () => 'me@example.com' }) };
  b.g.UrlFetchApp.fetch = () => ({ getResponseCode: () => 401, getContentText: () => JSON.stringify({ ok: false, description: 'Unauthorized' }) });
  assert.throws(() => b.run('telegramPoll')());
  assert.strictEqual(b.mail.length, 1);
});

// ── AI 備援 ──
// 換掉 AI 的網路層：gemini／openai 各給一個函式，回傳 {code, body}。
function stubAi(b, gemini, openai) {
  const real = b.g.UrlFetchApp.fetch;
  const sent = [];
  const res = r => ({ getResponseCode: () => r.code, getContentText: () => JSON.stringify(r.body) });
  b.g.UrlFetchApp.fetch = (url, o) => {
    const who = url.includes('generativelanguage') ? 'gemini' : url.includes('api.openai.com') ? 'openai' : '';
    if (!who) return real(url, o);
    const body = JSON.parse(o.payload);
    sent.push({ who, body });
    return res((who === 'gemini' ? gemini : openai)(sent.filter(s => s.who === who).length));
  };
  return sent;
}
const gem = parts => ({ code: 200, body: { candidates: [{ content: { parts } }] } });
const oai = text => ({ code: 200, body: { choices: [{ message: { role: 'assistant', content: text } }] } });
const busy = { code: 503, body: { error: { message: 'high demand' } } };

test('AI 備援：Gemini 忙線或空白回答時改用 OpenAI，參數是新模型收的格式', () => {
  for (const bad of [busy, { code: 200, body: { candidates: [{ finishReason: 'MAX_TOKENS', content: {} }] } }]) {
    const b = loadBackend();
    b.props.AI_KEY_OPENAI = 'fake';
    const sent = stubAi(b, () => bad, () => oai('備援回答'));
    const r = b.post({ action: 'agent', question: 'test', history: [] });
    assert.strictEqual(r.text, '備援回答');
    const q = sent.find(s => s.who === 'openai').body;
    assert.notStrictEqual(q.model, 'gpt-4o-mini');
    assert.strictEqual(q.reasoning_effort, 'none');
    assert.ok(q.max_completion_tokens && !('max_tokens' in q) && q.tools.length);
  }
});

test('AI 備援：已經用過工具就不換家，只重問一次，待辦不會加兩次', () => {
  const b = loadBackend();
  b.props.AI_KEY_OPENAI = 'fake';
  const add = gem([{ functionCall: { name: 'add_note', args: { type: 'todo', content: '虛構待辦' } } }]);
  const sent = stubAi(b, n => n === 1 ? add : n === 2 ? busy : gem([{ text: '好了' }]), () => oai('不該用到'));
  const r = b.post({ action: 'agent', question: 'test', history: [] });
  assert.strictEqual(r.text, '好了');
  assert.ok(!sent.some(s => s.who === 'openai'));
  assert.strictEqual(b.rows(b.run('NOTE_SHEET')).length, 1);
});

test('AI 備援：兩家都失敗時老實說，不會一直重試', () => {
  const b = loadBackend();
  b.props.AI_KEY_OPENAI = 'fake';
  const sent = stubAi(b, () => busy, () => busy);
  const r = b.post({ action: 'agent', question: 'test', history: [] });
  assert.ok(!r.ok || /失敗/.test(r.text + r.warning));
  assert.strictEqual(sent.length, 2);
});
