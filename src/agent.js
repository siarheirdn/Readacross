'use strict';
// Runs the installed Claude Code or Codex non-interactively. These programs handle
// signing in themselves, we never see passwords or tokens.
const { spawn, execFile, execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { StringDecoder } = require('node:string_decoder');
const readline = require('node:readline');
const { t } = require('./i18n');

const WIN = process.platform === 'win32';
const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };

// A program installed while ours is running is not in our PATH yet: Windows gives a new PATH only
// to new processes. So read the current one from the registry.
function registryPath(out, env = process.env) {
  const value = out.match(/^\s*Path\s+REG_\w+\s+(.+?)\s*$/im)?.[1] || '';
  const vars = Object.fromEntries(Object.entries(env).map(([k, v]) => [k.toLowerCase(), v]));
  return value.split(';').map((d) => d.trim().replace(/%([^%]+)%/g, (m, k) => vars[k.toLowerCase()] ?? m)).filter(Boolean);
}
function freshPath() {
  if (!WIN) return [];
  try { return registryPath(execFileSync('reg', ['query', 'HKCU\\Environment', '/v', 'Path'], { encoding: 'utf8', windowsHide: true, timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] })); } catch { return []; }
}

// On Windows npm installs a .cmd wrapper that mangles quotes and empty arguments.
// The real exe is deeper, and `inner` lists those paths.
function find(name, inner) {
  const home = os.homedir();
  const dirs = (process.env.PATH || process.env.Path || '').split(path.delimiter).filter(Boolean);
  // On Mac and Linux a program opened from a menu does not get PATH from the terminal.
  dirs.push(path.join(home, '.local', 'bin'), path.join(home, '.npm-global', 'bin'));
  if (WIN) dirs.push(path.join(process.env.APPDATA || home, 'npm'), path.join(home, 'scoop', 'shims'));
  else dirs.push('/opt/homebrew/bin', '/usr/local/bin', path.join(home, '.volta', 'bin'));
  const look = (list) => {
    for (const d of list) {
      for (const p of WIN ? [`${name}.exe`, ...inner.map((i) => 'node_modules/' + i)] : [name]) {
        const full = path.join(d, p);
        if (isFile(full)) return full;
      }
    }
    return '';
  };
  return look(dirs) || look(freshPath());
}

const cleanURL = (u) => u.trim().replace(/[.,;)\]}/]+$/, '');

function collectURLs(v, out) {
  if (typeof v === 'string') for (const u of v.match(/https?:\/\/[^\s"'<>\\]+/g) || []) out.add(cleanURL(u));
  else if (v && typeof v === 'object') for (const x of Object.values(v)) collectURLs(x, out);
}

// Line-by-line parsing: every line of output is a separate JSON event.
// Usage in a common form: read (cache included), read from the cache, written.
const spent = (u) => ({ read: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0), cached: u.cache_read_input_tokens || 0, wrote: u.output_tokens || 0 });

function createParser(handle, onText, onRetry) {
  const ans = { text: '', all: '', urls: null, error: '', done: false, usage: null, limits: [] };
  let buf = '';
  const say = (t) => { ans.all += t; onText?.(t); };
  const line = (l) => {
    let ev;
    try { ev = JSON.parse(l); } catch { return; }
    handle(ev, ans, say, onRetry);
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

// These steps use the mid-range model: the cheap one makes noticeably more translation mistakes.
const CAREFUL = ['study', 'translate', 'edit'];

const claude = {
  title: 'Claude Code',
  login: 'claude auth login',
  install: WIN ? 'irm https://claude.ai/install.ps1 | iex' : 'curl -fsSL https://claude.ai/install.sh | bash',
  guide: 'https://code.claude.com/docs/en/setup',
  signedOut: async (bin) => /"loggedIn"\s*:\s*false/.test((await capture(bin, ['auth', 'status'], claude)).out),
  update: 'claude update',
  locate: () => find('claude', ['@anthropic-ai/claude-code/bin/claude.exe']),
  // These are family names: Claude Code picks the latest version of each by itself.
  models: async () => ['haiku', 'sonnet', 'opus', 'fable'],
  cheapest: async () => 'haiku',
  middle: async () => 'sonnet',
  plan: claudePlan,
  // Variables that send requests through the paid API or a cloud, and those that alone are enough
  // to sign in. They are passed on only if the user has chosen to pay by key.
  paid: /^(ANTHROPIC_.*|CLAUDE_CODE_USE_.*)$/i,
  keys: ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY'],
  // A picture can only be passed inside a message in JSON.
  input: (prompt, image) => (image ? JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: image.type, data: image.data } }, { type: 'text', text: prompt }] } }) + '\n' : prompt),
  async args({ model, system, search, image, effort = 'low' }) {
    const a = ['-p', '--model', model, '--system-prompt-file', system,
      '--tools', search ? 'WebSearch' : '', '--strict-mcp-config', '--disable-slash-commands', '--no-chrome',
      '--safe-mode', '--no-session-persistence', '--output-format', 'stream-json', '--verbose', '--include-partial-messages'];
    if (search) a.push('--allowedTools', 'WebSearch');
    if (image) a.push('--input-format', 'stream-json');
    if (!model.includes('haiku')) a.push('--effort', effort);
    return a;
  },
  handle(ev, ans, say, retry) {
    // The server is overloaded or limits requests, and Claude Code waits before the next attempt.
    if (ev.type === 'system' && ev.subtype === 'api_retry') retry?.(ev.retry_delay_ms || 0, ev.error_status || ev.error === 'unknown' ? [ev.error, ev.error_status].filter(Boolean).join(' ') : 'no response');
    // Exact usage arrives at the end. If stopped earlier, we keep what is known so far.
    const part = ev.type === 'stream_event' && (ev.event?.message?.usage || ev.event?.usage);
    if (part) ans.usage = { ...spent(part), read: Math.max(spent(part).read, ans.usage?.read || 0), cached: Math.max(spent(part).cached, ans.usage?.cached || 0), rough: true };
    if (ev.type === 'result') {
      // The answer came from the model that wrote the most.
      ans.version = Object.entries(ev.modelUsage || {}).sort((x, y) => (y[1].outputTokens || 0) - (x[1].outputTokens || 0))[0]?.[0] || '';
      const all = Object.values(ev.modelUsage || {}).map((u) => spent({ input_tokens: u.inputTokens, output_tokens: u.outputTokens, cache_read_input_tokens: u.cacheReadInputTokens, cache_creation_input_tokens: u.cacheCreationInputTokens }));
      if (all.length) ans.usage = all.reduce((x, y) => ({ read: x.read + y.read, cached: x.cached + y.cached, wrote: x.wrote + y.wrote }));
      else if (ev.usage) ans.usage = spent(ev.usage);
    }
    if (ev.type === 'rate_limit_event') ans.limits = readWindows(ev.rate_limit_info);
    if (ev.type === 'stream_event' && ev.event?.delta?.type === 'text_delta') say(ev.event.delta.text);
    else if (ev.type === 'user') collectURLs(ev.message, ans.urls ??= new Set()); // this is how search results arrive
    else if (ev.type === 'result') {
      ans.text = ev.result || '';
      ans.done = !ev.is_error;
      if (ev.is_error) ans.error = ans.text;
    }
  },
};

// Everything that would let the model go beyond the text: commands, browser, extensions.
const CODEX_OFF = ['shell_tool', 'unified_exec', 'apps', 'plugins', 'browser_use', 'computer_use', 'image_generation',
  'view_image', 'goals', 'hooks', 'multi_agent', 'tool_suggest', 'sleep_tool'];
const codexKnown = new Map();
const codexCheap = new Map();

const codex = {
  title: 'Codex',
  login: 'codex login',
  install: WIN ? 'irm https://chatgpt.com/codex/install.ps1 | iex' : 'curl -fsSL https://chatgpt.com/codex/install.sh | sh',
  guide: 'https://developers.openai.com/codex/cli',
  signedOut: async (bin) => { const { out, err } = await capture(bin, ['login', 'status'], codex); return /not logged in/i.test(out + err); },
  update: 'npm install -g @openai/codex@latest',
  locate: () => find('codex', ['x64', 'arm64'].flatMap((arch) => {
    const tail = `@openai/codex-win32-${arch}/vendor/${arch === 'x64' ? 'x86_64' : 'aarch64'}-pc-windows-msvc/bin/codex.exe`;
    return [`@openai/codex/node_modules/${tail}`, tail];
  })),
  async models(bin) {
    const { out } = await capture(bin, ['debug', 'models']);
    return JSON.parse(out).models.filter((m) => m.visibility === 'list').map((m) => m.slug);
  },
  // OpenAI's cheap family is called luna now, it used to be mini and nano.
  // Codex lists models from newest to oldest, so take the first match.
  async cheapest(bin) {
    if (!codexCheap.has(bin)) codexCheap.set(bin, (await this.models(bin)).find((m) => /luna|nano|mini/.test(m)) || '');
    return codexCheap.get(bin);
  },
  // The mid-range family: sol or terra. Take the newest.
  async middle(bin) {
    const list = await this.models(bin);
    return list.find((m) => /sol|terra/.test(m)) || list[0] || '';
  },
  plan: codexPlan,
  paid: /^(OPENAI_.*|CODEX_API_KEY)$/i,
  keys: ['CODEX_API_KEY'],
  input: (prompt) => prompt,
  async args({ model, system, search, image, bin, dir, effort = 'low' }) {
    // Codex treats an unknown switch as an error, so ask which ones it knows.
    if (!codexKnown.has(bin)) codexKnown.set(bin, new Set((await capture(bin, ['features', 'list'])).out.split('\n').map((l) => l.split(/\s/)[0])));
    const off = CODEX_OFF.filter((f) => codexKnown.get(bin).has(f)).flatMap((f) => ['--disable', f]);
    return ['exec', '--json', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check',
      '--sandbox', 'read-only', '-C', dir, '--web-search', search ? 'live' : 'disabled', '--no-subagents', ...off,
      '-c', `model_instructions_file=${JSON.stringify(system)}`, '-c', 'approval_policy="never"',
      '--effort', effort, ...(image ? ['--image', image.file] : []), ...(model ? ['--model', model] : []), '-'];
  },
  handle(ev, ans, say, retry) {
    if (ev.type === 'error' && /^reconnecting/i.test(ev.message || '')) retry?.(0, 'no response'); // it goes on by itself
    if (ev.type === 'item.completed' && ev.item?.type === 'agent_message') {
      say((ans.all && '\n') + ev.item.text);
      ans.text = ev.item.text;
    } else if (ev.type === 'turn.completed') {
      ans.done = true;
      // Codex already includes the cache in what was read.
      if (ev.usage?.input_tokens) ans.usage = { read: ev.usage.input_tokens, cached: ev.usage.cached_input_tokens || 0, wrote: ev.usage.output_tokens || 0 };
    } else if (ev.type === 'turn.failed') ans.error = ev.error?.message || 'turn.failed';
    else if (ev.type === 'error') ans.error = ev.message || ans.error;
  },
};

const TOOLS = { claude, codex };

// Plan and remaining limit. Neither command uses up the limit.
async function claudePlan(bin) {
  const status = await capture(bin, ['auth', 'status'], claude);
  let who = {};
  try { who = JSON.parse(status.out); } catch { /* an old version answers in plain text */ }
  if (!status.ok || who.loggedIn === false) return { loggedIn: false };
  // Sometimes Claude Code fails to fetch the limits in time and silently returns an empty field. Then ask again.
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

// readUsage extracts the remaining limit from the answer to /usage. The JSON may follow warnings,
// and verbose output is a list of messages. Old versions give the limit only as text.
function readUsage({ out, err }) {
  let all = [];
  for (const s of [out, ...out.split('\n').reverse()]) { try { all = [JSON.parse(s)].flat(); break; } catch { /* try the next line */ } }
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

// The limit also comes along with model answers: { five_hour: { utilization: 0.4, resetsAt: … } }.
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

// codexServer asks Codex about the account over its own protocol.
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

// CLAUDECODE tells Claude Code that it runs inside itself, so it always goes.
const cleanEnv = (tool, env, byKey = false) => Object.fromEntries(Object.entries(env).filter(([k]) => !/^CLAUDECODE$/i.test(k) && (byKey || !tool.paid.test(k))));
const hasKey = (tool, env = process.env) => Object.entries(env).some(([k, v]) => v && tool.keys.includes(k.toUpperCase()));

function capture(bin, args, tool) {
  return new Promise((resolve) => {
    const env = tool ? cleanEnv(tool, process.env) : process.env;
    const child = execFile(bin, args, { env, windowsHide: true, timeout: 30_000, maxBuffer: 32 << 20 }, (e, out, err) => resolve({ ok: !e, out, err: err || e?.message || '' }));
    child.stdin?.on('error', () => {});
    child.stdin?.end(); // otherwise the program waits for text on stdin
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
    this.dir = dir; // an empty working directory, so that no foreign files are picked up
    this.getSettings = getSettings;
    this.live = new Set();
    // Which version really answered under each name: { claude: { haiku: 'claude-haiku-…' } }.
    this.knownFile = path.join(dir, 'limits.json');
    try { this.known = JSON.parse(fs.readFileSync(this.knownFile, 'utf8')); } catch { this.known = {}; }
    this.usageFile = path.join(dir, 'usage.json');
    try { this.days = JSON.parse(fs.readFileSync(this.usageFile, 'utf8')); } catch { this.days = {}; }
    this.seenFile = path.join(dir, 'models.json');
    try { this.seen = JSON.parse(fs.readFileSync(this.seenFile, 'utf8')); } catch { this.seen = {}; }
    fs.mkdirSync(dir, { recursive: true });
    for (const f of fs.readdirSync(dir)) if (/^system-.*\.(txt|png|jpg)$/.test(f)) fs.rmSync(path.join(dir, f), { force: true });
  }

  stopAll() { for (const c of this.live) c.kill(); }

  // current chooses the program. Until the user picks one, take the one that is installed.
  current(provider = this.getSettings().provider, given) {
    if (!TOOLS[provider]) provider = !claude.locate() && codex.locate() ? 'codex' : 'claude';
    const tool = TOOLS[provider];
    const explicit = given ?? this.getSettings()[provider].path;
    if (explicit && !isFile(explicit)) throw new Error(t('error.noFile', { file: explicit }));
    const bin = explicit || tool.locate();
    if (!bin) throw new Error(t('error.notInstalled', { tool: tool.title }));
    return { provider, tool, bin };
  }

  byKey(provider) { return this.getSettings()[provider].billing === 'key'; }

  // subscription collects everything the settings show about the program and the plan.
  async subscription(provider, given, billing) {
    const { tool, bin } = this.current(provider, given);
    const version = await capture(bin, ['--version']);
    if (!version.ok) throw new Error(explainError(tool, version.err.trim()));
    const byKey = billing ? billing === 'key' : this.byKey(provider), key = byKey && hasKey(tool);
    const [plan, cheapest] = await Promise.all([key ? { loggedIn: true, plan: '', paid: true, limits: [] } : tool.plan(bin), tool.cheapest(bin).catch(() => '')]);
    let asOf = null;
    if (plan.limits?.length) this.noteLimits(provider, plan.limits);
    else if (plan.loggedIn && !plan.paid) ({ limits: plan.limits, asOf } = this.lastLimits(provider));
    return { version: version.out.match(/\d+(\.\d+)+/)?.[0] || '', login: tool.login, cheapest, asOf, noKey: byKey && !key ? tool.keys[0] : '', ...plan };
  }

  // setup tells the home page which program is still to be installed or signed in to.
  // A program that gives no clear answer counts as ready: do not nag without a reason.
  async setup() {
    return Promise.all(Object.entries(TOOLS).map(async ([id, tool]) => {
      const given = this.getSettings()[id].path, bin = given && isFile(given) ? given : tool.locate();
      const ready = !!bin && ((this.byKey(id) && hasKey(tool)) || !(await tool.signedOut(bin).catch(() => false)));
      return { id, installed: !!bin, ready, install: tool.install, login: tool.login, guide: tool.guide };
    }));
  }

  // test sends one short request: only that proves that the subscription answers.
  async test(provider, given, model, billing) {
    const started = Date.now();
    const ans = await this.run({ provider, given, model, billing, system: 'Answer with one word.', prompt: 'Reply with the word OK.' });
    return { model: ans.version || ans.model, seconds: ((Date.now() - started) / 1000).toFixed(1) };
  }

  async models(provider) {
    const { tool, bin } = this.current(provider);
    return { models: await tool.models(bin), cheapest: await tool.cheapest(bin), middle: await tool.middle(bin), seen: this.seen[provider] || {} };
  }

  // run returns {text, all, urls}: the last message, the whole text and the addresses
  // found by search. urls is null if the program does not report them.
  // The last known limit, shown when the program does not answer a direct question.
  noteLimits(provider, rows) {
    const key = (x) => x.period + x.name, old = this.known[provider]?.rows || [];
    this.known[provider] = { at: new Date().toISOString(), rows: [...old.filter((x) => !rows.some((y) => key(x) === key(y))), ...rows] };
    try { fs.writeFileSync(this.knownFile, JSON.stringify(this.known)); } catch { /* not remembered, no harm done */ }
  }

  lastLimits(provider) {
    const x = this.known[provider], limits = (x?.rows || []).filter((r) => r.resets && new Date(r.resets) > new Date()); // after a reset the number is no longer true
    return { limits, asOf: limits.length ? x.at : null };
  }

  // Usage of the whole program by day: translation, editing, questions and explanations.
  noteUsage({ read, wrote }, now = new Date()) {
    const day = dayOf(now);
    this.days[day] = (this.days[day] || 0) + read + wrote;
    try { fs.writeFileSync(this.usageFile, JSON.stringify(this.days)); } catch { /* the counter is not worth failing a translation */ }
  }

  usage(now = new Date()) {
    const week = dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6)), all = Object.entries(this.days);
    const sum = (list) => list.reduce((n, [, x]) => n + x, 0);
    return { today: this.days[dayOf(now)] || 0, week: sum(all.filter(([d]) => d >= week)), total: sum(all), since: all.map(([d]) => d).sort()[0] || null };
  }

  noteVersion(provider, model, real) {
    if (!real || real === model || this.seen[provider]?.[model] === real) return;
    (this.seen[provider] ||= {})[model] = real;
    try { fs.writeFileSync(this.seenFile, JSON.stringify(this.seen)); } catch { /* only a hint in the settings */ }
  }

  // image is {type, data}, data in base64.
  async run({ kind, system, prompt, image, search = false, signal, onText, onRetry, onUsage, provider: wanted, given, model: asked, billing }) {
    signal?.throwIfAborted();
    const { provider, tool, bin } = this.current(wanted, given);
    const model = (asked ?? this.getSettings()[provider][kind]) || await (CAREFUL.includes(kind) ? tool.middle(bin) : tool.cheapest(bin));
    const sys = path.join(this.dir, `system-${crypto.randomUUID()}.txt`);
    fs.writeFileSync(sys, system, { mode: 0o600 });
    if (image) {
      image = { ...image, file: sys.replace(/txt$/, image.type === 'image/png' ? 'png' : 'jpg') };
      if (tool === codex) fs.writeFileSync(image.file, Buffer.from(image.data, 'base64'), { mode: 0o600 });
    }
    const limit = AbortSignal.timeout(10 * 60_000);
    const parser = createParser(tool.handle, onText, onRetry);
    try {
      // The article comes from the internet, so there is no access to files or commands:
      // even if the page hides a command for the model, there is nothing to run it with.
      const args = await tool.args({ model, system: sys, search, image, bin, dir: this.dir, effort: this.getSettings()[provider]?.effort?.[kind] });
      signal?.throwIfAborted();
      return await new Promise((resolve, reject) => {
        const child = spawn(bin, args, {
          cwd: this.dir, env: cleanEnv(tool, process.env, billing ? billing === 'key' : this.byKey(provider)), windowsHide: true,
          signal: signal ? AbortSignal.any([signal, limit]) : limit,
        });
        this.live.add(child);
        const dec = new StringDecoder('utf8');
        let stderr = '';
        child.stdout.on('data', (d) => parser.push(dec.write(d)));
        child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-3000); });
        child.stdin.on('error', () => {}); // the program may have exited early, close will tell why
        child.stdin.end(tool.input(prompt, image));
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
      if (image) fs.rmSync(image.file, { force: true });
      if (parser.ans.usage) { this.noteUsage(parser.ans.usage); onUsage?.(parser.ans.usage); } // a stopped request has used the limit too
    }
  }
}

module.exports = { Agent, TOOLS, cleanEnv, hasKey, createParser, cleanURL, registryPath, readUsage, readWindows };
