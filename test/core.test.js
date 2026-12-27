'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../src/text');
const { registryPath, TOOLS, createParser, cleanEnv, hasKey } = require('../src/agent');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store, adoptOldData, tidySettings } = require('../src/store');
const { toURL } = require('../src/address');
const SAMPLES = require('./languages.json'); // the same thing said in different languages

test('a translation is parsed by its marks', () => {
  const s = 'Aquí:\n@@3@@ Primero\n\n@@4@@\nSegundo, a@@b\n@@5@@ Incompl';
  assert.deepEqual([...T.parseMarked(s, false)], [[3, 'Primero'], [4, 'Segundo, a@@b']]);
  assert.equal(T.parseMarked(s, true).get(5), 'Incompl');
});

test('parts contain all fragments in order', () => {
  const blocks = Array.from({ length: 100 }, (_, i) => ({ src: 'x'.repeat(1 + (i * 97) % 7000) }));
  const ids = blocks.map((_, i) => i);
  assert.deepEqual(T.splitChunks(blocks, ids).flat(), ids);
});

test('term explanation: general text, meaning here, links', () => {
  const s = 'One moment.\n@@text@@\nTexto <t k="x">b</t>\n@@here@@\nAquí es así.\n@@end@@\nsearching\n@@links@@\n- Doc | https://a.example/x?a=1&b=2\nBad | javascript:alert(1)\n';
  assert.deepEqual(T.parseTerm(s), { text: 'Texto <t k="x">b</t>', here: 'Aquí es así.', links: [{ title: 'Doc', url: 'https://a.example/x?a=1&b=2' }] });
  assert.equal(T.parseTerm('@@text@@ Inicio @').text, 'Inicio');
});

const feed = (tool, events, cut = 50) => {
  const p = createParser(TOOLS[tool].handle);
  const s = events.map((x) => JSON.stringify(x)).join('\n');
  p.push(s.slice(0, cut)); p.push(s.slice(cut)); p.end();
  return p.ans;
};

test('Claude Code stream: text, addresses found, error', () => {
  const ans = feed('claude', [
    { type: 'stream_event', event: { delta: { type: 'text_delta', text: 'before' } } },
    { type: 'user', message: { content: [{ content: 'Links: [{"url":"https://a.example/x?a=1&b=2"}]' }] } },
    { type: 'result', is_error: false, result: 'after' },
  ]);
  assert.deepEqual([ans.all, ans.text, ans.done], ['before', 'after', true]);
  assert.ok(ans.urls.has('https://a.example/x?a=1&b=2'));
  assert.equal(feed('claude', [{ type: 'result', is_error: true, result: 'limit' }]).done, false);
});

test('Codex stream: answer and error', () => {
  const ok = feed('codex', [{ type: 'turn.started' }, { type: 'item.completed', item: { type: 'agent_message', text: 'yes' } }, { type: 'turn.completed', usage: {} }]);
  assert.deepEqual([ok.all, ok.text, ok.done, ok.urls], ['yes', 'yes', true, null]);
  const bad = feed('codex', [{ type: 'turn.failed', error: { message: 'usage limit' } }]);
  assert.deepEqual([bad.done, bad.error], [false, 'usage limit']);
});

test('the paid API is not picked up from the environment unless chosen', () => {
  assert.deepEqual(cleanEnv(TOOLS.claude, { PATH: '/bin', ANTHROPIC_API_KEY: 'x', Anthropic_Base_Url: 'y', CLAUDE_CODE_USE_BEDROCK: '1' }), { PATH: '/bin' });
  assert.deepEqual(cleanEnv(TOOLS.claude, { ANTHROPIC_API_KEY: 'x', CLAUDECODE: '1' }, true), { ANTHROPIC_API_KEY: 'x' });
  assert.ok(hasKey(TOOLS.claude, { anthropic_api_key: 'x' }) && !hasKey(TOOLS.claude, { ANTHROPIC_API_KEY: '', CODEX_API_KEY: 'x' }) && hasKey(TOOLS.codex, { CODEX_API_KEY: 'x' }));
  assert.deepEqual([tidySettings({}).claude.billing, tidySettings({ claude: { billing: 'key' } }).claude.billing, tidySettings({ claude: { billing: 'x' } }).claude.billing], ['subscription', 'key', 'subscription']);
  assert.deepEqual(cleanEnv(TOOLS.codex, { PATH: '/bin', OPENAI_API_KEY: 'x', CODEX_API_KEY: 'y', CODEX_HOME: 'h' }), { PATH: '/bin', CODEX_HOME: 'h' });
});

test('dictionary rules go only where the term occurs', () => {
  const terms = new Map([['landing zone', { term: 'landing zone', as: '', rule: true }], ['pod', { term: 'pod', as: 'cápsula', rule: true }], ['aws', { term: 'AWS', text: 'x' }]]);
  const s = T.withRules('S', terms, 'Two landing zones in AWS, podcast');
  assert.match(s, /landing zone = do not translate/);
  assert.doesNotMatch(s, /pod|AWS =/);
  assert.equal(T.withRules('S', terms, 'nothing'), 'S');
});

test('which paragraphs to fix after a new rule', () => {
  const blocks = [{ kind: 'text', src: 'A landing zone is', dst: 'Una zona de aterrizaje es' }, { kind: 'text', src: 'Landing zones', dst: 'Un conjunto de landing zone' }, { kind: 'text', src: 'Other', dst: 'Otro' }];
  assert.deepEqual(T.wrongBlocks(blocks, { term: 'landing zone', as: '' }), [0]);
  assert.deepEqual(T.wrongBlocks(blocks, { term: 'landing zone', as: 'zona de aterrizaje' }), [1]);
});

test('foreign values do not get into the settings', () => {
  const s = tidySettings({ provider: 'x', size: 99, codex: { translate: '--yolo', explain: 'gpt-6-luna', path: ' "C:\\a b\\codex.exe" ' }, model: 'haiku', claude: '/old/path' });
  assert.deepEqual([s.provider, s.size, s.codex.translate, s.codex.explain, s.codex.path, s.claude.translate], ['', 18, '', 'gpt-6-luna', 'C:\\a b\\codex.exe', '']);
});

test('address bar', () => {
  assert.equal(toURL('aws.amazon.com/blogs'), 'https://aws.amazon.com/blogs');
  assert.equal(toURL(' https://a.example/x '), 'https://a.example/x');
  assert.equal(toURL('localhost:3000'), 'http://localhost:3000/');
  assert.match(toURL('landing zone aws'), /^https:\/\/duckduckgo\.com\/\?q=landing%20zone/);
  assert.match(toURL('file:///etc/passwd'), /^https:/);
  assert.match(toURL('javascript:alert(1)'), /^https:/);
});

test('whether a translation is needed', () => {
  assert.equal(T.needsTranslation('42 <code>aws s3</code> &amp;'), false);
  assert.equal(T.needsTranslation('Prod <code>x</code>'), true);
});

test('data of the previous version moves once', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'readacross-'));
  const from = path.join(root, 'old'), to = path.join(root, 'new');
  const old = new Store(from);
  const a = old.add({ url: 'https://a.example', title: 'T', skeleton: '', blocks: [{ kind: 'text', src: 'x', dst: 'equis' }] });
  old.setTerm('ru', 'pod', { as: 'cápsula', rule: true });
  adoptOldData(from, to);
  const now = new Store(to);
  assert.equal(now.get(a.id).title, 'T');
  assert.equal(now.dict('ru').get('pod').as, 'cápsula');
  now.remove(a.id);
  adoptOldData(from, to);
  assert.equal(new Store(to).list().length, 0);
  fs.rmSync(root, { recursive: true });
});

const i18n = require('../src/i18n');
const ROOT = path.join(__dirname, '..');
const locale = (id) => JSON.parse(fs.readFileSync(path.join(ROOT, 'locales', id + '.json'), 'utf8'));

test('interface languages are complete and every string used exists', () => {
  const en = locale('en');
  const holes = (s) => (s.match(/\{\w+\}/g) || []).sort().join();
  for (const id of i18n.BUILTIN_IDS) {
    const l = locale(id);
    assert.deepEqual(Object.keys(l), Object.keys(en), id);
    for (const k of Object.keys(en)) assert.equal(holes(l[k]), holes(en[k]), `${id} ${k}`);
  }
  const code = ['src', 'ui'].flatMap((d) => fs.readdirSync(path.join(ROOT, d)).filter((f) => f !== 'readability.js').map((f) => fs.readFileSync(path.join(ROOT, d, f), 'utf8'))).join('\n');
  const groups = new Set(Object.keys(en).map((k) => k.split('.')[0]));
  const used = [...code.matchAll(/['"]([a-z]+\.[a-zA-Z.]+)['"]/g)].map((m) => m[1]).filter((k) => groups.has(k.split('.')[0]) && !/\.(js|html|css|json)$/.test(k));
  for (const k of used) assert.ok(k in en, 'missing string ' + k);
  for (const k of Object.keys(en)) assert.ok(k.startsWith('_') || /^(quick|empty|home|view|effort|model)\./.test(k) || /^menu\.(undo|redo|cut|copy|paste|selectAll)$/.test(k) || used.includes(k), 'unused string ' + k);
});

test('own language from a file: checks, missing strings, removal', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'locale-'));
  i18n.setUserDir(path.join(dir, 'locales'));
  const file = path.join(dir, 'Mein Deutsch ü.json');
  fs.writeFileSync(file, '\uFEFF' + JSON.stringify({ _name: 'Deutsch', _code: 'de', 'common.save': 'Speichern', unknown: 'x' }));
  const r = i18n.add(file);
  assert.equal(r.name, 'Deutsch');
  assert.ok(r.missing > 100);
  i18n.use(r.id);
  assert.deepEqual([i18n.t('common.save'), i18n.t('common.close'), i18n.now().lang], ['Speichern', 'Close', 'de']);
  assert.ok(i18n.list().some((l) => l.id === r.id && l.own));
  for (const bad of ['[]', '{"_name":"x","_code":"!!","common.save":"y"}', '{"_name":"x","_code":"de"}', 'not json']) {
    fs.writeFileSync(file, bad);
    assert.throws(() => i18n.add(file));
  }
  i18n.remove(r.id);
  i18n.use(r.id);
  assert.equal(i18n.now().id, 'en');
  assert.doesNotThrow(() => i18n.parse(JSON.parse(i18n.template().replace('"xx"', '"de"'))));
  fs.rmSync(dir, { recursive: true });
});

test('first run: English interface, translation into the system language, Russian for users of the first versions', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-'));
  assert.deepEqual((({ ui, target }) => [ui, target])(new Store(path.join(dir, 'a'), 'fr').settings), ['en', 'fr']);
  const used = new Store(path.join(dir, 'd'), 'fr');
  used.add({ url: 'u', title: 't', skeleton: '', blocks: [{ kind: 'text', src: 'one' }] });
  assert.deepEqual((({ ui, target }) => [ui, target])(new Store(path.join(dir, 'd'), 'fr').settings), ['en', 'fr']); // an article without saved settings changes nothing
  used.saveSettings({ ui: 'ru' });
  assert.equal(new Store(path.join(dir, 'd'), 'fr').settings.ui, 'ru');
  assert.deepEqual((({ ui, target }) => [ui, target])(new Store(path.join(dir, 'b'), 'pl').settings), ['en', 'pl']);
  fs.mkdirSync(path.join(dir, 'c'));
  fs.writeFileSync(path.join(dir, 'c', 'settings.json'), JSON.stringify({ provider: 'claude', claude: { translate: 'sonnet', explain: 'opus' } }));
  fs.writeFileSync(path.join(dir, 'c', 'terms.json'), JSON.stringify({ pod: { term: 'pod', as: 'cápsula', rule: true } }));
  const old = new Store(path.join(dir, 'c'), 'en');
  assert.deepEqual([old.settings.ui, old.settings.target, old.settings.claude.translate, old.settings.claude.explain], ['en', 'ru', '', 'opus']);
  assert.equal(old.dict('ru').get('pod').as, 'cápsula');
  old.saveSettings({ target: 'es', claude: { translate: 'sonnet', explain: '' } });
  old.setTerm('es', 'pod', { rule: true });
  const again = new Store(path.join(dir, 'c'), 'en');
  assert.deepEqual([again.settings.target, again.settings.claude.translate, again.dict('ru').get('pod').as, again.dict('es').get('pod').as], ['es', 'sonnet', 'cápsula', '']);
  fs.rmSync(dir, { recursive: true });
});

test('prompts are built for any language', () => {
  const p = require('../src/prompts');
  assert.equal(tidySettings(null).terms, 'usual');
  assert.equal(tidySettings({ v: 3, terms: 'keep' }).terms, 'usual'); // the old default
  assert.equal(tidySettings({ v: 4, terms: 'keep' }).terms, 'keep'); // and this is the user's choice
  const keep = { terms: 'keep' };
  for (const s of [p.guide('es', keep), p.guide('es', { terms: 'usual' }), p.translate('ru', keep), p.ask('fr'), p.term('de', { length: 'normal', links: true }), p.term('de', { length: 'short', links: false })]) assert.doesNotMatch(s, /\{\{|undefined/);
  assert.match(p.guide('es', keep), /Keep it in the original/);
  assert.doesNotMatch(p.guide('es', { terms: 'usual', ui: 'ru' }) + p.translate('es', { terms: 'usual', ui: 'ru' }), /\p{Script=Cyrillic}/u); // rules in Russian pulled the model into Russian
  // The rules are the same for all languages: only the language name differs.
  assert.equal(p.translate('es', keep).replaceAll('Spanish', 'X'), p.translate('ru', keep).replaceAll('Russian', 'X'));
  for (const id of i18n.BUILTIN_IDS) for (const k of ['usual', 'keep', 'text', 'edit']) assert.equal(i18n.builtin(id)['model.' + k].split('\n').length, p.defaults()[k].split('\n').length, id + ' ' + k);
  for (const l of ['ru', 'de']) assert.match(p.ask(l), /no calques/);
  // The user's rules are inserted as is, the technical part stays.
  const own = tidySettings({ v: 4, target: 'ru', rules: { text: ' Write like $& {{lang}} ', terms: '', x: 'a' } });
  assert.deepEqual(own.rules, { text: 'Write like $& {{lang}}' });
  assert.match(p.translate('ru', own), /Write like \$& \{\{lang\}\}[\s\S]*@@12@@/);
  assert.equal(p.guide('ru', own), p.guide('ru', tidySettings(null)));
  assert.deepEqual(tidySettings({ v: 4, target: 'ru', rules: { ru: { text: 'a' }, es: { text: 'b' } } }).rules, { text: 'a' }); // as version 4.4 stored it
  assert.doesNotMatch(p.term('de', { length: 'short', links: false }), /@@links@@/);
});

test('library: bookmarks, groups, files, history', () => {
  const { Library } = require('../src/library');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lib-'));
  const l = new Library(dir);
  const b = l.addBookmark('https://a.example/', 'A');
  assert.equal(l.addBookmark('https://a.example/', 'B').id, b.id);
  assert.equal(l.addBookmark('javascript:alert(1)', 'x'), null);
  const g1 = l.addGroup(' AWS '), g2 = l.addGroup('Later');
  assert.equal(l.addGroup('  '), null);
  const ref = 'bookmark:' + b.id;
  l.assign(ref, [g1.id, g2.id]);
  l.assign('article:1', [g1.id]);
  assert.deepEqual(l.groupsOf(ref), [g1.id, g2.id]);
  l.assign(ref, [g2.id]);
  assert.deepEqual([l.groups[0].name, l.groups[0].items, l.groups[1].items], ['AWS', ['article:1'], [ref]]);
  const f = l.addFile(path.join(dir, 'x.pdf'), 'X');
  assert.equal(l.addFile(path.join(dir, 'x.pdf'), 'Y').id, f.id);
  assert.deepEqual([l.files.length, l.view().files[0].missing], [1, true]);
  l.visit('https://a.example/', 'A'); l.visit('https://b.example/', 'B'); l.visit('https://a.example/', ''); l.visit('app://x', 'no');
  assert.deepEqual(l.history.map((h) => h.title), ['A', 'B']);
  l.remove('bookmark', b.id);
  l.flush();
  const again = new Library(dir);
  assert.deepEqual([again.bookmarks.length, again.groups[1].items.length, again.history.length], [0, 0, 2]);
  again.forget('https://b.example/');
  assert.equal(again.history.length, 1);
  fs.rmSync(dir, { recursive: true });
});

test('question to Google: answer language, and only Google pages in the panel', () => {
  const { googleURL, isGoogle } = require('../src/google');
  const u = new URL(googleURL('landing zone', 'AWS & co', 'ru'));
  assert.deepEqual([u.searchParams.get('udm'), u.searchParams.get('hl')], ['50', 'ru']);
  assert.match(u.searchParams.get('q'), /«landing zone».*AWS & co.*\p{Script=Cyrillic}/u);
  assert.match(new URL(googleURL('x', 'y', 'pl')).searchParams.get('q'), /Answer in Polish/);
  assert.equal(new URL(googleURL('x', 'y', 'zh-Hans')).searchParams.get('hl'), 'zh-CN');
  assert.deepEqual(['https://consent.google.com/x', 'https://www.google.pl/', 'https://google.co.uk/', 'https://notgoogle.com/', 'https://google.com.evil.example/', 'http://www.google.com/'].map(isGoogle), [true, true, true, false, false, false]);
});

test('sentences of a translation find their pairs', () => {
  const { sentences, pairUp } = require('../ui/pairs');
  const run = (a, b) => { const x = sentences(a, 'es'), y = sentences(b, 'en'); return pairUp(a, x, b, y).map(([i, i2, j, j2]) => [a.slice(x[i][0], x[i2 - 1][1]), b.slice(y[j][0], y[j2 - 1][1])]); };
  assert.deepEqual(run('Un tenant hace ruido. Los demás sufren por ello.', 'One tenant is noisy. The others suffer from it.').map((p) => p[1]), ['One tenant is noisy.', 'The others suffer from it.']);
  // Two short sentences of the original are merged into one in the translation.
  const merged = run('Cada cuenta está aislada y los errores no salen de ella. En el servicio Amazon SQS hay fair queues desde 2025.', 'Each account is isolated. Errors stay inside it. Amazon SQS has had fair queues since 2025.');
  assert.deepEqual(merged.map((p) => p[1]), ['Each account is isolated. Errors stay inside it.', 'Amazon SQS has had fair queues since 2025.']);
  assert.deepEqual(pairUp('', [], 'x', [[0, 1]]), [[0, 0, 0, 1]]);
});

test('what is not the article stays untranslated', () => {
  const blocks = Array.from({ length: 10 }, () => ({ kind: 'text', src: 'word '.repeat(10) }));
  blocks[8].kind = 'code';
  const r = T.takeSkip('Subject: x\nTerms:\na | b\nSkip: 0, 2, 7–99', blocks);
  assert.deepEqual(r, { guide: 'Subject: x\nTerms:\na | b', skip: [2, 7, 9] });
  assert.deepEqual(T.takeSkip('x\nSkip: none', blocks), { guide: 'x', skip: [] });
  assert.deepEqual(T.takeSkip('Skip: 1-7', blocks).skip, []); // more than half rejected: do not trust it
  blocks[2].skip = true;
  assert.ok(!T.pending(blocks).includes(2));
});

test('the original language is detected from the text', () => {
  const { detectLang } = require('../ui/pairs');
  const say = SAMPLES.detect;
  for (const [lang, text] of Object.entries(say)) assert.equal(detectLang(text), lang);
  assert.equal(detectLang('AWS SQS'), '');
});

test('an answer in the wrong language is noticed', () => {
  const { es, ru, en, shortRu, codeRu } = SAMPLES.wrong;
  for (const [text, lang, wrong] of [[es, 'es', false], [ru, 'ru', false], [ru, 'es', true], [es, 'ru', true], [en, 'ru', true], [en, 'es', true], [es, 'pt-BR', true],
    [shortRu, 'es', true], ['AgentCore Runtime, Gateway, Memory', 'ru', false], ['Amazon Bedrock AgentCore', 'es', false], [es, 'ca', false], [codeRu, 'es', false]]) assert.equal(T.wrongLang(text, lang), wrong, lang + ' ' + text.slice(0, 30));
});

test('translations into different languages are kept side by side', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c-'));
  const store = new Store(dir);
  const a = store.add({ url: 'https://x', title: 'T', skeleton: '', blocks: [{ kind: 'text', src: 'one', dst: 'uno' }, { kind: 'text', src: '42', dst: '42' }, { kind: 'text', src: 'bio', skip: true }] });
  Object.assign(a, { lang: 'es', guide: 'G' });
  store.switchLang(a, 'ru');
  assert.deepEqual([a.lang, a.guide, a.blocks[0].dst, a.blocks[1].dst, a.blocks[2].skip], ['ru', '', undefined, '42', undefined]);
  a.blocks[0].dst = 'eins';
  store.switchLang(a, 'es');
  assert.deepEqual([a.guide, a.blocks[0].dst, a.blocks[2].skip, Object.keys(a.other)], ['G', 'uno', true, ['ru']]);
  assert.equal(new Store(dir).get(a.id).other.ru.parts[0], 'eins');
  const row = store.list()[0]; // the home page shows both
  assert.deepEqual(row.langs.map((x) => [x.lang, x.n]), [['es', 100], ['ru', 50]]);
  assert.equal(row.title, 'T');
  // After a restart a paragraph in the wrong language waits for translation again.
  a.blocks[0].dst = SAMPLES.wrong.shortRu;
  store.save(a);
  const again = new Store(dir).get(a.id);
  assert.equal(again.blocks[0].dst, undefined);
  assert.deepEqual(T.pending(again.blocks), [0]);
});

test('token usage of both programs', () => {
  const last = { type: 'result', result: 'x', usage: { input_tokens: 1, output_tokens: 1 } };
  assert.deepEqual(feed('claude', [{ ...last, modelUsage: { a: { inputTokens: 10, outputTokens: 5, cacheReadInputTokens: 100, cacheCreationInputTokens: 20 }, b: { inputTokens: 1, outputTokens: 1 } } }]).usage, { read: 131, cached: 100, wrote: 6 });
  assert.deepEqual(feed('claude', [{ ...last, usage: { input_tokens: 7, output_tokens: 3, cache_read_input_tokens: 2 } }]).usage, { read: 9, cached: 2, wrote: 3 });
  // Stopped halfway: only what came at the beginning is known.
  assert.deepEqual(feed('claude', [{ type: 'stream_event', event: { type: 'message_start', message: { usage: { input_tokens: 40, output_tokens: 1 } } } }]).usage, { read: 40, cached: 0, wrote: 1, rough: true });
  assert.deepEqual(feed('codex', [{ type: 'turn.completed', usage: { input_tokens: 50, cached_input_tokens: 30, output_tokens: 4 } }]).usage, { read: 50, cached: 30, wrote: 4 });
});

test('models: the mid-range one lists terms, versions are remembered', async () => {
  const { Agent } = require('../src/agent');
  assert.equal(await TOOLS.claude.middle(), 'sonnet');
  const fake = Object.assign(Object.create(TOOLS.codex), { models: async () => ['gpt-9-astra', 'gpt-9-sol', 'gpt-8-luna'] });
  assert.equal(await fake.middle('x'), 'gpt-9-sol');
  assert.deepEqual((await TOOLS.claude.args({ model: 'sonnet', system: 's', effort: 'high' })).slice(-2), ['--effort', 'high']);
  assert.equal(feed('claude', [{ type: 'result', result: '', modelUsage: { 'claude-haiku-5-5': { outputTokens: 3 }, 'claude-sonnet-5-6': { outputTokens: 90 } } }]).version, 'claude-sonnet-5-6');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c-'));
  new Agent(dir, () => ({})).noteVersion('claude', 'haiku', 'claude-haiku-5-5');
  assert.deepEqual(new Agent(dir, () => ({})).seen, { claude: { haiku: 'claude-haiku-5-5' } });
  assert.equal(tidySettings({ v: 4, claude: { study: 'claude-opus-5-6' } }).claude.study, 'claude-opus-5-6');
});

test('remaining limit: different /usage answers and stream data', () => {
  const { readUsage, readWindows, Agent } = require('../src/agent');
  const full = { type: 'result', result: 'x', usage_report: { rate_limits: { limits: [{ kind: 'session', group: 'session', percent: 37, resets_at: 'z' }] } } };
  const want = [{ period: 'session', name: '', used: 37, resets: 'z' }];
  assert.deepEqual(readUsage({ out: JSON.stringify(full), err: '' }).limits, want);
  assert.deepEqual(readUsage({ out: 'Warning: x\n' + JSON.stringify(full) + '\n', err: '' }).limits, want);
  assert.deepEqual(readUsage({ out: JSON.stringify([{ type: 'system' }, full]), err: '' }).limits, want);
  const old = readUsage({ out: JSON.stringify({ type: 'result', result: 'Current session: 12% used · resets 5pm\nCurrent week (all models): 40% used\nCurrent week (Opus): 3% used' }), err: '' });
  assert.deepEqual(old.limits.map((x) => [x.period, x.name, x.used]), [['session', '', 12], ['week', '', 40], ['week', 'Opus', 3]]);
  assert.deepEqual(readUsage({ out: JSON.stringify({ type: 'result', result: 'Failed to load usage data', usage_report: { rate_limits: null } }), err: '' }), { limits: [], why: 'Failed to load usage data' });
  const at = Math.floor(Date.now() / 1000) + 3600;
  const live = feed('claude', [{ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', unifiedWindows: { five_hour: { utilization: 0.25, resetsAt: at }, seven_day: { utilization: 0.5, resetsAt: at }, overage: {} } } }]).limits;
  assert.deepEqual(live.map((x) => [x.period, x.name, x.used]), [['session', '', 25], ['week', '', 50]]);
  assert.equal(readWindows({ rateLimitType: 'seven_day_opus', utilization: 0.1, resetsAt: at })[0].name, 'opus');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c-')), ag = new Agent(dir, () => ({}));
  ag.noteLimits('claude', live);
  assert.equal(new Agent(dir, () => ({})).lastLimits('claude').limits.length, 2);
  ag.noteLimits('claude', live.map((x) => ({ ...x, resets: '2020-01-01T00:00:00Z' })));
  assert.deepEqual(ag.lastLimits('claude'), { limits: [], asOf: null }); // the reset time has passed
});

test('the editor changes only what it corrected and keeps links', async () => {
  const { Translator } = require('../src/translate');
  const T = require('../src/text');
  const blocks = ['one', 'two <a n="1">link</a>', 'three'].map((src) => ({ kind: 'text', src }));
  const a = { id: 'x', title: 't', url: 'u', lang: 'ru', blocks, guide: 'g' }, kinds = [];
  const store = { settings: { edit: true, rules: {}, terms: 'usual' }, dict: () => new Map(), save() {} };
  const agent = { run: async ({ kind, prompt }) => {
    kinds.push(kind);
    if (kind === 'translate') return { text: '@@0@@ primero\n@@1@@ segundo <a n="1">enlace</a>\n@@2@@ tercero' };
    assert.match(prompt, /<translation>\n@@0@@ primero/);
    return { text: '@@0@@ mejor\n@@1@@ segundo sin enlace\n@@9@@ ajeno' };
  } };
  const tr = new Translator(store, agent), run = () => tr.translate(a, [0, 1, 2], { signal: new AbortController().signal }, false);
  await run();
  assert.deepEqual(kinds, ['translate', 'edit']);
  assert.deepEqual(a.blocks.map((b) => b.dst), ['mejor', 'segundo <a n="1">enlace</a>', 'tercero']);
  store.settings.edit = false;
  await run();
  assert.equal(kinds.length, 3);
  assert.ok(!T.sameTags('a long translation of the whole paragraph', 'a scrap'));
  assert.equal(tidySettings({ v: 4, edit: false }).edit, false);
  assert.equal(tidySettings({ v: 4 }).edit, true);
});

test('step settings: model, thoroughness, part size, editor rules', () => {
  const prompts = require('../src/prompts');
  const s = tidySettings({ v: 4, chunk: 5000, claude: { edit: 'opus', translate: 'haiku', effort: { edit: 'high', study: 'bad' } }, rules: { edit: 'Only typos.' } });
  assert.equal(s.claude.edit, 'opus');
  assert.deepEqual(s.claude.effort, { translate: 'medium', study: 'medium', edit: 'high', explain: 'low' });
  assert.equal(s.chunk, 5000);
  assert.match(prompts.edit('ru', s), /<rules>\nOnly typos\.\n<\/rules>/);
  assert.match(prompts.edit('ru', tidySettings({ v: 4, chunk: 7 })), /phrases nobody says/);
  assert.equal(tidySettings({ v: 4, chunk: 7 }).chunk, 0);
  assert.equal(tidySettings({ v: 4, chunk: 10000 }).chunk, 0); // the old default
  assert.equal(tidySettings({ v: 5, chunk: 10000 }).chunk, 10000); // the user's choice
  assert.equal(tidySettings(null).codex.effort.explain, 'low');
});

test('token usage: by day and by translation', () => {
  const { Agent } = require('../src/agent');
  const { Store } = require('../src/store');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c-')), ag = new Agent(dir, () => ({})), now = new Date(2026, 0, 3, 23);
  assert.deepEqual(ag.usage(now), { today: 0, week: 0, total: 0, since: null });
  ag.noteUsage({ read: 1000, cached: 900, wrote: 100 }, new Date(2025, 11, 20));
  ag.noteUsage({ read: 10, wrote: 5 }, new Date(2025, 11, 28, 1));
  ag.noteUsage({ read: 1, wrote: 1 }, now);
  assert.deepEqual(new Agent(dir, () => ({})).usage(now), { today: 2, week: 17, total: 1117, since: '2025-12-20' });
  const store = new Store(dir), a = store.add({ url: 'u', title: 't', skeleton: '', blocks: [{ kind: 'text', src: 'one' }] });
  Object.assign(a, { lang: 'ru', guide: 'g', tokens: { read: 5, cached: 0, wrote: 2 } });
  a.blocks[0].dst = 'uno';
  store.switchLang(a, 'es');
  Object.assign(a, { guide: 'g' });
  assert.deepEqual(store.list()[0].langs.map((x) => [x.lang, x.tokens]), [['es', 0], ['ru', 7]]);
});

test('data from the folder of the old name moves completely and once', () => {
  const { adoptOldData } = require('../src/store');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'c-')), from = path.join(root, 'old'), to = path.join(root, 'new');
  adoptOldData(from, to);
  assert.ok(!fs.existsSync(to));
  for (const [f, text] of [['articles/a.json', '1'], ['settings.json', 's'], ['library.json', 'l'], ['terms.json', 't'], ['work/usage.json', 'u'], ['browser/Partitions/web/Network/Cookies', 'c'], ['browser/Partitions/web/Cache/data', 'x']]) {
    fs.mkdirSync(path.dirname(path.join(from, f)), { recursive: true });
    fs.writeFileSync(path.join(from, f), text);
  }
  adoptOldData(from, to);
  for (const f of ['articles/a.json', 'settings.json', 'library.json', 'terms.json', 'work/usage.json', 'browser/Partitions/web/Network/Cookies']) assert.ok(fs.existsSync(path.join(to, f)), f);
  assert.ok(!fs.existsSync(path.join(to, 'browser/Partitions/web/Cache')));
  assert.ok(fs.existsSync(path.join(from, 'articles/a.json')));
  fs.writeFileSync(path.join(from, 'articles/b.json'), '2');
  adoptOldData(from, to);
  assert.ok(!fs.existsSync(path.join(to, 'articles/b.json')));
});

test('PATH from the Windows registry', () => {
  const out = '\r\nHKEY_CURRENT_USER\\Environment\r\n    Path    REG_EXPAND_SZ    %USERPROFILE%\\.local\\bin;C:\\Program Files\\X;;\r\n\r\n';
  assert.deepEqual(registryPath(out, { UserProfile: 'C:\\Users\\me' }), ['C:\\Users\\me\\.local\\bin', 'C:\\Program Files\\X']);
  assert.deepEqual(registryPath('ERROR'), []);
});

test('a condensed text: dropped fragments, table cells, what the model missed, languages', async () => {
  const { Translator } = require('../src/translate');
  const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'c-')));
  const text = (src, dst) => ({ kind: 'text', src, ...(dst && { dst }) });
  const a = store.add({ url: 'https://x', title: 'T', skeleton: '<h1 data-b="0"></h1><p data-b="1"></p><p data-b="2"></p><pre data-b="3"></pre><table><tr><td data-b="4"></td></tr></table><p data-b="5"></p><p data-b="6"></p>',
    blocks: [{ kind: 'heading', src: 'Title', dst: 'Titel' }, text('Long ago', 'Vor langer Zeit'), text('A fact', 'Ein Fakt'), { kind: 'code', src: 'x = 1' }, text('Cell', 'Zelle'), text('Lost', 'Verloren'), text('42', '42')] });
  a.lang = 'de';
  const asked = [];
  const agent = { run: async ({ prompt, onUsage }) => {
    asked.push(prompt);
    onUsage({ read: 10, cached: 0, wrote: 1 });
    return { text: asked.length === 1 ? '@@0@@ -\n@@1@@ -\n@@2@@ Fakt\n@@4@@ -' : '@@0@@ (heading) Kurz' };
  } };
  const tr = new Translator(store, agent);
  tr.startShort(a);
  assert.deepEqual([a.running, a.job, a.brief], [true, 'short', true]);
  while (a.running) await new Promise((ok) => setTimeout(ok, 5));
  // The title and the cell are kept, a missed fragment stays whole, numbers are not sent at all.
  assert.deepEqual(a.blocks.map((b) => b.short), ['Kurz', '', 'Fakt', undefined, 'Zelle', 'Verloren', undefined]);
  assert.match(asked[0], /<keep>0, 4<\/keep>[\s\S]*Vor langer Zeit[\s\S]*code sample/);
  assert.ok(!asked[0].includes('@@6@@') && !asked[1].includes('@@2@@'));
  assert.deepEqual([a.tokens.read, a.job, a.blocks[1].dst], [20, undefined, 'Vor langer Zeit']);
  a.summary = 'S';
  store.switchLang(a, 'es');
  assert.deepEqual([a.summary, a.brief, a.blocks[2].short], [undefined, undefined, undefined]);
  store.switchLang(a, 'de');
  assert.deepEqual([a.summary, a.brief, a.blocks[1].short, a.blocks[2].short], ['S', true, '', 'Fakt']);
});

test('a picture reaches both programs, each in its own way', async () => {
  const image = { type: 'image/png', data: 'AAAA', file: '/tmp/p.png' };
  const flags = await TOOLS.claude.args({ model: 'sonnet', system: 's', image });
  assert.equal(flags[flags.indexOf('--input-format') + 1], 'stream-json');
  assert.ok(!(await TOOLS.claude.args({ model: 'sonnet', system: 's' })).includes('--input-format'));
  const sent = JSON.parse(TOOLS.claude.input('Q', image));
  assert.deepEqual(sent.message.content, [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }, { type: 'text', text: 'Q' }]);
  assert.equal(TOOLS.claude.input('Q'), 'Q');
  assert.equal(TOOLS.codex.input('Q', image), 'Q');
});

test('an article without headings gets contents by meaning', () => {
  const text = (n) => Array.from({ length: n }, (_, i) => ({ kind: 'text', src: `Paragraph ${i} ` + 'x'.repeat(400) }));
  const long = { title: 'T', lang: 'es', blocks: text(14) };
  assert.equal(T.needsOutline(long), true);
  assert.equal(T.needsOutline({ ...long, outline: { 1: 'a', 5: 'b' } }), false);
  assert.equal(T.needsOutline({ ...long, blocks: text(5) }), false);
  const heads = text(14);
  heads[3].kind = heads[8].kind = 'heading';
  assert.equal(T.needsOutline({ ...long, blocks: heads }), false);
  const p = T.outlinePrompt(long);
  assert.match(p, /@@13@@ Paragraph 13/);
  assert.ok(p.length < 14 * 300 + 300); // only the beginnings are sent
});

test('the editor does not hold up the next part, and waiting is visible', async () => {
  const { Translator } = require('../src/translate');
  const log = [], pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
  const store = { settings: { edit: true, rules: {}, terms: 'usual', chunk: 5000 }, dict: () => new Map(), save() {} };
  const a = { id: 'x', title: 'T', lang: 'es', guide: 'g', outline: {}, terms: {}, notes: [], blocks: [0, 1, 2].map((i) => ({ kind: 'text', src: `Part ${i} ` + 'word '.repeat(700) })) };
  let failEdit = false;
  const agent = { async run({ kind, prompt, onText, onRetry }) {
    const ids = [...prompt.split('<fragments>').at(-1).matchAll(/@@(\d+)@@/g)].map((m) => m[1]);
    log.push(`${kind} ${ids}`);
    if (kind === 'edit') { await pause(40); log.push(`edited ${ids}`); if (failEdit) throw new Error('no luck'); return { text: '' }; }
    assert.equal(a.quiet, true);
    if (ids[0] === '1') { onRetry(2000); assert.ok(a.retry > Date.now()); }
    const text = ids.map((i) => `@@${i}@@ Esta es la parte ${i} de la traducción`).join('\n');
    onText(text);
    assert.ok(!a.quiet && !a.retry);
    await pause(5);
    return { text };
  } };
  const tr = new Translator(store, agent);
  const finish = async () => { while (a.running) await pause(5); };
  tr.start(a);
  await finish();
  assert.ok(log.indexOf('translate 1') < log.findIndex((x) => x.startsWith('edited')), log.join(', '));
  assert.equal(log.filter((x) => x.startsWith('edited')).length, 3); // all parts are checked before the end
  assert.equal(a.error, '');
  assert.deepEqual([a.tokens.retries, a.tokens.waited, a.stage, a.quiet], [1, 2000, undefined, undefined]);
  // A failure of the editor is reported and does not lose the translation.
  failEdit = true;
  for (const b of a.blocks) delete b.dst;
  tr.start(a);
  await finish();
  assert.equal(a.error, 'no luck');
  assert.ok(a.blocks[0].dst);
});

test('Claude Code tells when the server makes it wait', () => {
  const waits = [], p = createParser(TOOLS.claude.handle, null, (ms, why) => waits.push(ms, why));
  p.push('{"type":"system","subtype":"api_retry","attempt":1,"max_retries":10,"retry_delay_ms":1500,"error_status":529,"error":"overloaded"}\n');
  p.push('{"type":"result","result":"ok"}\n');
  assert.deepEqual(waits, [1500, 'overloaded 529']);
  assert.equal(p.ans.done, true);
});
