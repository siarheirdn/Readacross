'use strict';
// Запускает установленный Claude Code или Codex в неинтерактивном режиме. Вход в
// аккаунт делают сами эти программы, паролей и токенов мы не видим.
const { spawn, execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { StringDecoder } = require('node:string_decoder');
const readline = require('node:readline');
const { t } = require('./i18n');

const WIN = process.platform === 'win32';
const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };

// npm на Windows ставит обёртку .cmd, она портит кавычки и пустые аргументы.
// Настоящий exe лежит глубже, эти пути и перечислены в inner.
function find(name, inner) {
  const home = os.homedir();
  const dirs = (process.env.PATH || process.env.Path || '').split(path.delimiter).filter(Boolean);
  // Программа, открытая из меню, на Mac и Linux не получает PATH из терминала.
  dirs.push(path.join(home, '.local', 'bin'), path.join(home, '.npm-global', 'bin'));
  if (WIN) dirs.push(path.join(process.env.APPDATA || home, 'npm'), path.join(home, 'scoop', 'shims'));
  else dirs.push('/opt/homebrew/bin', '/usr/local/bin', path.join(home, '.volta', 'bin'));
  for (const d of dirs) {
    for (const p of WIN ? [`${name}.exe`, ...inner.map((i) => 'node_modules/' + i)] : [name]) {
      const full = path.join(d, p);
      if (isFile(full)) return full;
    }
  }
  return '';
}

const cleanURL = (u) => u.trim().replace(/[.,;)\]}/]+$/, '');

function collectURLs(v, out) {
  if (typeof v === 'string') for (const u of v.match(/https?:\/\/[^\s"'<>\\]+/g) || []) out.add(cleanURL(u));
  else if (v && typeof v === 'object') for (const x of Object.values(v)) collectURLs(x, out);
}

// Построчный разбор: каждая строка вывода это отдельное событие в JSON.
// Расход в общем виде: прочитано (вместе с кэшем), из них из кэша, написано.
const spent = (u) => ({ read: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0), cached: u.cache_read_input_tokens || 0, wrote: u.output_tokens || 0 });

function createParser(handle, onText) {
  const ans = { text: '', all: '', urls: null, error: '', done: false, usage: null, limits: [] };
  let buf = '';
  const say = (t) => { ans.all += t; onText?.(t); };
  const line = (l) => {
    let ev;
    try { ev = JSON.parse(l); } catch { return; }
    handle(ev, ans, say);
  };
  return {
    ans,
    push(s) {
      const lines = (buf + s).split('\n');
      buf = lines.pop();
      lines.forEach(line);
    },
    end() { if (buf) line(buf); buf = ''; },
  };
}

// Для этого берём среднюю модель: дешёвая заметно чаще ошибается в переводе.
const CAREFUL = ['study', 'translate', 'edit'];

const claude = {
  title: 'Claude Code',
  login: 'claude auth login',
  update: 'claude update',
  locate: () => find('claude', ['@anthropic-ai/claude-code/bin/claude.exe']),
  // Это имена линеек: Claude Code сама подставляет свежую версию каждой.
  models: async () => ['haiku', 'sonnet', 'opus', 'fable'],
  cheapest: async () => 'haiku',
  middle: async () => 'sonnet',
  plan: claudePlan,
  // Переменные, из-за которых запросы пошли бы через платный API или облако.
  paid: /^(ANTHROPIC_.*|CLAUDECODE|CLAUDE_CODE_USE_.*)$/i,
  async args({ model, system, search, effort = 'low' }) {
    const a = ['-p', '--model', model, '--system-prompt-file', system,
      '--tools', search ? 'WebSearch' : '', '--strict-mcp-config', '--disable-slash-commands', '--no-chrome',
      '--safe-mode', '--no-session-persistence', '--output-format', 'stream-json', '--verbose', '--include-partial-messages'];
    if (search) a.push('--allowedTools', 'WebSearch');
    if (!model.includes('haiku')) a.push('--effort', effort);
    return a;
  },
  handle(ev, ans, say) {
    // Точный расход приходит в конце. Если остановить раньше, остаётся то, что успели узнать.
    const part = ev.type === 'stream_event' && (ev.event?.message?.usage || ev.event?.usage);
    if (part) ans.usage = { ...spent(part), read: Math.max(spent(part).read, ans.usage?.read || 0), cached: Math.max(spent(part).cached, ans.usage?.cached || 0), rough: true };
    if (ev.type === 'result') {
      // Ответ писала та модель, у которой больше всего написанного.
      ans.version = Object.entries(ev.modelUsage || {}).sort((x, y) => (y[1].outputTokens || 0) - (x[1].outputTokens || 0))[0]?.[0] || '';
      const all = Object.values(ev.modelUsage || {}).map((u) => spent({ input_tokens: u.inputTokens, output_tokens: u.outputTokens, cache_read_input_tokens: u.cacheReadInputTokens, cache_creation_input_tokens: u.cacheCreationInputTokens }));
      if (all.length) ans.usage = all.reduce((x, y) => ({ read: x.read + y.read, cached: x.cached + y.cached, wrote: x.wrote + y.wrote }));
      else if (ev.usage) ans.usage = spent(ev.usage);
    }
    if (ev.type === 'rate_limit_event') ans.limits = readWindows(ev.rate_limit_info);
    if (ev.type === 'stream_event' && ev.event?.delta?.type === 'text_delta') say(ev.event.delta.text);
    else if (ev.type === 'user') collectURLs(ev.message, ans.urls ??= new Set()); // так приходят результаты поиска
    else if (ev.type === 'result') {
      ans.text = ev.result || '';
      ans.done = !ev.is_error;
      if (ev.is_error) ans.error = ans.text;
    }
  },
};

// Всё, что позволило бы модели выйти за пределы текста: команды, браузер, расширения.
const CODEX_OFF = ['shell_tool', 'unified_exec', 'apps', 'plugins', 'browser_use', 'computer_use', 'image_generation',
  'view_image', 'goals', 'hooks', 'multi_agent', 'tool_suggest', 'sleep_tool'];
const codexKnown = new Map();
const codexCheap = new Map();

const codex = {
  title: 'Codex',
  login: 'codex login',
  update: 'npm install -g @openai/codex@latest',
  locate: () => find('codex', ['x64', 'arm64'].flatMap((arch) => {
    const tail = `@openai/codex-win32-${arch}/vendor/${arch === 'x64' ? 'x86_64' : 'aarch64'}-pc-windows-msvc/bin/codex.exe`;
    return [`@openai/codex/node_modules/${tail}`, tail];
  })),
  async models(bin) {
    const { out } = await capture(bin, ['debug', 'models']);
    return JSON.parse(out).models.filter((m) => m.visibility === 'list').map((m) => m.slug);
  },
  // Дешёвая линейка у OpenAI сейчас называется luna, раньше были mini и nano.
  // Codex перечисляет модели от новых к старым, поэтому берём первую такую.
  async cheapest(bin) {
    if (!codexCheap.has(bin)) codexCheap.set(bin, (await this.models(bin)).find((m) => /luna|nano|mini/.test(m)) || '');
    return codexCheap.get(bin);
  },
  // Средняя линейка: sol или terra. Берём самую новую.
  async middle(bin) {
    const list = await this.models(bin);
    return list.find((m) => /sol|terra/.test(m)) || list[0] || '';
  },
  plan: codexPlan,
  paid: /^(OPENAI_.*|CODEX_API_KEY)$/i,
  async args({ model, system, search, bin, dir, effort = 'low' }) {
    // Незнакомый выключатель Codex считает ошибкой, поэтому спрашиваем, какие он знает.
    if (!codexKnown.has(bin)) codexKnown.set(bin, new Set((await capture(bin, ['features', 'list'])).out.split('\n').map((l) => l.split(/\s/)[0])));
    const off = CODEX_OFF.filter((f) => codexKnown.get(bin).has(f)).flatMap((f) => ['--disable', f]);
    return ['exec', '--json', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check',
      '--sandbox', 'read-only', '-C', dir, '--web-search', search ? 'live' : 'disabled', '--no-subagents', ...off,
      '-c', `model_instructions_file=${JSON.stringify(system)}`, '-c', 'approval_policy="never"',
      '--effort', effort, ...(model ? ['--model', model] : []), '-'];
  },
  handle(ev, ans, say) {
    if (ev.type === 'item.completed' && ev.item?.type === 'agent_message') {
      say((ans.all && '\n') + ev.item.text);
      ans.text = ev.item.text;
    } else if (ev.type === 'turn.completed') {
      ans.done = true;
      // У Codex кэш уже входит в прочитанное.
      if (ev.usage?.input_tokens) ans.usage = { read: ev.usage.input_tokens, cached: ev.usage.cached_input_tokens || 0, wrote: ev.usage.output_tokens || 0 };
    } else if (ev.type === 'turn.failed') ans.error = ev.error?.message || 'turn.failed';
    else if (ev.type === 'error') ans.error = ev.message || ans.error;
  },
};

const TOOLS = { claude, codex };

// Тариф и остаток лимита. Обе команды выполняются на месте и лимит не тратят.
async function claudePlan(bin) {
  const status = await capture(bin, ['auth', 'status'], claude);
  let who = {};
  try { who = JSON.parse(status.out); } catch { /* старая версия отвечает текстом */ }
  if (!status.ok || who.loggedIn === false) return { loggedIn: false };
  // Иногда Claude Code не успевает получить лимиты и молча отдаёт пустое поле. Тогда спрашиваем ещё раз.
  let got = { limits: [], why: '' };
  for (let i = 0; i < 2 && !got.limits.length; i++) {
    if (i) await new Promise((r) => setTimeout(r, 2000));
    got = readUsage(await capture(bin, ['-p', '/usage', '--safe-mode', '--no-session-persistence', '--output-format', 'json'], claude));
  }
  return {
    loggedIn: true, plan: who.subscriptionType || '', account: who.email || '',
    paid: !who.subscriptionType && !!who.authMethod && !/claude|oauth/i.test(who.authMethod), ...got,
  };
}

// readUsage достаёт остаток из ответа на /usage. Перед JSON бывают предупреждения,
// а при подробном выводе приходит список сообщений. В старых версиях остаток только в тексте.
function readUsage({ out, err }) {
  let all = [];
  for (const s of [out, ...out.split('\n').reverse()]) { try { all = [JSON.parse(s)].flat(); break; } catch { /* пробуем следующую строку */ } }
  const res = all.findLast((m) => m?.type === 'result') || all.at(-1) || {};
  const rows = res.usage_report?.rate_limits?.limits || [];
  let limits = rows.filter((r) => Number.isFinite(r.percent)).map((r) => ({
    period: r.group === 'session' || r.kind === 'session' ? 'session' : 'week',
    name: r.scope?.model?.display_name || r.scope?.surface?.display_name || '', used: r.percent, resets: r.resets_at,
  }));
  const text = typeof res.result === 'string' ? res.result : out;
  if (!limits.length) {
    limits = [...text.matchAll(/current (session|week)(?: \(([^)]*)\))?\D{0,40}?(\d+(?:\.\d+)?)% used/gi)].map(([, p, name, n]) => ({ period: p.toLowerCase(), name: !name || /all models/i.test(name) ? '' : name, used: +n, resets: null }));
  }
  return { limits, why: limits.length ? '' : (err || text).trim().replace(/\s+/g, ' ').slice(0, 300) };
}

// Остаток приходит и вместе с ответами модели: { five_hour: { utilization: 0.4, resetsAt: … } }.
function readWindows(info) {
  const w = info?.unifiedWindows;
  const list = Array.isArray(w) ? w.map((x) => [x.type || x.rateLimitType || x.window || x.name || '', x]) : Object.entries(w || {});
  if (!list.length && info?.rateLimitType) list.push([info.rateLimitType, info]);
  return list.filter(([key, x]) => /^(five_hour|seven_day)/.test(key) && Number.isFinite(x?.utilization)).map(([key, x]) => ({
    period: key.startsWith('five_hour') ? 'session' : 'week', name: key.replace(/^(five_hour|seven_day)_?/, '').replaceAll('_', ' '),
    used: x.utilization * 100, resets: x.resetsAt ? new Date(x.resetsAt * 1000).toISOString() : null,
  }));
}

async function codexPlan(bin) {
  const { account, limits, why } = await codexServer(bin);
  if (!account) return { loggedIn: false };
  const windows = [limits?.primary, limits?.secondary].filter(Boolean);
  return {
    loggedIn: true, plan: account.planType || '', account: account.email || '', paid: account.type !== 'chatgpt',
    limits: windows.map((w) => ({
      period: w.windowDurationMins && w.windowDurationMins < 24 * 60 ? 'session' : 'week',
      name: '', used: w.usedPercent, resets: w.resetsAt ? new Date(w.resetsAt * 1000).toISOString() : null,
    })), why: why || '',
  };
}

// codexServer спрашивает у Codex об аккаунте по его собственному протоколу.
function codexServer(bin) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ['app-server'], { env: cleanEnv(codex, process.env), windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    const got = {};
    let over = false;
    const finish = (e) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      child.kill();
      if (e) reject(e); else resolve(got);
    };
    const timer = setTimeout(() => finish('account' in got ? null : new Error(t('error.noAnswer', { tool: codex.title }))), 20_000);
    const say = (o) => child.stdin.write(JSON.stringify(o) + '\n');
    child.stdin.on('error', () => {});
    child.on('error', finish);
    child.on('close', () => finish('account' in got ? null : new Error(t('error.noAnswer', { tool: codex.title }))));
    readline.createInterface({ input: child.stdout }).on('line', (l) => {
      let m;
      try { m = JSON.parse(l); } catch { return; }
      if (m.id === 1) {
        say({ method: 'initialized' });
        say({ id: 2, method: 'account/read', params: { refreshToken: false } });
      } else if (m.id === 2) {
        if (m.error) return finish(new Error(m.error.message));
        got.account = m.result.account;
        if (got.account?.type === 'chatgpt') say({ id: 3, method: 'account/rateLimits/read' }); else finish();
      } else if (m.id === 3) {
        got.limits = m.result?.rateLimits || Object.values(m.result?.rateLimitsByLimitId || {})[0];
        got.why = m.error?.message || '';
        finish();
      }
    });
    say({ id: 1, method: 'initialize', params: { clientInfo: { name: 'readacross', title: 'Readacross', version: '3' } } });
  });
}

const cleanEnv = (tool, env) => Object.fromEntries(Object.entries(env).filter(([k]) => !tool.paid.test(k)));

function capture(bin, args, tool) {
  return new Promise((resolve) => {
    const env = tool ? cleanEnv(tool, process.env) : process.env;
    const child = execFile(bin, args, { env, windowsHide: true, timeout: 30_000, maxBuffer: 32 << 20 }, (e, out, err) => resolve({ ok: !e, out, err: err || e?.message || '' }));
    child.stdin?.on('error', () => {});
    child.stdin?.end(); // иначе программа ждёт, не передадут ли ей текст
  });
}

function explainError(tool, reply) {
  const low = reply.toLowerCase();
  const p = { tool: tool.title, reply, login: tool.login, update: tool.update };
  if (/unknown option|unexpected argument|unknown feature/.test(low)) return t('error.old', p);
  if (/auth|login|logged in|signed in/.test(low)) return t('error.login', p);
  if (/limit|quota/.test(low)) return t('error.limit', p);
  return t('error.tool', p);
}

const dayOf = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');

class Agent {
  constructor(dir, getSettings) {
    this.dir = dir; // пустой рабочий каталог, чтобы не подхватывать чужие файлы
    this.getSettings = getSettings;
    this.live = new Set();
    // Какая версия на самом деле отвечала под каждым именем: { claude: { haiku: 'claude-haiku-…' } }.
    this.knownFile = path.join(dir, 'limits.json');
    try { this.known = JSON.parse(fs.readFileSync(this.knownFile, 'utf8')); } catch { this.known = {}; }
    this.usageFile = path.join(dir, 'usage.json');
    try { this.days = JSON.parse(fs.readFileSync(this.usageFile, 'utf8')); } catch { this.days = {}; }
    this.seenFile = path.join(dir, 'models.json');
    try { this.seen = JSON.parse(fs.readFileSync(this.seenFile, 'utf8')); } catch { this.seen = {}; }
    fs.mkdirSync(dir, { recursive: true });
    for (const f of fs.readdirSync(dir)) if (/^system-.*\.txt$/.test(f)) fs.rmSync(path.join(dir, f), { force: true });
  }

  stopAll() { for (const c of this.live) c.kill(); }

  // current выбирает программу. Пока человек не выбрал сам, берём ту, что установлена.
  current(provider = this.getSettings().provider, given) {
    if (!TOOLS[provider]) provider = !claude.locate() && codex.locate() ? 'codex' : 'claude';
    const tool = TOOLS[provider];
    const explicit = given ?? this.getSettings()[provider].path;
    if (explicit && !isFile(explicit)) throw new Error(t('error.noFile', { file: explicit }));
    const bin = explicit || tool.locate();
    if (!bin) throw new Error(t('error.notInstalled', { tool: tool.title }));
    return { provider, tool, bin };
  }

  // subscription собирает всё, что показывают настройки о программе и подписке.
  async subscription(provider, given) {
    const { tool, bin } = this.current(provider, given);
    const version = await capture(bin, ['--version']);
    if (!version.ok) throw new Error(explainError(tool, version.err.trim()));
    const [plan, cheapest] = await Promise.all([tool.plan(bin), tool.cheapest(bin).catch(() => '')]);
    let asOf = null;
    if (plan.limits?.length) this.noteLimits(provider, plan.limits);
    else if (plan.loggedIn) ({ limits: plan.limits, asOf } = this.lastLimits(provider));
    return { version: version.out.match(/\d+(\.\d+)+/)?.[0] || '', login: tool.login, cheapest, asOf, ...plan };
  }

  // test отправляет один короткий запрос: только он доказывает, что подписка отвечает.
  async test(provider, given, model) {
    const started = Date.now();
    const ans = await this.run({ provider, given, model, system: 'Answer with one word.', prompt: 'Reply with the word OK.' });
    return { model: ans.version || ans.model, seconds: ((Date.now() - started) / 1000).toFixed(1) };
  }

  async models(provider) {
    const { tool, bin } = this.current(provider);
    return { models: await tool.models(bin), cheapest: await tool.cheapest(bin), middle: await tool.middle(bin), seen: this.seen[provider] || {} };
  }

  // run возвращает {text, all, urls}: последнее сообщение, весь текст и найденные
  // поиском адреса. urls равно null, если программа их не сообщает.
  // Последний известный остаток: показываем его, если программа не ответила на прямой вопрос.
  noteLimits(provider, rows) {
    const key = (x) => x.period + x.name, old = this.known[provider]?.rows || [];
    this.known[provider] = { at: new Date().toISOString(), rows: [...old.filter((x) => !rows.some((y) => key(x) === key(y))), ...rows] };
    try { fs.writeFileSync(this.knownFile, JSON.stringify(this.known)); } catch { /* не запомнится, и ладно */ }
  }

  lastLimits(provider) {
    const x = this.known[provider], limits = (x?.rows || []).filter((r) => r.resets && new Date(r.resets) > new Date()); // после сброса число уже неверно
    return { limits, asOf: limits.length ? x.at : null };
  }

  // Расход всей программы по дням: перевод, проверка, вопросы и пояснения.
  noteUsage({ read, wrote }, now = new Date()) {
    const day = dayOf(now);
    this.days[day] = (this.days[day] || 0) + read + wrote;
    try { fs.writeFileSync(this.usageFile, JSON.stringify(this.days)); } catch { /* счётчик не важнее перевода */ }
  }

  usage(now = new Date()) {
    const week = dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6)), all = Object.entries(this.days);
    const sum = (list) => list.reduce((n, [, x]) => n + x, 0);
    return { today: this.days[dayOf(now)] || 0, week: sum(all.filter(([d]) => d >= week)), total: sum(all), since: all.map(([d]) => d).sort()[0] || null };
  }

  noteVersion(provider, model, real) {
    if (!real || real === model || this.seen[provider]?.[model] === real) return;
    (this.seen[provider] ||= {})[model] = real;
    try { fs.writeFileSync(this.seenFile, JSON.stringify(this.seen)); } catch { /* только подсказка в настройках */ }
  }

  async run({ kind, system, prompt, search = false, signal, onText, onUsage, provider: wanted, given, model: asked }) {
    signal?.throwIfAborted();
    const { provider, tool, bin } = this.current(wanted, given);
    const model = (asked ?? this.getSettings()[provider][kind]) || await (CAREFUL.includes(kind) ? tool.middle(bin) : tool.cheapest(bin));
    const sys = path.join(this.dir, `system-${crypto.randomUUID()}.txt`);
    fs.writeFileSync(sys, system, { mode: 0o600 });
    const limit = AbortSignal.timeout(10 * 60_000);
    const parser = createParser(tool.handle, onText);
    try {
      // Текст статьи приходит из интернета, поэтому доступа к файлам и командам нет:
      // даже если на странице спрятана команда для модели, выполнить её нечем.
      const args = await tool.args({ model, system: sys, search, bin, dir: this.dir, effort: this.getSettings()[provider]?.effort?.[kind] });
      signal?.throwIfAborted();
      return await new Promise((resolve, reject) => {
        const child = spawn(bin, args, {
          cwd: this.dir, env: cleanEnv(tool, process.env), windowsHide: true,
          signal: signal ? AbortSignal.any([signal, limit]) : limit,
        });
        this.live.add(child);
        const dec = new StringDecoder('utf8');
        let stderr = '';
        child.stdout.on('data', (d) => parser.push(dec.write(d)));
        child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-3000); });
        child.stdin.on('error', () => {}); // программа могла закрыться раньше, причину скажет close
        child.stdin.end(prompt);
        child.on('error', (e) => {
          this.live.delete(child);
          if (signal?.aborted) reject(signal.reason);
          else if (limit.aborted) reject(new Error(t('error.noAnswer', { tool: tool.title })));
          else reject(new Error(t('error.tool', { tool: tool.title, reply: e.message })));
        });
        child.on('close', (code) => {
          this.live.delete(child);
          parser.end();
          const { ans } = parser;
          this.noteVersion(provider, model, ans.version);
          if (ans.limits.length) this.noteLimits(provider, ans.limits);
          if (ans.done) resolve(Object.assign(ans, { model }));
          else reject(new Error(explainError(tool, ans.error.trim() || stderr.trim() || `exit code ${code}`)));
        });
      });
    } finally {
      fs.rmSync(sys, { force: true });
      if (parser.ans.usage) { this.noteUsage(parser.ans.usage); onUsage?.(parser.ans.usage); } // остановленный запрос тоже потратил лимит
    }
  }
}

module.exports = { Agent, TOOLS, cleanEnv, createParser, cleanURL, readUsage, readWindows };
