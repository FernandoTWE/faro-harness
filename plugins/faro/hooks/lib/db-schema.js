// lib/db-schema.js — lee el ESQUEMA de base de datos que declara el repo, sin conectarse a nada.
//
// Lo usan la nomenclatura (lib/english-naming.js) y el contrato de API (lib/api-contract.js): las dos
// necesitan saber que tablas y columnas hay. Fuentes: SQL (migraciones en orden, con sus ALTER, RENAME y
// DROP), Prisma, Drizzle, SQLAlchemy y Django. Es una lectura aproximada, no un compilador de SQL: lo que
// no entiende lo omite, y quien informa lo dice.
//
// Logica PURA: recibe textos. Tabla = { name, line, rel, source, columns: [{ name, type, nullable, references, line, rel }] }.
'use strict';

const IDENT = '(?:"[^"]+"|`[^`]+`|\\[[^\\]]+\\]|[\\p{L}_][\\p{L}\\p{N}_$]*)';
const QUALIFIED = `(?:${IDENT}\\s*\\.\\s*)*(${IDENT})`;
const unquote = (s) => String(s || '').replace(/^["`[]|["`\]]$/g, '');
const lineAt = (text, index) => text.slice(0, index).split('\n').length;
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

// Blanquea lo que case con `re` conservando los saltos: las lineas de los hallazgos siguen valiendo.
const blank = (text, re) => text.replace(re, (m) => m.replace(/[^\n]/g, ' '));
const stripSql = (text) => blank(blank(text, /\/\*[\s\S]*?\*\//g), /--[^\n]*/g);

// Indice del cierre que corresponde a text[open], saltando cadenas. -1 si no cierra.
function closing(text, open) {
  const pairs = { '(': ')', '{': '}', '[': ']' };
  const stack = [];
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === "'" || c === '"' || c === '`') {
      for (i++; i < text.length && text[i] !== c; i++) if (text[i] === '\\') i++;
      continue;
    }
    if (pairs[c]) stack.push(pairs[c]);
    else if (c === stack[stack.length - 1]) { stack.pop(); if (!stack.length) return i; }
  }
  return -1;
}

// Trozos separados por comas de primer nivel: [{ text, index }].
function splitTop(text) {
  const out = [];
  let from = 0;
  for (let i = 0; i <= text.length; i++) {
    if (i === text.length || text[i] === ',') { out.push({ text: text.slice(from, i), index: from }); from = i + 1; continue; }
    if ('({['.includes(text[i]) || '\'"`'.includes(text[i])) {
      const end = '({['.includes(text[i]) ? closing(text, i) : text.indexOf(text[i], i + 1);
      if (end > i) i = end;
    }
  }
  return out.filter((p) => p.text.trim());
}

// --- SQL --------------------------------------------------------------------
const NOT_A_COLUMN = /^(primary|foreign|unique|constraint|check|key|index|exclude|like|partition|fulltext|spatial|period)\b/i;
const COLUMN = new RegExp(`^\\s*(${IDENT})\\s+([\\p{L}_][\\p{L}\\p{N}_]*(?:\\s+(?:varying|precision))?)?`, 'u');
function sqlColumn(text, line, rel) {
  if (NOT_A_COLUMN.test(text.trim())) return null;
  const m = COLUMN.exec(text);
  if (!m) return null;
  const ref = new RegExp(`\\breferences\\s+${QUALIFIED}`, 'iu').exec(text);
  return {
    name: unquote(m[1]), type: (m[2] || '').toLowerCase(), nullable: !/\bnot\s+null\b|\bprimary\s+key\b/i.test(text),
    references: ref ? unquote(ref[1]) : null, line, rel,
  };
}
// Claves foraneas declaradas aparte: FOREIGN KEY (a) REFERENCES t.
function markForeignKeys(text, columns) {
  for (const m of text.matchAll(new RegExp(`\\bforeign\\s+key\\s*\\(([^)]*)\\)\\s*references\\s+${QUALIFIED}`, 'giu'))) {
    for (const name of m[1].split(',').map((c) => unquote(c.trim()))) {
      const col = columns.find((c) => same(c.name, name));
      if (col) col.references = unquote(m[2]);
    }
  }
}

// Aplica UN fichero SQL sobre `tables` (se muta): asi las migraciones dejan el esquema final, no su historia.
function applySql(rel, source, tables) {
  const text = stripSql(source);
  const statement = new RegExp(`\\bcreate\\s+(?:global\\s+|local\\s+)?(?:temp\\w*\\s+|unlogged\\s+)?table\\s+(?:if\\s+not\\s+exists\\s+)?${QUALIFIED}\\s*\\(|\\balter\\s+table\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?${QUALIFIED}([^;]*)|\\bdrop\\s+table\\s+(?:if\\s+exists\\s+)?${QUALIFIED}`, 'giu');
  for (const m of text.matchAll(statement)) {
    const line = lineAt(text, m.index);
    const find = (n) => tables.findIndex((t) => same(t.name, n));
    if (m[1]) {
      const open = m.index + m[0].length - 1;
      const end = closing(text, open);
      if (end < 0) continue;
      const body = text.slice(open + 1, end);
      const columns = splitTop(body).map((p) => {
        const lead = p.text.length - p.text.trimStart().length;
        return sqlColumn(p.text, lineAt(text, open + 1 + p.index + lead), rel);
      }).filter(Boolean);
      markForeignKeys(body, columns);
      const name = unquote(m[1]);
      if (find(name) < 0) tables.push({ name, line, rel, source: 'sql', columns });
    } else if (m[2]) {
      const table = tables[find(unquote(m[2]))];
      const base = m.index + m[0].length - m[3].length;
      const rename = new RegExp(`^\\s*rename\\s+to\\s+(${IDENT})`, 'iu').exec(m[3]);
      if (rename) { if (table) Object.assign(table, { name: unquote(rename[1]), line, rel }); continue; }
      const target = table || { name: unquote(m[2]), line, rel, source: 'sql', columns: [], partial: true };
      for (const p of splitTop(m[3])) {
        const at = lineAt(text, base + p.index + p.text.length - p.text.trimStart().length);
        const add = /^\s*add\s+(?:column\s+)?(?:if\s+not\s+exists\s+)?([\s\S]+)$/i.exec(p.text);
        const drop = new RegExp(`^\\s*drop\\s+(?:column\\s+)?(?:if\\s+exists\\s+)?(${IDENT})`, 'iu').exec(p.text);
        const ren = new RegExp(`^\\s*rename\\s+(?:column\\s+)?(${IDENT})\\s+to\\s+(${IDENT})`, 'iu').exec(p.text);
        if (ren) {
          const col = target.columns.find((c) => same(c.name, unquote(ren[1])));
          if (col) Object.assign(col, { name: unquote(ren[2]), line: at, rel });
        } else if (add) {
          const col = sqlColumn(add[1], at, rel);
          if (col) target.columns.push(col);
          markForeignKeys(add[1], target.columns);
        } else if (drop) target.columns = target.columns.filter((c) => !same(c.name, unquote(drop[1])));
      }
      if (!table && target.columns.length) tables.push(target);
    } else if (m[4]) {
      const i = find(unquote(m[4]));
      if (i >= 0) tables.splice(i, 1);
    }
  }
  return tables;
}

// --- Prisma -----------------------------------------------------------------
function prismaTables(rel, source) {
  const text = blank(source, /\/\/[^\n]*/g);
  const models = [...text.matchAll(/^[ \t]*model\s+(\w+)\s*\{([\s\S]*?)^[ \t]*\}/gm)];
  const names = new Set(models.map((m) => m[1]));
  return models.map((m) => {
    const line = lineAt(text, m.index + m[0].search(/\S/));
    const mapped = /@@map\(\s*(?:name:\s*)?"([^"]+)"/.exec(m[2]);
    const columns = [];
    m[0].split('\n').forEach((row, i) => {
      const f = i && /^\s*(\w+)\s+(\w+)(\[\])?(\?)?(.*)$/u.exec(row);
      if (!f || f[3] || names.has(f[2])) return;           // relacion: no es una columna
      const map = /@map\(\s*(?:name:\s*)?"([^"]+)"/.exec(f[5]);
      columns.push({ name: map ? map[1] : f[1], mapped: !!map, type: f[2].toLowerCase(), nullable: !!f[4], references: null, line: line + i, rel });
    });
    return { name: mapped ? mapped[1] : m[1], mapped: !!mapped, line, rel, source: 'prisma', columns };
  });
}

// --- Drizzle ----------------------------------------------------------------
function drizzleTables(rel, text) {
  const out = [];
  for (const m of text.matchAll(/\b(?:pg|mysql|sqlite)Table(?:Creator)?\s*\(\s*(['"`])([^'"`]+)\1\s*,\s*(?:\(\s*\w*\s*\)\s*=>\s*\(\s*)?\{/g)) {
    const open = m.index + m[0].length - 1;
    const end = closing(text, open);
    if (end < 0) continue;
    const columns = splitTop(text.slice(open + 1, end)).map((p) => {
      const c = /^\s*(?:\/\/[^\n]*\n\s*)*['"]?([\p{L}_$][\p{L}\p{N}_$]*)['"]?\s*:\s*(?:\w+\.)?(\w+)\s*\(\s*(?:(['"`])([^'"`]+)\3)?/u.exec(p.text);
      if (!c) return null;
      return { name: c[4] || c[1], mapped: !!c[4], type: c[2].toLowerCase(), nullable: !/\.\s*(notNull|primaryKey)\s*\(/.test(p.text),
        references: /\.references\(/.test(p.text) ? 'yes' : null, line: lineAt(text, open + 1 + p.index + p.text.search(/\S/)), rel };
    }).filter(Boolean);
    out.push({ name: m[2], mapped: true, line: lineAt(text, m.index), rel, source: 'drizzle', columns });
  }
  return out;
}

// --- Python: SQLAlchemy y Django --------------------------------------------
const snake = (s) => String(s).replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2').replace(/[-\s]+/g, '_').toLowerCase();
function pythonTables(rel, text) {
  const out = [];
  const blocks = [...text.matchAll(/^class\s+([\p{L}_]\w*)\s*\(([^)]*)\)\s*:/gmu)];
  blocks.forEach((m) => {
    const rest = text.slice(m.index + m[0].length);
    const stop = rest.search(/\n(?=[^\s#])/);
    const body = stop < 0 ? rest : rest.slice(0, stop);
    const named = /^\s+__tablename__\s*(?::[^=]+)?=\s*['"]([^'"]+)['"]/m.exec(body) || /^\s+db_table\s*=\s*['"]([^'"]+)['"]/m.exec(body);
    const django = /\bmodels\.Model\b/.test(m[2]);
    if (!named && !django) return;
    const line = lineAt(text, m.index);
    const columns = [];
    body.split('\n').forEach((row, i) => {
      const c = /^\s+([\p{L}_][\p{L}\p{N}_]*)\s*(?::\s*Mapped\[(.*)\]\s*)?=\s*(?:\w+\.)?(Column|mapped_column|\w+Field|ForeignKey)\s*\(\s*(?:['"]([^'"]+)['"])?(.*)$/u.exec(row);
      if (!c || /ManyToMany/.test(c[3])) return;
      const fk = /ForeignKey|OneToOne/.test(c[3] + c[5]);
      const own = /^(Column|mapped_column)$/.test(c[3]) ? c[4] : null;
      columns.push({ name: own || (django && fk ? `${c[1]}_id` : c[1]), type: (c[2] || (django ? c[3] : (/(\w+)/.exec(c[5]) || [])[1]) || '').toLowerCase(),
        nullable: c[2] ? /Optional|None/.test(c[2]) : django ? /null\s*=\s*True/.test(c[5]) : !/nullable\s*=\s*False|primary_key\s*=\s*True/.test(c[5]),
        references: fk ? 'yes' : null, line: line + i, rel });
    });
    out.push({ name: named ? named[1] : snake(m[1]), mapped: !!named, line, rel, source: django ? 'django' : 'sqlalchemy', columns });
  });
  return out;
}

/** Tablas que declaran los ficheros, con las migraciones SQL aplicadas en orden de ruta. files = [{ rel, text }]. */
function readTables(files) {
  const sql = [];
  const others = [];
  for (const { rel, text } of [...files].sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))) {
    if (/\.sql$/i.test(rel)) { if (!/(^|[./_-])down\.sql$/i.test(rel)) applySql(rel, text, sql); }
    else if (/\.prisma$/i.test(rel)) others.push(...prismaTables(rel, text));
    else if (/\.[cm]?[jt]s$/i.test(rel)) { if (/(?:pg|mysql|sqlite)Table/.test(text)) others.push(...drizzleTables(rel, text)); }
    else if (/\.py$/i.test(rel)) { if (/__tablename__|models\.Model/.test(text)) others.push(...pythonTables(rel, text)); }
  }
  // El ORM es la fuente cuando existe: las migraciones que genera repetirian las mismas tablas.
  const known = new Set(others.map((t) => t.name.toLowerCase()));
  return [...others, ...sql.filter((t) => !known.has(t.name.toLowerCase()))];
}

module.exports = { readTables, snake, closing, splitTop, lineAt, blank };
