'use strict';
(async () => {
  try {
    const page = await api('GET', '/api/inbox/' + encodeURIComponent(new URLSearchParams(location.search).get('inbox')));
    const { id } = await api('POST', '/api/articles', extractArticle(page));
    location.replace(`read.html?id=${id}&start=1`);
  } catch (e) {
    $('wait').hidden = true;
    showError(e.message);
  }
})();
