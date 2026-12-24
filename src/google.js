'use strict';
// Пояснения через ИИ-режим поиска Google. Программа только открывает обычную
// страницу поиска с готовым вопросом: ответ читает человек, сама она его не забирает.
const { inEnglish } = require('./languages');

const QUESTIONS = {
  en: (term, about) => `Explain in simple words what “${term}” means in the context of “${about}”: why it is needed and how it works, with a short example.`,
  es: (term, about) => `Explica con palabras sencillas qué significa «${term}» en el contexto de «${about}»: para qué sirve y cómo funciona, con un ejemplo breve. Responde en español.`,
  fr: (term, about) => `Explique avec des mots simples ce que signifie « ${term} » dans le contexte de « ${about} » : à quoi cela sert et comment cela fonctionne, avec un court exemple. Réponds en français.`,
  ru: (term, about) => `Объясни простыми словами, что значит «${term}» в теме «${about}»: зачем это нужно и как работает, с коротким примером. Ответь на русском.`,
};
const CODES = { 'zh-Hans': 'zh-CN', 'zh-Hant': 'zh-TW', he: 'iw', nb: 'no' };

function googleURL(term, about, lang) {
  about = about.slice(0, 150);
  const q = QUESTIONS[lang]?.(term, about) || `${QUESTIONS.en(term, about)} Answer in ${inEnglish(lang)}.`;
  return 'https://www.google.com/search?' + new URLSearchParams({ udm: '50', hl: CODES[lang] || lang, q });
}

const isGoogle = (url) => { const u = URL.parse(url); return !!u && u.protocol === 'https:' && /(^|\.)google\.(com|[a-z]{2}|com?\.[a-z]{2})$/.test(u.hostname); };

module.exports = { googleURL, isGoogle };
