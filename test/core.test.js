'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../src/text');
const { TOOLS, createParser, cleanEnv } = require('../src/agent');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store, adoptOldData, tidySettings } = require('../src/store');
const { toURL } = require('../src/address');

test('разбор перевода по меткам', () => {
  const s = 'Вот:\n@@3@@ Первый\n\n@@4@@\nВторой, a@@b\n@@5@@ Недопи';
  assert.deepEqual([...T.parseMarked(s, false)], [[3, 'Первый'], [4, 'Второй, a@@b']]);
  assert.equal(T.parseMarked(s, true).get(5), 'Недопи');
});

test('куски содержат все фрагменты по порядку', () => {
  const blocks = Array.from({ length: 100 }, (_, i) => ({ src: 'x'.repeat(1 + (i * 97) % 7000) }));
  const ids = blocks.map((_, i) => i);
  assert.deepEqual(T.splitChunks(blocks, ids).flat(), ids);
});

test('пояснение термина: общее, для статьи и ссылки', () => {
  const s = 'Сейчас.\n@@text@@\nТекст <t k="x">b</t>\n@@here@@\nТут так.\n@@end@@\nищу\n@@links@@\n- Док | https://a.example/x?a=1&b=2\nПлохая | javascript:alert(1)\n';
  assert.deepEqual(T.parseTerm(s), { text: 'Текст <t k="x">b</t>', here: 'Тут так.', links: [{ title: 'Док', url: 'https://a.example/x?a=1&b=2' }] });
  assert.equal(T.parseTerm('@@text@@ Начало @').text, 'Начало');
});

const feed = (tool, events, cut = 50) => {
  const p = createParser(TOOLS[tool].handle);
  const s = events.map((x) => JSON.stringify(x)).join('\n');
  p.push(s.slice(0, cut)); p.push(s.slice(cut)); p.end();
  return p.ans;
};

test('поток Claude Code: текст, найденные адреса, ошибка', () => {
  const ans = feed('claude', [
    { type: 'stream_event', event: { delta: { type: 'text_delta', text: 'до' } } },
    { type: 'user', message: { content: [{ content: 'Links: [{"url":"https://a.example/x?a=1&b=2"}]' }] } },
    { type: 'result', is_error: false, result: 'после' },
  ]);
  assert.deepEqual([ans.all, ans.text, ans.done], ['до', 'после', true]);
  assert.ok(ans.urls.has('https://a.example/x?a=1&b=2'));
  assert.equal(feed('claude', [{ type: 'result', is_error: true, result: 'limit' }]).done, false);
});

test('поток Codex: ответ и ошибка', () => {
  const ok = feed('codex', [{ type: 'turn.started' }, { type: 'item.completed', item: { type: 'agent_message', text: 'да' } }, { type: 'turn.completed', usage: {} }]);
  assert.deepEqual([ok.all, ok.text, ok.done, ok.urls], ['да', 'да', true, null]);
  const bad = feed('codex', [{ type: 'turn.failed', error: { message: 'usage limit' } }]);
  assert.deepEqual([bad.done, bad.error], [false, 'usage limit']);
});

test('платный API не подхватывается из окружения', () => {
  assert.deepEqual(cleanEnv(TOOLS.claude, { PATH: '/bin', ANTHROPIC_API_KEY: 'x', Anthropic_Base_Url: 'y', CLAUDE_CODE_USE_BEDROCK: '1' }), { PATH: '/bin' });
  assert.deepEqual(cleanEnv(TOOLS.codex, { PATH: '/bin', OPENAI_API_KEY: 'x', CODEX_API_KEY: 'y', CODEX_HOME: 'h' }), { PATH: '/bin', CODEX_HOME: 'h' });
});

test('правила словаря попадают только туда, где термин есть', () => {
  const terms = new Map([['landing zone', { term: 'landing zone', as: '', rule: true }], ['pod', { term: 'pod', as: 'под', rule: true }], ['aws', { term: 'AWS', text: 'x' }]]);
  const s = T.withRules('S', terms, 'Two landing zones in AWS, podcast');
  assert.match(s, /landing zone = do not translate/);
  assert.doesNotMatch(s, /pod|AWS =/);
  assert.equal(T.withRules('S', terms, 'nothing'), 'S');
});

test('какие абзацы исправить после нового правила', () => {
  const blocks = [{ kind: 'text', src: 'A landing zone is', dst: 'Посадочная площадка это' }, { kind: 'text', src: 'Landing zones', dst: 'Набор landing zone' }, { kind: 'text', src: 'Other', dst: 'Иное' }];
  assert.deepEqual(T.wrongBlocks(blocks, { term: 'landing zone', as: '' }), [0]);
  assert.deepEqual(T.wrongBlocks(blocks, { term: 'landing zone', as: 'посадочная площадка' }), [1]);
});

test('чужие значения в настройках не проходят', () => {
  const s = tidySettings({ provider: 'x', size: 99, codex: { translate: '--yolo', explain: 'gpt-6-luna', path: ' "C:\\a b\\codex.exe" ' }, model: 'haiku', claude: '/old/path' });
  assert.deepEqual([s.provider, s.size, s.codex.translate, s.codex.explain, s.codex.path, s.claude.translate], ['', 18, '', 'gpt-6-luna', 'C:\\a b\\codex.exe', '']);
});

test('адресная строка', () => {
  assert.equal(toURL('aws.amazon.com/blogs'), 'https://aws.amazon.com/blogs');
  assert.equal(toURL(' https://a.example/x '), 'https://a.example/x');
  assert.equal(toURL('localhost:3000'), 'http://localhost:3000/');
  assert.match(toURL('landing zone aws'), /^https:\/\/duckduckgo\.com\/\?q=landing%20zone/);
  assert.match(toURL('file:///etc/passwd'), /^https:/);
  assert.match(toURL('javascript:alert(1)'), /^https:/);
});

test('нужен ли перевод', () => {
  assert.equal(T.needsTranslation('42 <code>aws s3</code> &amp;'), false);
  assert.equal(T.needsTranslation('Prod <code>x</code>'), true);
});

test('данные прошлой версии переходят один раз', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'readacross-'));
  const from = path.join(root, 'old'), to = path.join(root, 'new');
  const old = new Store(from);
  const a = old.add({ url: 'https://a.example', title: 'T', skeleton: '', blocks: [{ kind: 'text', src: 'x', dst: 'у' }] });
  old.setTerm('ru', 'pod', { as: 'под', rule: true });
  adoptOldData(from, to);
  const now = new Store(to);
  assert.equal(now.get(a.id).title, 'T');
  assert.equal(now.dict('ru').get('pod').as, 'под');
  now.remove(a.id);
  adoptOldData(from, to);
  assert.equal(new Store(to).list().length, 0);
  fs.rmSync(root, { recursive: true });
});

const i18n = require('../src/i18n');
const ROOT = path.join(__dirname, '..');
const locale = (id) => JSON.parse(fs.readFileSync(path.join(ROOT, 'locales', id + '.json'), 'utf8'));

test('все языки интерфейса полные, а все нужные строки существуют', () => {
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
  for (const k of used) assert.ok(k in en, 'нет строки ' + k);
  for (const k of Object.keys(en)) assert.ok(k.startsWith('_') || /^(quick|empty|home|view|effort)\./.test(k) || /^menu\.(undo|redo|cut|copy|paste|selectAll)$/.test(k) || used.includes(k), 'лишняя строка ' + k);
});

test('свой язык из файла: проверка, недостающие строки, удаление', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'locale-'));
  i18n.setUserDir(path.join(dir, 'locales'));
  const file = path.join(dir, 'Моя немецкая.json');
  fs.writeFileSync(file, '\uFEFF' + JSON.stringify({ _name: 'Deutsch', _code: 'de', 'common.save': 'Speichern', чужое: 'x' }));
  const r = i18n.add(file);
  assert.equal(r.name, 'Deutsch');
  assert.ok(r.missing > 100);
  i18n.use(r.id);
  assert.deepEqual([i18n.t('common.save'), i18n.t('common.close'), i18n.now().lang], ['Speichern', 'Close', 'de']);
  assert.ok(i18n.list().some((l) => l.id === r.id && l.own));
  for (const bad of ['[]', '{"_name":"x","_code":"!!","common.save":"y"}', '{"_name":"x","_code":"de"}', 'не json']) {
    fs.writeFileSync(file, bad);
    assert.throws(() => i18n.add(file));
  }
  i18n.remove(r.id);
  i18n.use(r.id);
  assert.equal(i18n.now().id, 'en');
  assert.doesNotThrow(() => i18n.parse(JSON.parse(i18n.template().replace('"xx"', '"de"'))));
  fs.rmSync(dir, { recursive: true });
});

test('первый запуск: язык системы, а у прежних пользователей русский', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-'));
  assert.deepEqual((({ ui, target }) => [ui, target])(new Store(path.join(dir, 'a'), 'fr').settings), ['fr', 'fr']);
  assert.deepEqual((({ ui, target }) => [ui, target])(new Store(path.join(dir, 'b'), 'pl').settings), ['en', 'pl']);
  fs.mkdirSync(path.join(dir, 'c'));
  fs.writeFileSync(path.join(dir, 'c', 'settings.json'), JSON.stringify({ provider: 'claude', claude: { translate: 'sonnet', explain: 'opus' } }));
  fs.writeFileSync(path.join(dir, 'c', 'terms.json'), JSON.stringify({ pod: { term: 'pod', as: 'под', rule: true } }));
  const old = new Store(path.join(dir, 'c'), 'en');
  assert.deepEqual([old.settings.ui, old.settings.target, old.settings.claude.translate, old.settings.claude.explain], ['ru', 'ru', '', 'opus']);
  assert.equal(old.dict('ru').get('pod').as, 'под');
  old.saveSettings({ target: 'es', claude: { translate: 'sonnet', explain: '' } });
  old.setTerm('es', 'pod', { rule: true });
  const again = new Store(path.join(dir, 'c'), 'en');
  assert.deepEqual([again.settings.target, again.settings.claude.translate, again.dict('ru').get('pod').as, again.dict('es').get('pod').as], ['es', 'sonnet', 'под', '']);
  fs.rmSync(dir, { recursive: true });
});

test('указания модели собираются для любого языка', () => {
  const p = require('../src/prompts');
  assert.equal(tidySettings(null).terms, 'usual');
  assert.equal(tidySettings({ v: 3, terms: 'keep' }).terms, 'usual'); // старое значение по умолчанию
  assert.equal(tidySettings({ v: 4, terms: 'keep' }).terms, 'keep'); // а это уже выбор человека
  const keep = { terms: 'keep' };
  for (const s of [p.guide('es', keep), p.guide('es', { terms: 'usual' }), p.translate('ru', keep), p.ask('fr'), p.term('de', { length: 'normal', links: true }), p.term('de', { length: 'short', links: false })]) assert.doesNotMatch(s, /\{\{|undefined/);
  assert.match(p.guide('es', keep), /Keep it in the original/);
  assert.doesNotMatch(p.guide('es', { terms: 'usual', ui: 'ru' }) + p.translate('es', { terms: 'usual', ui: 'ru' }), /[а-я]/i); // русские правила сбивали модель на русский
  // Правила одни для всех языков: от языка перевода зависит только его название.
  assert.equal(p.translate('es', keep).replaceAll('Spanish', 'X'), p.translate('ru', keep).replaceAll('Russian', 'X'));
  for (const k of ['usual', 'keep', 'text']) assert.equal(p.defaults('ru')[k].split('\n').length, p.defaults('en')[k].split('\n').length, k);
  for (const l of ['ru', 'de']) assert.match(p.ask(l), /no calques/);
  // Свои правила вставляются как есть, техническая часть остаётся.
  const own = tidySettings({ v: 4, target: 'ru', rules: { text: ' Пиши как $& {{lang}} ', terms: '', x: 'a' } });
  assert.deepEqual(own.rules, { text: 'Пиши как $& {{lang}}' });
  assert.match(p.translate('ru', own), /Пиши как \$& \{\{lang\}\}[\s\S]*@@12@@/);
  assert.equal(p.guide('ru', own), p.guide('ru', tidySettings(null)));
  assert.deepEqual(tidySettings({ v: 4, target: 'ru', rules: { ru: { text: 'a' }, es: { text: 'b' } } }).rules, { text: 'a' }); // так хранила 4.4
  assert.doesNotMatch(p.term('de', { length: 'short', links: false }), /@@links@@/);
});

test('библиотека: закладки, группы, файлы, история', () => {
  const { Library } = require('../src/library');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lib-'));
  const l = new Library(dir);
  const b = l.addBookmark('https://a.example/', 'A');
  assert.equal(l.addBookmark('https://a.example/', 'B').id, b.id);
  assert.equal(l.addBookmark('javascript:alert(1)', 'x'), null);
  const g1 = l.addGroup(' AWS '), g2 = l.addGroup('Потом');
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
  l.visit('https://a.example/', 'A'); l.visit('https://b.example/', 'B'); l.visit('https://a.example/', ''); l.visit('app://x', 'нет');
  assert.deepEqual(l.history.map((h) => h.title), ['A', 'B']);
  l.remove('bookmark', b.id);
  l.flush();
  const again = new Library(dir);
  assert.deepEqual([again.bookmarks.length, again.groups[1].items.length, again.history.length], [0, 0, 2]);
  again.forget('https://b.example/');
  assert.equal(again.history.length, 1);
  fs.rmSync(dir, { recursive: true });
});

test('вопрос к Google: язык ответа и только страницы Google в панели', () => {
  const { googleURL, isGoogle } = require('../src/google');
  const u = new URL(googleURL('landing zone', 'AWS & co', 'ru'));
  assert.deepEqual([u.searchParams.get('udm'), u.searchParams.get('hl')], ['50', 'ru']);
  assert.match(u.searchParams.get('q'), /«landing zone».*AWS & co.*на русском/);
  assert.match(new URL(googleURL('x', 'y', 'pl')).searchParams.get('q'), /Answer in Polish/);
  assert.equal(new URL(googleURL('x', 'y', 'zh-Hans')).searchParams.get('hl'), 'zh-CN');
  assert.deepEqual(['https://consent.google.com/x', 'https://www.google.pl/', 'https://google.co.uk/', 'https://notgoogle.com/', 'https://google.com.evil.example/', 'http://www.google.com/'].map(isGoogle), [true, true, true, false, false, false]);
});

test('предложения перевода находят свои пары', () => {
  const { sentences, pairUp } = require('../ui/pairs');
  const run = (a, b) => { const x = sentences(a, 'ru'), y = sentences(b, 'en'); return pairUp(a, x, b, y).map(([i, i2, j, j2]) => [a.slice(x[i][0], x[i2 - 1][1]), b.slice(y[j][0], y[j2 - 1][1])]); };
  assert.deepEqual(run('Один tenant шумит. Остальные страдают от этого.', 'One tenant is noisy. The others suffer from it.').map((p) => p[1]), ['One tenant is noisy.', 'The others suffer from it.']);
  // Два коротких предложения оригинала слиты в переводе в одно.
  const merged = run('Каждый аккаунт изолирован, а ошибки не выходят наружу. В сервисе Amazon SQS есть fair queues с 2025 года.', 'Each account is isolated. Errors stay inside it. Amazon SQS has had fair queues since 2025.');
  assert.deepEqual(merged.map((p) => p[1]), ['Each account is isolated. Errors stay inside it.', 'Amazon SQS has had fair queues since 2025.']);
  assert.deepEqual(pairUp('', [], 'x', [[0, 1]]), [[0, 0, 0, 1]]);
});

test('что не статья, остаётся без перевода', () => {
  const blocks = Array.from({ length: 10 }, () => ({ kind: 'text', src: 'word '.repeat(10) }));
  blocks[8].kind = 'code';
  const r = T.takeSkip('Subject: x\nTerms:\na | b\nSkip: 0, 2, 7–99', blocks);
  assert.deepEqual(r, { guide: 'Subject: x\nTerms:\na | b', skip: [2, 7, 9] });
  assert.deepEqual(T.takeSkip('x\nSkip: none', blocks), { guide: 'x', skip: [] });
  assert.deepEqual(T.takeSkip('Skip: 1-7', blocks).skip, []); // отброшено больше половины: не верим
  blocks[2].skip = true;
  assert.ok(!T.pending(blocks).includes(2));
});

test('язык оригинала узнаётся по тексту', () => {
  const { detectLang } = require('../ui/pairs');
  const say = {
    en: 'The service keeps the data of every tenant in one place, and this is the reason that you have to think about isolation.',
    de: 'Der Dienst speichert die Daten aller Kunden an einem Ort, und das ist der Grund, warum man sich mit der Isolation beschäftigt.',
    pl: 'Usługa przechowuje dane w jednym miejscu i to jest powód, że nie można zapomnieć o izolacji, a także o kosztach dla klientów.',
    es: 'El servicio guarda los datos de todos los clientes en un lugar, y es la razón por la que se habla de aislamiento.',
    ru: 'Сервис хранит данные всех клиентов в одном месте, и это причина, по которой приходится думать об изоляции.',
    uk: 'Сервіс зберігає дані всіх клієнтів в одному місці, і це причина, з якої доводиться думати про ізоляцію її даних.',
    ja: 'このサービスはすべてのテナントのデータを一か所に保存します。だから分離について考える必要があります。詳しく説明します。',
  };
  for (const [lang, text] of Object.entries(say)) assert.equal(detectLang(text), lang);
  assert.equal(detectLang('AWS SQS'), '');
});

test('ответ не на том языке замечен', () => {
  const es = 'Los inquilinos suelen beneficiarse de las actualizaciones automáticas del modelo sin personalizaciones por inquilino, y es una ventaja para la mayoría de los clientes.';
  const ru = 'Арендаторы обычно получают обновления модели автоматически, без отдельной настройки для каждого из них.';
  const en = 'Tenants typically benefit from automatic model updates without per-tenant customizations, and this is one of the reasons that it is recommended for them.';
  for (const [text, lang, wrong] of [[es, 'es', false], [ru, 'ru', false], [ru, 'es', true], [es, 'ru', true], [en, 'ru', true], [en, 'es', true], [es, 'pt-BR', true],
    ['Доверие к агенту', 'es', true], ['AgentCore Runtime, Gateway, Memory', 'ru', false], ['Amazon Bedrock AgentCore', 'es', false], [es, 'ca', false], ['<code>где</code> run', 'es', false]]) assert.equal(T.wrongLang(text, lang), wrong, lang + ' ' + text.slice(0, 30));
});

test('переводы на разные языки хранятся рядом', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c-'));
  const store = new Store(dir);
  const a = store.add({ url: 'https://x', title: 'T', skeleton: '', blocks: [{ kind: 'text', src: 'one', dst: 'uno' }, { kind: 'text', src: '42', dst: '42' }, { kind: 'text', src: 'bio', skip: true }] });
  Object.assign(a, { lang: 'es', guide: 'G' });
  store.switchLang(a, 'ru');
  assert.deepEqual([a.lang, a.guide, a.blocks[0].dst, a.blocks[1].dst, a.blocks[2].skip], ['ru', '', undefined, '42', undefined]);
  a.blocks[0].dst = 'один';
  store.switchLang(a, 'es');
  assert.deepEqual([a.guide, a.blocks[0].dst, a.blocks[2].skip, Object.keys(a.other)], ['G', 'uno', true, ['ru']]);
  assert.equal(new Store(dir).get(a.id).other.ru.parts[0], 'один');
  const row = store.list()[0]; // на «Домике» видны оба
  assert.deepEqual(row.langs.map((x) => [x.lang, x.n]), [['es', 100], ['ru', 50]]);
  assert.equal(row.title, 'T');
  // Абзац не на том языке после запуска снова ждёт перевода.
  a.blocks[0].dst = 'Доверие к агенту';
  store.save(a);
  const again = new Store(dir).get(a.id);
  assert.equal(again.blocks[0].dst, undefined);
  assert.deepEqual(T.pending(again.blocks), [0]);
});

test('расход токенов у обеих программ', () => {
  const last = { type: 'result', result: 'x', usage: { input_tokens: 1, output_tokens: 1 } };
  assert.deepEqual(feed('claude', [{ ...last, modelUsage: { a: { inputTokens: 10, outputTokens: 5, cacheReadInputTokens: 100, cacheCreationInputTokens: 20 }, b: { inputTokens: 1, outputTokens: 1 } } }]).usage, { read: 131, cached: 100, wrote: 6 });
  assert.deepEqual(feed('claude', [{ ...last, usage: { input_tokens: 7, output_tokens: 3, cache_read_input_tokens: 2 } }]).usage, { read: 9, cached: 2, wrote: 3 });
  // Остановили на полпути: известно только то, что пришло вначале.
  assert.deepEqual(feed('claude', [{ type: 'stream_event', event: { type: 'message_start', message: { usage: { input_tokens: 40, output_tokens: 1 } } } }]).usage, { read: 40, cached: 0, wrote: 1, rough: true });
  assert.deepEqual(feed('codex', [{ type: 'turn.completed', usage: { input_tokens: 50, cached_input_tokens: 30, output_tokens: 4 } }]).usage, { read: 50, cached: 30, wrote: 4 });
});

test('модели: список терминов поручен средней, версия запоминается', async () => {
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

test('остаток лимита: разные ответы на /usage и данные из потока', () => {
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
  assert.deepEqual(ag.lastLimits('claude'), { limits: [], asOf: null }); // время сброса прошло
});

test('редактор меняет только исправленное и не теряет ссылки', async () => {
  const { Translator } = require('../src/translate');
  const T = require('../src/text');
  const blocks = ['one', 'two <a n="1">link</a>', 'three'].map((src) => ({ kind: 'text', src }));
  const a = { id: 'x', title: 't', url: 'u', lang: 'ru', blocks, guide: 'g' }, kinds = [];
  const store = { settings: { edit: true, rules: {}, terms: 'usual' }, dict: () => new Map(), save() {} };
  const agent = { run: async ({ kind, prompt }) => {
    kinds.push(kind);
    if (kind === 'translate') return { text: '@@0@@ первый\n@@1@@ второй <a n="1">ссылка</a>\n@@2@@ третий' };
    assert.match(prompt, /<translation>\n@@0@@ первый/);
    return { text: '@@0@@ лучший\n@@1@@ второй без ссылки\n@@9@@ чужой' };
  } };
  const tr = new Translator(store, agent), run = () => tr.translate(a, [0, 1, 2], { signal: new AbortController().signal }, false);
  await run();
  assert.deepEqual(kinds, ['translate', 'edit']);
  assert.deepEqual(a.blocks.map((b) => b.dst), ['лучший', 'второй <a n="1">ссылка</a>', 'третий']);
  store.settings.edit = false;
  await run();
  assert.equal(kinds.length, 3);
  assert.ok(!T.sameTags('длинный перевод абзаца целиком', 'обрывок'));
  assert.equal(tidySettings({ v: 4, edit: false }).edit, false);
  assert.equal(tidySettings({ v: 4 }).edit, true);
});

test('настройки шагов: модель, тщательность, размер куска, правила редактора', () => {
  const prompts = require('../src/prompts');
  const s = tidySettings({ v: 4, chunk: 5000, claude: { edit: 'opus', translate: 'haiku', effort: { edit: 'high', study: 'bad' } }, rules: { edit: 'Только опечатки.' } });
  assert.equal(s.claude.edit, 'opus');
  assert.deepEqual(s.claude.effort, { translate: 'medium', study: 'medium', edit: 'high', explain: 'low' });
  assert.equal(s.chunk, 5000);
  assert.match(prompts.edit('ru', s), /<rules>\nТолько опечатки\.\n<\/rules>/);
  assert.match(prompts.edit('ru', tidySettings({ v: 4, chunk: 7 })), /phrases nobody says/);
  assert.equal(tidySettings({ v: 4, chunk: 7 }).chunk, 10000);
  assert.equal(tidySettings(null).codex.effort.explain, 'low');
});

test('расход токенов: по дням и по каждому переводу', () => {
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
  a.blocks[0].dst = 'раз';
  store.switchLang(a, 'es');
  Object.assign(a, { guide: 'g' });
  assert.deepEqual(store.list()[0].langs.map((x) => [x.lang, x.tokens]), [['es', 0], ['ru', 7]]);
});

test('данные из папки прежнего названия переезжают целиком и один раз', () => {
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
