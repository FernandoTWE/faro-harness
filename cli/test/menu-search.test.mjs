// Menús largos: se filtran escribiendo, y lo que no cabe en la lista se busca en el servidor.
import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesSearch, promptOption, SEARCH_THRESHOLD } from '../bin/lib/core.mjs';
import { elegirDeLista } from '../bin/flows/abrir.mjs';
import { FORJA_GITHUB } from '../bin/lib/forjas/github.mjs';
import { FORJA_GITLAB, apiAll } from '../bin/lib/forjas/gitlab.mjs';

const json = (status, body) => new Response(JSON.stringify(body), { status });
const many = (n) => Array.from({ length: n }, (_, i) => ({ ruta: `acme/web/app-${i}`, nombre: `app-${i}`, topics: i === n - 1 ? ['faro', 'antes-gestión-red'] : [], pushed_at: null }));
const options = (n) => Array.from({ length: n }, (_, i) => ({ value: `v${i}`, label: `v${i}` }));

test('matchesSearch: palabras en cualquier orden, sin tildes ni mayúsculas, sobre ruta, explicación y nombres antiguos', () => {
  const o = { value: 'acme/casia/orbital', label: 'acme/casia/orbital', hint: 'Aplicación', keywords: 'analisis-red' };
  for (const s of ['', 'orbital casia', 'ÓRBITAL', 'aplicacion', 'red']) assert.ok(matchesSearch(s, o), s);
  assert.ok(!matchesSearch('orbital otra', o));
  assert.ok(matchesSearch('nada', { value: '__server', label: 'Buscar' }), 'las acciones se ven siempre');
});

test('promptOption: lista normal si es corta y filtrable si es larga', () => {
  const used = [];
  const prompts = { select: () => used.push('select'), autocomplete: (o) => { used.push('autocomplete'); assert.equal(o.filter, matchesSearch); } };
  promptOption('t', options(SEARCH_THRESHOLD), prompts);
  promptOption('t', options(SEARCH_THRESHOLD + 1), prompts);
  assert.deepEqual(used, ['select', 'autocomplete']);
});

test('elegirDeLista: con muchos repos ofrece todos en un solo menú, los FARO primero', async () => {
  let seen;
  const sel = await elegirDeLista(many(150), 'Elige', { elige: async (_t, ops) => { seen = ops; return 'acme/web/app-42'; } });
  assert.equal(sel, 'acme/web/app-42');
  assert.equal(Object.keys(seen).length, 150);
  assert.equal(Object.keys(seen)[0], 'acme/web/app-149');
  assert.match(seen['acme/web/app-149'].busca, /gestión-red/);
});

test('elegirDeLista: si la lista está cortada busca en el servidor, y deja volver', async () => {
  const repos = Object.assign(many(20), { truncated: true });
  const script = ['__server', '__server', '__back', '__server', 'acme/viejo'];
  const texts = ['nada', 'viejo', 'viejo'];
  const r = await elegirDeLista(repos, 'Elige', {
    elige: async () => script.shift(), pregunta: async () => texts.shift(),
    searchRepos: async (t) => (t === 'viejo' ? [{ ruta: 'acme/viejo', nombre: 'viejo', topics: [] }] : []),
  });
  assert.equal(r, 'acme/viejo');
  assert.equal(script.length, 0);
});

test('apiAll: recorre las páginas, corta en el tope y distingue «no se pudo leer» de «vacío»', async () => {
  const full = Array.from({ length: 100 }, (_, i) => ({ id: i }));
  const all = await apiAll('h', 't', 'x?a=1', { fetchImpl: async (u) => json(200, /&page=1$/.test(u) ? full : [{ id: 1 }]) });
  assert.equal(all.length, 101); assert.equal(all.truncated, undefined);
  const capped = await apiAll('h', 't', 'x', { fetchImpl: async () => json(200, full), maxPages: 2 });
  assert.equal(capped.length, 200); assert.equal(capped.truncated, true);
  assert.equal(await apiAll('h', 't', 'x', { fetchImpl: async () => json(500, {}) }), null);
  assert.deepEqual(await apiAll('h', 't', 'x', { fetchImpl: async () => json(200, []) }), []);
  const partial = await apiAll('h', 't', 'x', { fetchImpl: async (u) => (/&page=1$/.test(u) ? json(200, full) : json(500, {})) });
  assert.equal(partial.length, 100); assert.equal(partial.truncated, true);
});

test('accesibles en GitHub: avisa de que la lista está cortada al llegar al tope', async () => {
  const full = Array.from({ length: 100 }, (_, i) => ({ full_name: `a/r${i}`, name: `r${i}` }));
  const r = await FORJA_GITHUB.alta.accesibles({ host: 'github.com', token: 't' }, { fetchImpl: async () => json(200, full) });
  assert.equal(r.length, 1000); assert.equal(r.truncated, true);
});

test('searchRepos: GitHub se acota a la cuenta y sus organizaciones; GitLab, a lo que la cuenta es miembro', async () => {
  const asked = [];
  const gh = async (u) => { asked.push(decodeURIComponent(String(u))); return /user\/orgs/.test(u) ? json(200, [{ login: 'Acme' }]) : json(200, { items: [{ full_name: 'acme/viejo', name: 'viejo' }, { full_name: 'acme/t', name: 't', is_template: true }] }); };
  assert.deepEqual((await FORJA_GITHUB.alta.searchRepos({ host: 'github.com', token: 't' }, 'viejo user:otro', { fetchImpl: gh })).map((x) => x.ruta), ['acme/viejo']);
  assert.match(asked[1], /q=viejo in:name fork:true user:@me org:acme&/);
  const gl = async (u) => { asked.push(String(u)); return json(200, [{ path: 'viejo', path_with_namespace: 'g/s/viejo' }]); };
  assert.equal((await FORJA_GITLAB.alta.searchRepos({ host: 'gitlab.com', token: 't' }, 'a b', { fetchImpl: gl }))[0].ruta, 'g/s/viejo');
  assert.match(asked[2], /membership=true&search_namespaces=true.*search=a%20b/);
});
