/* A tiny router: route(method, '/api/x/:id', roles, handler). roles: 'public' | 'any' | ['owner', ...] */
'use strict';
const routes = [];
function route(method, pattern, roles, handler) {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:([a-zA-Z]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
  routes.push({ method, re, keys, roles, handler });
}
function match(method, path) {
  let pathMatched = false;
  for (const r of routes) {
    const m = r.re.exec(path); if (!m) continue;
    pathMatched = true; if (r.method !== method) continue;
    const params = {}; r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
    return { route: r, params };
  }
  return { route: null, pathMatched };
}
module.exports = { route, match };
