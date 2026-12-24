'use strict';
const leave = () => api('POST', '/api/overlay/close').catch(() => {});
api('GET', '/api/pick').then((d) => (d.item ? pickGroups(d, leave) : leave())).catch(leave);
