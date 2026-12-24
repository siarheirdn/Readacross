'use strict';
// Языки, на которые можно переводить. Названия показывает интерфейс на своём языке.
const TARGETS = ['ar', 'bg', 'cs', 'da', 'de', 'el', 'en', 'es', 'et', 'fa', 'fi', 'fr', 'he', 'hi', 'hr', 'hu', 'hy', 'id', 'it', 'ja', 'ka', 'kk', 'ko',
  'lt', 'lv', 'nb', 'nl', 'pl', 'pt-BR', 'pt-PT', 'ro', 'ru', 'sk', 'sl', 'sr', 'sv', 'th', 'tr', 'uk', 'vi', 'zh-Hans', 'zh-Hant'];
const english = new Intl.DisplayNames(['en'], { type: 'language' });
const inEnglish = (code) => english.of(code);
module.exports = { TARGETS, inEnglish };
