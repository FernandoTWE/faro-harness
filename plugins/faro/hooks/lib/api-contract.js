// lib/api-contract.js — el contrato de API (OpenAPI 3.x o Swagger 2.0) como FUENTE UNICA.
//
// Cuatro preguntas, cada una con su comprobacion independiente:
//   1. ¿El contrato esta bien definido? (lintContract)      — se puede implementar sin adivinar nada.
//   2. ¿El codigo expone lo que el contrato dice? (compareRoutes) — ni de mas ni de menos.
//   3. ¿Cuadra con la base de datos? (compareDatabase)       — mismos campos, tipos y obligatoriedad.
//   4. ¿Rompe a quien ya lo usa? (breakingChanges)           — frente a la version de la rama principal.
//
// Lo que NO demuestra: que las respuestas reales cumplan el esquema. Eso solo lo dice un test de contrato
// contra la API en marcha, y el informe lo dice siempre. Logica PURA: recibe datos y devuelve hallazgos.
'use strict';

const { normalizar, endpointsEnCodigo } = require('./contrato.js');
const { spanishName, splitWords } = require('./english-naming.js');
const { snake } = require('./db-schema.js');

const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const entries = (v) => (isObject(v) ? Object.entries(v) : []);

const isContract = (doc) => isObject(doc) && (typeof doc.openapi === 'string' || typeof doc.swagger === 'string') && isObject(doc.paths);

function resolve(doc, node, seen = new Set()) {
  if (!isObject(node) || typeof node.$ref !== 'string') return node;
  if (!node.$ref.startsWith('#/') || seen.has(node.$ref)) return null;   // otro fichero o referencia circular
  seen.add(node.$ref);
  const target = node.$ref.slice(2).split('/').reduce((v, k) => (v == null ? v : v[k.replace(/~1/g, '/').replace(/~0/g, '~')]), doc);
  return resolve(doc, target === undefined ? null : target, seen);
}

// Propiedades de un esquema, con allOf sumado. { name: { schema, required } }
function properties(doc, schema, depth = 0) {
  const s = resolve(doc, schema);
  if (!isObject(s) || depth > 6) return {};
  const out = {};
  for (const part of Array.isArray(s.allOf) ? s.allOf : []) Object.assign(out, properties(doc, part, depth + 1));
  for (const [name, value] of entries(s.properties)) out[name] = { schema: value, required: false };
  for (const name of Array.isArray(s.required) ? s.required : []) if (out[name]) out[name] = { ...out[name], required: true };
  return out;
}
const typeOf = (doc, schema) => {
  const s = resolve(doc, schema);
  if (!isObject(s)) return null;
  const types = (Array.isArray(s.type) ? s.type : [s.type]).filter((t) => t && t !== 'null');
  return types.length === 1 ? types[0] : isObject(s.properties) || Array.isArray(s.allOf) ? 'object' : null;
};
const nullable = (doc, schema) => { const s = resolve(doc, schema); return isObject(s) && (s.nullable === true || (Array.isArray(s.type) && s.type.includes('null')) || [...(s.anyOf || []), ...(s.oneOf || [])].some((x) => isObject(x) && x.type === 'null')); };
const bodySchema = (doc, holder) => {
  const h = resolve(doc, holder);
  if (!isObject(h)) return null;
  if (h.schema) return h.schema;                                         // Swagger 2.0
  const media = entries(h.content);
  const json = media.find(([k]) => /json/i.test(k)) || media[0];
  return (json && isObject(json[1]) && json[1].schema) || null;
};
const refName = (schema) => (isObject(schema) && typeof schema.$ref === 'string' ? schema.$ref.split('/').pop() : null);

/** Operaciones del contrato: [{ method, path, key, operationId, parameters, request, responses }]. */
function operations(doc) {
  const out = [];
  for (const [path, raw] of entries(doc.paths)) {
    const item = resolve(doc, raw);
    for (const method of METHODS) {
      const op = isObject(item) && item[method];
      if (!isObject(op)) continue;
      const own = [...(item.parameters || []), ...(op.parameters || [])].map((p) => resolve(doc, p)).filter(isObject);
      const byKey = new Map(own.map((p) => [`${p.in}:${p.name}`, p]));      // el de la operacion manda
      const body = op.requestBody || own.find((p) => p.in === 'body') || null;
      out.push({
        method: method.toUpperCase(), path, key: `${method.toUpperCase()} ${normalizar(path)}`, operationId: op.operationId || null,
        parameters: [...byKey.values()].filter((p) => p.in !== 'body'), request: bodySchema(doc, body),
        requestRequired: !!(body && (resolve(doc, body) || {}).required),
        responses: entries(op.responses).map(([status, r]) => ({ status: String(status), schema: bodySchema(doc, r), resolved: resolve(doc, r) })),
      });
    }
  }
  return out;
}
const schemas = (doc) => entries((isObject(doc.components) && doc.components.schemas) || doc.definitions);
const label = (op) => `${op.method} ${op.path}`;

const STYLES = { camelCase: /^[a-z][a-z0-9]*(?:[A-Z][A-Za-z0-9]*)+$/, snake_case: /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/ };
const styleOf = (name) => Object.keys(STYLES).find((k) => STYLES[k].test(name)) || null;    // una sola palabra vale en los dos

/** ¿Esta bien definido? [{ rule, at, detail }] */
function lintContract(doc, allow = new Set()) {
  const out = [];
  const push = (rule, at, detail) => out.push({ rule, at, detail });
  const english = (name, at) => { const f = spanishName(name, allow); if (f) push('english', at, `«${name}» en español${f.suggestion ? ` → ${f.suggestion}` : ''}`); };
  const ops = operations(doc);

  (function refs(node, at) {
    if (Array.isArray(node)) { node.forEach((v, i) => refs(v, `${at}/${i}`)); return; }
    if (!isObject(node)) return;
    if (typeof node.$ref === 'string' && node.$ref.startsWith('#/') && resolve(doc, node) == null) push('broken-ref', at, `${node.$ref} no existe`);
    for (const [k, v] of Object.entries(node)) if (k !== 'example' && k !== 'examples') refs(v, `${at}/${k}`);
  })(doc, '#');

  const ids = new Map();
  const errorShapes = new Map();
  for (const op of ops) {
    const at = label(op);
    if (!op.operationId) push('operation-id', at, 'sin operationId: es el nombre estable con el que se generan clientes y se citan tests');
    else if (ids.has(op.operationId)) push('operation-id', at, `operationId «${op.operationId}» repetido (también en ${ids.get(op.operationId)})`);
    else { ids.set(op.operationId, at); english(op.operationId, at); }
    for (const [, p] of op.path.matchAll(/\{([^}]+)\}/g)) if (!op.parameters.some((x) => x.in === 'path' && x.name === p)) push('path-param', at, `{${p}} no está declarado como parámetro`);
    for (const p of op.parameters) if (p.in !== 'header') english(p.name, `${at} (parámetro)`);
    const ok = op.responses.filter((r) => /^2/.test(r.status));
    if (!ok.length && !op.responses.some((r) => /^3/.test(r.status))) push('success-response', at, 'no define ninguna respuesta correcta (2xx)');
    for (const r of ok) if (r.resolved && !r.schema && !['204', '205'].includes(r.status) && op.method !== 'HEAD' && op.method !== 'OPTIONS') push('response-schema', at, `la respuesta ${r.status} no dice qué devuelve`);
    const errors = op.responses.filter((r) => /^[45]|^default$/i.test(r.status));
    if (!errors.length) push('error-response', at, 'no define ninguna respuesta de error (4xx, 5xx o default)');
    for (const r of errors) if (r.schema) { const k = refName(r.schema) || JSON.stringify(Object.keys(properties(doc, r.schema)).sort()); if (!errorShapes.has(k)) errorShapes.set(k, at); }
  }
  if (errorShapes.size > 1) push('single-error', '#', `${errorShapes.size} formatos de error distintos (${[...errorShapes.keys()].slice(0, 4).join(', ')}): usa uno solo`);

  for (const path of Object.keys(doc.paths)) {
    const seg = path.split('/').filter((s) => s && !/[{}]/.test(s));
    for (const s of seg) english(s, path);
    if (seg.some((s) => /[A-Z_]/.test(s))) push('path-style', path, 'las rutas van en minúsculas y con guiones');
  }
  const named = [];
  for (const [name, schema] of schemas(doc)) {
    english(name, name);
    const s = resolve(doc, schema);
    for (const v of (isObject(s) && Array.isArray(s.enum) ? s.enum : [])) if (typeof v === 'string') english(v, `${name} (valor)`);
    for (const [prop, { schema: ps }] of Object.entries(properties(doc, schema))) {
      if (!isObject(s.properties) || !(prop in s.properties)) continue;     // heredada: se revisa en su esquema
      english(prop, `${name}.${prop}`);
      if (styleOf(prop)) named.push({ at: `${name}.${prop}`, style: styleOf(prop) });
      const own = resolve(doc, ps);
      if (isObject(own)) {
        for (const v of (!refName(ps) && Array.isArray(own.enum) ? own.enum : [])) if (typeof v === 'string') english(v, `${name}.${prop} (valor)`);
        if (!Object.keys(own).some((k) => ['type', 'enum', 'const', 'allOf', 'anyOf', 'oneOf', 'properties', 'items'].includes(k))) push('untyped', `${name}.${prop}`, 'sin tipo: cualquier valor cumple el contrato');
      }
    }
  }
  const count = (st) => named.filter((x) => x.style === st).length;
  const major = count('camelCase') >= count('snake_case') ? 'camelCase' : 'snake_case';
  const odd = named.filter((x) => x.style !== major);
  if (odd.length) push('property-style', odd[0].at, `${odd.length} propiedad(es) fuera del estilo del contrato (${major}): ${odd.slice(0, 5).map((x) => x.at).join(', ')}`);
  return out;
}

// --- contrato ↔ codigo -------------------------------------------------------
// Prefijos con que se montan los routers: app.use('/api', r) · app.route('/v1', r) · basePath('/api') · prefix="/api".
const MOUNTS = [/\.\s*(?:use|route|mount|register|group)\s*\(\s*['"`](\/[^'"`]*)['"`]/g, /\bbasePath\s*\(\s*['"`](\/[^'"`]*)['"`]/g, /\bprefix\s*[:=]\s*['"](\/[^'"]*)['"]/g, /\burl_prefix\s*=\s*['"](\/[^'"]*)['"]/g];
const FLASK = /@\w+\.route\(\s*['"]([^'"]+)['"](?:[^)\n]*methods\s*=\s*[[(]([^\])]*)[\])])?/g;

function codeRoutes(files) {
  const routes = endpointsEnCodigo(files).filter((e) => e.ruta.startsWith('/') || e.ruta === '').map((e) => ({ method: e.metodo, path: e.ruta, where: e.donde }));
  const prefixes = new Set(['']);
  for (const f of files) {
    for (const re of MOUNTS) for (const m of f.texto.matchAll(re)) prefixes.add(m[1].replace(/\/+$/, ''));
    if (/\.py$/i.test(f.rel)) for (const m of f.texto.matchAll(FLASK)) {
      const path = m[1].replace(/<(?:\w+:)?(\w+)>/g, '{$1}');
      for (const method of m[2] ? m[2].match(/\w+/g) || [] : ['GET']) routes.push({ method: method.toUpperCase(), path, where: f.rel });
    }
  }
  return { routes, prefixes: [...prefixes] };
}
function basePaths(doc) {
  const out = new Set(['']);
  if (typeof doc.basePath === 'string') out.add(doc.basePath.replace(/\/+$/, ''));
  for (const s of Array.isArray(doc.servers) ? doc.servers : []) {
    const m = isObject(s) && /^(?:https?:\/\/[^/]+)?(\/[^?#]*)?$/.exec(String(s.url || ''));
    if (m && m[1]) out.add(m[1].replace(/\/+$/, ''));
  }
  return [...out];
}

/** Rutas que faltan en un lado o en otro. Prueba los prefijos de montaje que ve en el codigo (hasta dos). */
function compareRoutes(doc, files) {
  const ops = operations(doc);
  const { routes, prefixes } = codeRoutes(files);
  const bases = basePaths(doc);
  const wanted = new Map();
  for (const op of ops) for (const b of bases) wanted.set(`${op.method} ${normalizar(b + op.path)}`, op);
  const used = prefixes.length > 40 ? prefixes.slice(0, 40) : prefixes;
  const joined = new Set(used.flatMap((a) => used.map((b) => a + b)));
  const matched = new Set();
  const viaPrefix = new Set();
  const undocumented = [];
  for (const r of routes) {
    let hit = wanted.get(`${r.method} ${normalizar(r.path)}`);
    if (!hit) for (const p of joined) { hit = wanted.get(`${r.method} ${normalizar(p + (r.path === '/' ? '' : r.path))}`); if (hit) { viaPrefix.add(p); break; } }
    if (hit) matched.add(hit); else undocumented.push(r);
  }
  return { operations: ops.length, routes: routes.length, matched: matched.size, missing: ops.filter((o) => !matched.has(o)), undocumented, assumedPrefixes: [...viaPrefix] };
}

// --- contrato ↔ base de datos --------------------------------------------------
const FAMILY = [
  ['integer', /^(?:(?:big|small|tiny|medium)?int(?:eger)?\d*|(?:big|small)?serial|(?:big|small|positive\w*)?(?:integer|auto)field|autofield|foreignkey)$/],
  ['number', /^(?:decimal|numeric|real|float\d*|double(?: precision)?|doubleprecision|money|decimalfield|floatfield)$/],
  ['boolean', /^(?:bool(?:ean)?|bit|booleanfield)$/],
  ['string', /^(?:(?:n?var|n)?char(?:acter)?(?: varying)?|(?:tiny|medium|long|ci)?text|string|str|uuid|date|time|timestamp(?:tz)?|datetime\d*|bytea|enum|\w*(?:char|text|date|time|uuid|email|url|slug)field)$/],
];
const familyOf = (type) => (FAMILY.find(([, re]) => re.test(String(type || '').toLowerCase())) || [null])[0];
const singular = (w) => w.replace(/ies$/, 'y').replace(/(ss|x|ch|sh)es$/, '$1').replace(/([^s])s$/, '$1');
const tableKey = (name) => splitWords(name).map((w) => w.toLowerCase()).map((w, i, a) => (i === a.length - 1 ? singular(w) : w)).join('_');

/** Cada esquema del contrato con la tabla que se llama igual (User ↔ users). Solo compara lo que esta en los dos. */
function compareDatabase(doc, tables) {
  const byKey = new Map(tables.map((t) => [tableKey(t.name), t]));
  const findings = [];
  const pairs = [];
  for (const [name, schema] of schemas(doc)) {
    const table = byKey.get(tableKey(name));
    const props = Object.entries(properties(doc, schema));
    if (!table || !props.length) continue;
    const columns = new Map(table.columns.map((c) => [snake(c.name), c]));
    const onlyInApi = [];
    for (const [prop, { schema: ps, required }] of props) {
      const col = columns.get(snake(prop));
      if (!col) { onlyInApi.push(prop); continue; }
      const at = `${name}.${prop} ↔ ${table.name}.${col.name}`;
      const api = typeOf(doc, ps);
      const db = familyOf(col.type);
      // Un entero grande o un decimal como texto es la forma correcta de no perder precision en JSON.
      const precise = api === 'string' && (db === 'number' || /big/.test(col.type));
      if (api && db && api !== db && !(api === 'number' && db === 'integer') && !precise) findings.push({ rule: 'type', at, detail: `${api} en el contrato, ${col.type} en la base de datos`, rel: col.rel, line: col.line });
      if (required && col.nullable && !nullable(doc, ps)) findings.push({ rule: 'nullable', at, detail: 'el contrato lo garantiza siempre y la columna admite nulos', rel: col.rel, line: col.line });
    }
    pairs.push({ schema: name, table: table.name, onlyInApi });
  }
  return { pairs, findings, unpaired: schemas(doc).map(([n]) => n).filter((n) => !pairs.some((p) => p.schema === n)) };
}

// --- cambios incompatibles -------------------------------------------------------
/** Lo que rompe a un cliente que ya usa `base`. [{ rule, at, detail }] */
function breakingChanges(base, head) {
  const out = [];
  const push = (rule, at, detail) => out.push({ rule, at, detail });
  const next = new Map(operations(head).map((o) => [o.key, o]));
  // direction: en una respuesta duele quitar; en una peticion duele exigir.
  const compare = (a, b, at, direction, depth, seen) => {
    if (!a || !b || depth > 5) return;
    const pair = `${refName(a)}|${refName(b)}`;
    if (refName(a) && seen.has(pair)) return;
    const visited = refName(a) ? new Set([...seen, pair]) : seen;
    const [ta, tb] = [typeOf(base, a), typeOf(head, b)];
    if (ta && tb && ta !== tb && !(direction === 'request' && ta === 'integer' && tb === 'number') && !(direction === 'response' && ta === 'number' && tb === 'integer')) { push('type', at, `cambia de ${ta} a ${tb}`); return; }
    const [ra, rb] = [resolve(base, a), resolve(head, b)];
    if (!isObject(ra) || !isObject(rb)) return;
    if (Array.isArray(rb.enum)) {
      const lost = Array.isArray(ra.enum) ? ra.enum.filter((v) => !rb.enum.includes(v)) : null;
      if (direction === 'request' && (lost === null || lost.length)) push('enum', at, lost ? `deja de aceptar ${lost.join(', ')}` : 'pasa a aceptar solo unos valores');
      if (direction === 'response' && lost) { const extra = rb.enum.filter((v) => !ra.enum.includes(v)); if (extra.length) push('enum', at, `puede devolver valores nuevos: ${extra.join(', ')}`); }
    }
    if (direction === 'response' && !nullable(base, a) && nullable(head, b)) push('nullable', at, 'puede devolver null');
    if (direction === 'request' && nullable(base, a) && !nullable(head, b)) push('nullable', at, 'deja de aceptar null');
    if (ta === 'array') { compare(ra.items, rb.items, `${at}[]`, direction, depth + 1, visited); return; }
    const [pa, pb] = [properties(base, a), properties(head, b)];
    for (const [name, p] of Object.entries(pa)) {
      const q = pb[name];
      if (!q) { if (direction === 'response') push('removed-property', `${at}.${name}`, 'desaparece de la respuesta'); continue; }
      if (direction === 'response' && p.required && !q.required) push('optional', `${at}.${name}`, 'deja de estar garantizado');
      if (direction === 'request' && !p.required && q.required) push('required', `${at}.${name}`, 'pasa a ser obligatorio');
      compare(p.schema, q.schema, `${at}.${name}`, direction, depth + 1, visited);
    }
    if (direction === 'request') for (const [name, q] of Object.entries(pb)) if (!pa[name] && q.required) push('required', `${at}.${name}`, 'campo nuevo obligatorio');
  };
  for (const op of operations(base)) {
    const now = next.get(op.key);
    const at = label(op);
    if (!now) { push('removed-operation', at, 'desaparece'); continue; }
    const position = (o, p) => (p.in === 'path' ? [...o.path.matchAll(/\{([^}]+)\}/g)].findIndex((m) => m[1] === p.name) : p.name);
    const same = (o, p) => o.parameters.find((x) => x.in === p.in && position(o, x) === position(p.in === 'path' ? (o === op ? now : op) : o, p));
    for (const p of now.parameters) {
      const old = same(op, p);
      if (p.required && p.in !== 'path' && !(old && old.required)) push('required', `${at} (${p.in} ${p.name})`, old ? 'pasa a ser obligatorio' : 'parámetro nuevo obligatorio');
      if (old) compare(old.schema || old, p.schema || p, `${at} (${p.in} ${p.name})`, 'request', 0, new Set());
    }
    for (const p of op.parameters) if (p.in !== 'path' && !same(now, p)) push('removed-parameter', `${at} (${p.in} ${p.name})`, 'deja de aceptarse');
    if (!op.requestRequired && now.requestRequired) push('required', `${at} (cuerpo)`, 'pasa a ser obligatorio');
    compare(op.request, now.request, `${at} cuerpo`, 'request', 0, new Set());
    for (const r of op.responses.filter((x) => /^2/.test(x.status))) {
      const s = now.responses.find((x) => x.status === r.status);
      if (!s) push('removed-response', `${at} ${r.status}`, 'esa respuesta desaparece');
      else if (r.schema && !s.schema) push('removed-response', `${at} ${r.status}`, 'deja de decir qué devuelve');
      else compare(r.schema, s.schema, `${at} ${r.status}`, 'response', 0, new Set());
    }
  }
  return out;
}

module.exports = { isContract, resolve, operations, schemas, properties, lintContract, compareRoutes, compareDatabase, breakingChanges, codeRoutes };
