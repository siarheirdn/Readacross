'use strict';
// Turns what was typed into the address bar into a page address or a search query.
function toURL(text) {
  text = text.trim();
  if (!text) return '';
  if (/^https?:\/\//i.test(text)) return URL.parse(text)?.href || '';
  if (/^[^\s/]+(\.[^\s/.]+)+(:\d+)?(\/\S*)?$/.test(text) || /^localhost(:\d+)?(\/\S*)?$/.test(text)) {
    return URL.parse((text.startsWith('localhost') ? 'http://' : 'https://') + text)?.href || '';
  }
  return 'https://duckduckgo.com/?q=' + encodeURIComponent(text);
}
module.exports = { toURL };
