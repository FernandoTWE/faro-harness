// lib/naming-cli.js — la nomenclatura aplicada al repo: que hay, que es NUEVO de la rama y como se cuenta.
//
// Trinquete: lo nuevo se avisa en `validate`; lo heredado solo se cuenta. Renombrar de golpe un repo
// entero (o columnas con datos) no es una correccion de estilo, es una migracion, y se decide aparte.
// Las reglas estan en lib/english-naming.js (puras); aqui se leen git, disco y faro/config.json.
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { CODE, checkCode, checkTables, spanishName, fold } = require('./english-naming.js');
const { readTables } = require('./db-schema.js');
const { excluidoPorRuta, depurar } = require('./generados.js');
const configRepo = require('./config-repo.js');

const MAX_BYTES = 400 * 1024;                               // por encima es un volcado o algo empaquetado
const SCHEMA = /\.(sql|prisma)$/i;
const VENDORED = /(^|\/)(vendor|third_party|public\/lib)\/|\.min\.[cm]?js$/i;

function git(root, args) {
  const r = spawnSync('git', ['-C', root, '-c', 'core.quotepath=false', ...args], { encoding: 'utf8', timeout: 30000, windowsHide: true, maxBuffer: 128 * 1024 * 1024 });
  return r.status === 0 ? r.stdout : null;
}
const lines = (s) => String(s || '').split(/\r?\n/).filter(Boolean);

/** naming en faro/config.json: { allow: [palabras o nombres], exclude: [rutas] }. */
function settings(root) {
  const n = configRepo.leer(root).naming || {};
  const list = (v) => (Array.isArray(v) ? v.map(String) : []);
  return { allow: new Set(list(n.allow).map((w) => fold(w).toLowerCase())), exclude: list(n.exclude).map((p) => p.replace(/\/?\*{0,2}$/, '')).filter(Boolean) };
}

const relevant = (rels, { exclude }) => rels.filter((r) => (CODE.test(r) || SCHEMA.test(r)) && !excluidoPorRuta(r) && !VENDORED.test(r)
  && !exclude.some((p) => r === p || r.startsWith(`${p}/`)));

function read(root, rels) {
  const out = [];
  for (const rel of rels) {
    try {
      const abs = path.join(root, rel);
      if (fs.statSync(abs).size <= MAX_BYTES) out.push({ rel, text: fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n') });
    } catch { /* borrado o ilegible */ }
  }
  return out;
}

/** Lineas anadidas por la rama (commits y cambios sin confirmar): { added: Map rel -> Set|'all', removed, newFiles }. */
function changes(root, base) {
  const diff = git(root, ['diff', '--unified=0', '--no-color', '--no-ext-diff', '-M', base, '--']);
  if (diff === null) return null;
  const added = new Map();
  const newFiles = new Set();
  const removed = [];
  let rel = null;
  let fresh = false;
  for (const l of diff.split(/\r?\n/)) {
    if (l.startsWith('diff --git ')) { rel = null; fresh = false; } else if (l.startsWith('new file mode')) fresh = true;
    else if (l.startsWith('+++ ')) {
      rel = l === '+++ /dev/null' ? null : l.slice(6).replace(/\t$/, '');
      if (rel) { added.set(rel, new Set()); if (fresh) newFiles.add(rel); }
    } else if (l.startsWith('@@') && rel) {
      const m = /\+(\d+)(?:,(\d+))?/.exec(l);
      const n = m[2] === undefined ? 1 : +m[2];
      for (let i = 0; i < n; i++) added.get(rel).add(+m[1] + i);
    } else if (l.startsWith('-') && !l.startsWith('--- ')) removed.push(l.slice(1));
  }
  for (const r of lines(git(root, ['ls-files', '--others', '--exclude-standard']))) { added.set(r, 'all'); newFiles.add(r); }
  return { added, removed: new Set(removed.join('\n').match(/[\p{L}_$][\p{L}\p{N}_$]*/gu) || []), newFiles };
}

/**
 * Hallazgos del repo. base = commit con el que se compara (null: no hay con que comparar, nada es «nuevo»).
 * onlyNew: solo mira los ficheros que toca la rama (rapido: es lo que usa validate).
 */
function inspect(root, { base = null, onlyNew = false } = {}) {
  const cfg = settings(root);
  const delta = base ? changes(root, base) : null;
  if (onlyNew && !delta) return { findings: [], tables: [], compared: false, files: 0 };
  if (onlyNew && !relevant([...delta.added.keys()], cfg).length) return { findings: [], tables: [], compared: true, files: 0 };
  const tracked = relevant(lines(git(root, ['ls-files', '--cached', '--others', '--exclude-standard'])), cfg);
  const touched = delta ? new Set(delta.added.keys()) : new Set();
  const touchesSchema = [...touched].some((r) => SCHEMA.test(r) || CODE.test(r));
  const code = tracked.filter((r) => CODE.test(r) && (!onlyNew || touched.has(r)));
  // El esquema se lee entero aunque la rama toque una migracion: un ALTER suelto no dice como quedan las tablas.
  const files = read(root, depurar(root, [...new Set([...code, ...(!onlyNew || touchesSchema ? tracked.filter((r) => SCHEMA.test(r)) : [])])], fs, path));
  const tables = readTables(files);
  const findings = checkTables(tables, cfg.allow);
  const inSchema = new Set(findings.map((f) => `${f.rel}:${f.line}`));
  for (const f of files) {
    if (!CODE.test(f.rel)) continue;
    findings.push(...checkCode(f.rel, f.text, cfg.allow).filter((x) => !inSchema.has(`${x.rel}:${x.line}`)));
    const file = spanishName(path.basename(f.rel).split('.')[0], cfg.allow);
    if (file) findings.push({ rule: 'english', kind: 'file', rel: f.rel, line: 1, ...file });
  }
  for (const f of findings) {
    const set = delta && delta.added.get(f.rel);
    // Un nombre que tambien aparece en las lineas quitadas ya existia: se ha movido o reformateado.
    f.isNew = !!set && (f.kind === 'file' ? delta.newFiles.has(f.rel) : (set === 'all' || set.has(f.line)) && !delta.removed.has(f.name.split('.').pop()));
  }
  return { findings: onlyNew ? findings.filter((f) => f.isNew) : findings, tables, compared: !!delta, files: files.length };
}

const describe = (f) => `${f.rel}:${f.line} ${f.name}${f.suggestion ? ` → ${f.suggestion}` : ''}${f.detail && f.rule !== 'english' ? ` (${f.detail})` : ''}`;
const isDb = (f) => f.kind === 'table' || f.kind === 'column';
const sample = (list, n) => list.slice(0, n).map(describe).join(' · ') + (list.length > n ? ` · y ${list.length - n} más` : '');

/** Avisos para `validate`: solo lo nuevo de la rama, base de datos aparte (es lo que cuesta deshacer). */
function warnings(root, base) {
  const { findings } = inspect(root, { base, onlyNew: true });
  const db = findings.filter(isDb);
  const code = findings.filter((f) => !isDb(f));
  const out = [];
  if (db.length) out.push(`[naming] base de datos, corrígelo antes de crear la migración: ${sample(db, 3)}. Detalle: harness.js naming`);
  if (code.length) out.push(`[naming] nombres en español en código nuevo: ${sample(code, 3)}. Detalle: harness.js naming`);
  return out;
}

/** Informe del comando `naming`. */
function report(root, { base = null, all = false } = {}) {
  const { findings, tables, compared, files } = inspect(root, { base });
  const fresh = findings.filter((f) => f.isNew);
  const old = findings.filter((f) => !f.isNew);
  const out = [`Nombres en inglés · ${files} fichero(s) y ${tables.length} tabla(s) revisados · nuevos: ${fresh.length} · heredados: ${old.length}`];
  const section = (title, list, max) => {
    if (!list.length) return;
    out.push('', title, ...list.slice(0, max).map((f) => `  - ${describe(f)}`));
    if (list.length > max) out.push(`  … y ${list.length - max} más`);
  };
  section('Base de datos (nuevo en esta rama): corrígelo antes de aplicar la migración', fresh.filter(isDb), 50);
  section('Código (nuevo en esta rama)', fresh.filter((f) => !isDb(f)), 50);
  if (all) {
    section('Base de datos (heredado): renombrar exige una migración propia, no se hace de paso', old.filter(isDb), 200);
    section('Código (heredado)', old.filter((f) => !isDb(f)), 200);
  } else if (old.length) out.push('', 'Lo heredado no bloquea ni se avisa. Para verlo: harness.js naming --all');
  if (!findings.length) out.push('✅ Sin nombres en español ni faltas a los estándares del esquema en lo revisado.');
  out.push('', `Sin comprobar: ${compared ? '' : 'qué es nuevo (no hay rama con la que comparar); '}palabras fuera del diccionario, SQL generado en tiempo de ejecución y la base de datos real.`,
    'Términos sin traducción razonable: añádelos a naming.allow en faro/config.json; rutas ajenas, a naming.exclude.');
  return out;
}

module.exports = { settings, inspect, warnings, report, relevant, read, git, lines };
