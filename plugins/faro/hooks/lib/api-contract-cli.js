// lib/api-contract-cli.js — localiza el contrato OpenAPI del repo y lo enfrenta al codigo, a la base de
// datos y a la version de la rama principal. Las reglas son puras y estan en lib/api-contract.js.
'use strict';

const path = require('path');
const contract = require('./api-contract.js');
const { readTables } = require('./db-schema.js');
const { parse } = require('./yaml-lite.js');
const { settings, relevant, read, git, lines } = require('./naming-cli.js');

const FILE = /(^|\/)(?:[\w.-]*[._-])?(?:openapi|swagger)(?:[._-][\w.-]*)?\.(?:json|ya?ml)$/i;
const TEST = /(^|\/)(?:tests?|__tests__|spec|e2e|fixtures?|examples?|mocks?|bench)\/|[._-](?:test|spec)\.\w+$|(^|\/)test_\w+\.py$/i;

/** Texto → { doc } o { error }. Un contrato que no se entiende es un error, nunca un «todo bien». */
function parseContract(rel, text) {
  try {
    const doc = /\.json$/i.test(rel) ? JSON.parse(text.replace(/^\uFEFF/, '')) : parse(text);
    return contract.isContract(doc) ? { doc } : { error: 'no es un documento OpenAPI (falta openapi/swagger o paths)' };
  } catch (e) { return { error: String(e.message).split('\n')[0] }; }
}

const tracked = (root) => lines(git(root, ['ls-files', '--cached', '--others', '--exclude-standard']));
const findContracts = (rels) => rels.filter((r) => FILE.test(r) && !/(^|\/)(?:node_modules|fixtures?|examples?|vendor)\//i.test(r));

// Codigo que le toca a un contrato: su app si vive dentro de una; si no, todo el repo.
function scopeOf(root, rel) {
  try {
    const app = require('./apps.js').apps(root).map((a) => a.ruta).filter(Boolean).find((r) => rel.startsWith(`${r}/`));
    return app ? `${app}/` : '';
  } catch { return ''; }
}

/** Todo lo que se sabe de cada contrato. base: commit con el que se buscan cambios incompatibles. */
function inspect(root, { base = null, only = null } = {}) {
  const cfg = settings(root);
  const all = tracked(root);
  const found = findContracts(all).filter((r) => !only || only.has(r));
  if (!found.length) return [];
  const files = read(root, relevant(all, cfg).filter((r) => !TEST.test(r)));
  return found.map((rel) => {
    const [own] = read(root, [rel]);
    const { doc, error } = own ? parseContract(rel, own.text) : { error: 'no se puede leer (o supera 400 KB)' };
    if (!doc) return { rel, error };
    const scope = scopeOf(root, rel);
    const mine = files.filter((f) => f.rel.startsWith(scope));
    const before = base ? git(root, ['show', `${base}:${rel}`]) : null;
    const old = before === null ? null : parseContract(rel, before);
    return {
      rel, scope,
      lint: contract.lintContract(doc, cfg.allow),
      routes: contract.compareRoutes(doc, mine.map((f) => ({ rel: f.rel, texto: f.text }))),
      database: contract.compareDatabase(doc, readTables(mine)),
      breaking: old && old.doc ? contract.breakingChanges(old.doc, doc) : null,
      baseError: old && old.error ? old.error : null,
    };
  });
}

const item = (f) => `${f.at}: ${f.detail}`;
const some = (list, n, show = item) => list.slice(0, n).map(show).join(' · ') + (list.length > n ? ` · y ${list.length - n} más` : '');

/** Avisos para `validate`: solo si la rama toca un contrato. Nunca bloquea. */
function warnings(root, base) {
  const changed = new Set([...lines(git(root, ['diff', '--name-only', base, '--'])), ...lines(git(root, ['ls-files', '--others', '--exclude-standard']))]);
  const only = new Set(findContracts([...changed]));
  if (!only.size) return [];
  const out = [];
  for (const c of inspect(root, { base, only })) {
    if (c.error) { out.push(`[contract] ${c.rel}: no se ha podido leer: ${c.error}`); continue; }
    if (c.breaking && c.breaking.length) out.push(`[contract] ${c.rel}: ${c.breaking.length} cambio(s) incompatibles para quien ya usa la API: ${some(c.breaking, 3)}. Versiona la ruta o añade en vez de cambiar`);
    if (c.database.findings.length) out.push(`[contract] ${c.rel}: no cuadra con la base de datos: ${some(c.database.findings, 3)}`);
    if (c.lint.length) out.push(`[contract] ${c.rel}: ${c.lint.length} punto(s) sin definir bien: ${some(c.lint, 3)}. Detalle: harness.js contract`);
  }
  return out;
}

/** Informe por contrato, separando lo comprobado, lo supuesto y lo que nadie ha comprobado. */
function report(root, opts = {}) {
  const out = [];
  for (const c of inspect(root, opts)) {
    out.push(`── Contrato ${c.rel} ──`);
    if (c.error) { out.push(`❌ No se ha podido leer: ${c.error}. No se ha comprobado NADA de este contrato.`, ''); continue; }
    const section = (title, list, show = item) => {
      out.push(`${list.length ? '⚠' : '✅'} ${title}: ${list.length || 'sin hallazgos'}`);
      list.slice(0, 40).forEach((f) => out.push(`  - ${show(f)}`));
      if (list.length > 40) out.push(`  … y ${list.length - 40} más`);
    };
    const r = c.routes;
    section('Definición', c.lint);
    if (r.routes) {
      section('En el contrato y sin ruta en el código', r.missing, (o) => `${o.method} ${o.path}`);
      section('En el código y fuera del contrato', r.undocumented, (o) => `${o.method} ${o.path} (${o.where})`);
    }
    if (c.database.pairs.length) section('Diferencias con la base de datos', c.database.findings);
    if (c.breaking) section('Cambios incompatibles con la rama principal', c.breaking);
    const assumed = [];
    if (r.assumedPrefixes.length) assumed.push(`las rutas cuelgan de ${r.assumedPrefixes.join(', ')}, el montaje visto en el código`);
    if (c.database.pairs.length) assumed.push(`se corresponden por nombre ${c.database.pairs.map((p) => `${p.schema} ↔ ${p.table}`).join(', ')}`);
    const extra = c.database.pairs.filter((p) => p.onlyInApi.length);
    if (extra.length) assumed.push(`son campos calculados, no columnas que faltan: ${extra.map((p) => `${p.schema}.{${p.onlyInApi.join(', ')}}`).join(' · ')}`);
    const open = ['que las respuestas reales cumplan el esquema (hace falta un test de contrato contra la API en marcha)'];
    if (!r.routes) open.push('las rutas: no se ha reconocido ninguna en el código');
    if (!c.database.pairs.length) open.push('la base de datos: ningún esquema se llama como una tabla');
    else if (c.database.unpaired.length) open.push(`${c.database.unpaired.length} esquema(s) sin tabla con su nombre`);
    if (!c.breaking) open.push(c.baseError ? `cambios incompatibles: el contrato anterior no se entiende (${c.baseError})` : 'cambios incompatibles: no hay versión anterior con la que comparar');
    if (assumed.length) out.push('Supuesto (confírmalo):', ...assumed.map((x) => `  - ${x}`));
    out.push('Sin comprobar:', ...open.map((x) => `  - ${x}`), '');
  }
  return out;
}

module.exports = { inspect, warnings, report, findContracts, parseContract };
