'use strict';
// Turns a web page into a skeleton of safe tags and a list of fragments to translate.

const SKIP = new Set('SCRIPT STYLE NOSCRIPT TEMPLATE SVG IFRAME OBJECT EMBED CANVAS AUDIO VIDEO BUTTON INPUT SELECT TEXTAREA NAV LINK META'.split(' '));
const KEEP = new Set('UL OL LI TABLE THEAD TBODY TFOOT TR TD TH BLOCKQUOTE FIGURE FIGCAPTION DL DT DD CAPTION'.split(' '));
const TEXT_HOLDERS = new Set('LI TD TH BLOCKQUOTE FIGCAPTION DT DD CAPTION'.split(' '));
const BLOCK_SELECTOR = 'address,article,aside,blockquote,caption,dd,details,div,dl,dt,figcaption,figure,footer,form,h1,h2,h3,h4,h5,h6,header,hr,img,li,main,ol,p,picture,pre,section,summary,table,tbody,td,tfoot,th,thead,tr,ul';

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function webURL(value, base) {
  try {
    const u = new URL(value, base);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : '';
  } catch { return ''; }
}

function extractArticle({ url, title, html, raw }) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const base = webURL(doc.querySelector('base[href]')?.getAttribute('href') || '', url) || url;
  // Resolve relative addresses here: otherwise they would point at our program.
  for (const a of doc.querySelectorAll('a[href]')) {
    const u = webURL(a.getAttribute('href'), base);
    if (u) a.setAttribute('href', u); else a.removeAttribute('href');
  }
  for (const i of doc.querySelectorAll('img')) {
    const src = i.getAttribute('data-src') || i.getAttribute('data-original') || i.getAttribute('data-lazy-src') || i.getAttribute('src') || '';
    const u = src.startsWith('data:image/') ? src : src && webURL(src, base);
    if (u) i.setAttribute('src', u); else i.remove();
  }

  let root = doc.body;
  let name = title || doc.title;
  if (!raw) {
    dropExtras(doc);
    const found = new Readability(doc.cloneNode(true)).parse();
    if (found && found.textContent.trim().length > 200) {
      root = new DOMParser().parseFromString(found.content, 'text/html').body;
      name = found.title || name;
    }
  }
  // The window title often includes the site name, then a single h1 is more accurate.
  const heads = doc.querySelectorAll('h1');
  const head = heads.length === 1 ? heads[0].textContent.replace(/\s+/g, ' ').trim() : '';
  if (!raw && head && (name || '').replace(/\s+/g, ' ').includes(head)) name = head;
  name = (name || url).replace(/\s+/g, ' ').trim();

  const blocks = [];
  const add = (b) => blocks.push(b) - 1;
  const titleHTML = `<h1 data-b="${add({ kind: 'heading', src: esc(name) })}"></h1>`;
  const body = walk(root, add, name);
  return { url, title: name, skeleton: titleHTML + body, blocks };
}

// Menus, comments, share buttons and lists of similar articles need no translation.
// But if that is the main part of the page, such as a forum thread, leave it.
const EXTRA_NAMES = /(^|[-_\s])(comments?|commentlist|disqus|respond|related|recommended|share|sharing|social|newsletter|subscribe|breadcrumbs?|cookies?|sidebar|site-(header|footer|nav))([-_\s]|$)/i;
function dropExtras(doc) {
  const all = doc.body.textContent.trim().length;
  for (const n of doc.body.querySelectorAll('nav,[role="navigation"],[role="banner"],[role="contentinfo"],[role="complementary"],div,section,aside,ul,ol,form,footer')) {
    if (!n.isConnected || n.closest('pre,code')) continue;
    const sure = n.matches('nav,[role]:not(div,section,ul,ol,form)') || /^(navigation|banner|contentinfo|complementary)$/.test(n.getAttribute('role') || '');
    if (!sure && !EXTRA_NAMES.test(n.id + ' ' + (n.getAttribute('class') || ''))) continue;
    if (n.querySelector('h1,article,main') || n.textContent.trim().length > all / 2) continue;
    n.remove();
  }
}

function walk(parent, add, title) {
  let out = '';
  let run = [];
  const flush = () => {
    out += leaf('p', 'text', run, add);
    run = [];
  };
  for (const n of parent.childNodes) {
    if (n.nodeType === Node.TEXT_NODE) { run.push(n); continue; }
    if (n.nodeType !== Node.ELEMENT_NODE || SKIP.has(n.tagName.toUpperCase())) continue;
    if (!n.matches(BLOCK_SELECTOR) && !n.querySelector(BLOCK_SELECTOR) && !isCodeBlock(n)) { run.push(n); continue; }
    flush();
    out += block(n, add, title);
  }
  flush();
  return out;
}

function isCodeBlock(n) {
  return n.tagName === 'CODE' && n.textContent.trim().includes('\n') && n.parentNode.textContent.trim() === n.textContent.trim();
}

function block(n, add, title) {
  const tag = n.tagName;
  if (tag === 'PRE' || isCodeBlock(n)) {
    const c = n.cloneNode(true);
    for (const br of c.querySelectorAll('br')) br.replaceWith('\n');
    const src = c.textContent.replace(/\s+$/, '').replace(/^\s*\n/, '');
    return src ? `<pre data-b="${add({ kind: 'code', src })}"></pre>` : '';
  }
  if (tag === 'IMG') return `<img src="${esc(n.getAttribute('src'))}" alt="${esc(n.getAttribute('alt') || '')}">`;
  if (tag === 'HR') return '<hr>';
  const nested = n.querySelector(BLOCK_SELECTOR);
  if (/^H[1-6]$/.test(tag) && !nested) {
    if (n.textContent.replace(/\s+/g, ' ').trim() === title) return '';
    return leaf(tag === 'H1' ? 'h2' : tag.toLowerCase(), 'heading', [...n.childNodes], add);
  }
  if (KEEP.has(tag)) {
    const t = tag.toLowerCase();
    let attrs = '';
    for (const k of ['colspan', 'rowspan']) {
      const v = parseInt(n.getAttribute(k), 10);
      if (v > 1) attrs += ` ${k}="${v}"`;
    }
    if (TEXT_HOLDERS.has(tag) && !nested && ![...n.children].some(isCodeBlock)) {
      return leaf(t, 'text', [...n.childNodes], add, attrs) || (tag === 'TD' || tag === 'TH' ? `<${t}${attrs}></${t}>` : '');
    }
    const inner = walk(n, add, title);
    return inner ? `<${t}${attrs}>${inner}</${t}>` : '';
  }
  return walk(n, add, title);
}

function leaf(tag, kind, nodes, add, attrs = '') {
  const links = [];
  const src = nodes.map((n) => inline(n, links)).join('').replace(/\s+/g, ' ').trim();
  if (!src.replace(/<[^>]*>/g, '').trim()) return '';
  const b = { kind, src };
  if (links.length) b.links = links;
  return `<${tag}${attrs} data-b="${add(b)}"></${tag}>`;
}

function inline(n, links) {
  if (n.nodeType === Node.TEXT_NODE) return esc(n.data);
  if (n.nodeType !== Node.ELEMENT_NODE || SKIP.has(n.tagName.toUpperCase())) return '';
  if (n.tagName === 'BR') return ' ';
  if (/^(CODE|KBD|SAMP|TT)$/.test(n.tagName)) return n.textContent.trim() ? `<code>${esc(n.textContent)}</code>` : '';
  const inner = [...n.childNodes].map((c) => inline(c, links)).join('');
  if (!inner.trim()) return inner;
  if (n.tagName === 'A' && n.hasAttribute('href')) return `<a n="${links.push(n.getAttribute('href'))}">${inner}</a>`;
  if (/^(STRONG|B)$/.test(n.tagName)) return `<strong>${inner}</strong>`;
  if (/^(EM|I)$/.test(n.tagName)) return `<em>${inner}</em>`;
  return inner;
}

// renderInline rebuilds a fragment from the allowed tags. The model's answer never
// gets into the page directly.
// markTerm turns a marked word into a button that opens the explanation.
function markTerm(key) {
  const t = el('span', { className: 'term', role: 'button', tabIndex: 0 });
  t.dataset.term = key;
  t.setAttribute('aria-expanded', 'false');
  return t;
}

function renderInline(html, links = []) {
  const src = new DOMParser().parseFromString(html, 'text/html').body;
  const out = document.createDocumentFragment();
  const copy = (from, to) => {
    for (const n of from.childNodes) {
      if (n.nodeType === Node.TEXT_NODE) { to.append(n.data); continue; }
      if (n.nodeType !== Node.ELEMENT_NODE) continue;
      let next = to;
      if (/^(CODE|STRONG|EM)$/.test(n.tagName)) next = document.createElement(n.tagName);
      const key = n.tagName === 'T' && (n.getAttribute('k') || n.textContent).trim();
      if (key && !(to.closest && to.closest('a, .term'))) next = markTerm(key);
      const href = n.tagName === 'A' && webURL(links[n.getAttribute('n') - 1] || 'about:blank');
      if (href) next = Object.assign(document.createElement('a'), { href, target: '_blank', rel: 'noreferrer' });
      copy(n, next);
      if (next !== to) to.append(next);
    }
  };
  copy(src, out);
  return out;
}

// renderMarkdown shows an answer to a question: paragraphs, lists, code and emphasis.
function renderMarkdown(text) {
  const out = document.createDocumentFragment();
  const spans = (s, to) => {
    for (const part of s.split(/(<t k="[^"]*">.*?<\/t>|`[^`\n]+`|\*\*[^*\n]+\*\*|(?<![\p{L}\p{N}*])\*(?![\s*])[^*\n]*[^*\s]\*(?![\p{L}\p{N}*]))/u)) {
      const t = part.match(/^<t k="([^"]*)">(.*?)<\/t>$/);
      if (t) {
        const b = markTerm(t[1] || t[2]);
        spans(t[2].replace(/<[^>]*>/g, ''), b);
        to.append(b);
        continue;
      }
      if (/^`.+`$/.test(part)) to.append(el('code', { textContent: part.slice(1, -1) }));
      else if (/^\*\*.+\*\*$/.test(part)) to.append(spans(part.slice(2, -2), el('strong')));
      else if (/^\*[^*]+\*$/.test(part)) to.append(spans(part.slice(1, -1), el('em')));
      else to.append(part);
    }
    return to;
  };
  let para = [], list = null, code = null;
  const flush = () => {
    if (para.length) out.append(spans(para.join(' '), el('p')));
    para = [];
  };
  for (const line of text.split('\n')) {
    if (/^\s*```/.test(line)) {
      if (code) code = null;
      else { flush(); list = null; code = el('pre'); out.append(code); }
      continue;
    }
    if (code) { code.append(line + '\n'); continue; }
    const item = line.match(/^\s*(?:[-*•]|(\d+)[.)])\s+(.*)/);
    if (item) {
      flush();
      const tag = item[1] ? 'OL' : 'UL';
      if (!list || list.tagName !== tag) { list = el(tag); if (item[1]) list.start = item[1]; out.append(list); }
      list.append(spans(item[2], el('li')));
      continue;
    }
    if (!line.trim()) { flush(); continue; }
    const head = line.match(/^#{1,6}\s+(.*)/);
    if (head) { flush(); list = null; out.append(el('p', {}, el('strong', { textContent: head[1].replace(/\*\*/g, '') }))); continue; }
    if (list && /^\s+/.test(line) && !para.length) { list.lastChild.append(' '); spans(line.trim(), list.lastChild); continue; }
    list = null;
    para.push(line.trim());
  }
  flush();
  return out;
}
