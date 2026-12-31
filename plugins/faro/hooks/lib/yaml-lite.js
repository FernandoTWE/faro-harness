// lib/yaml-lite.js — lector del YAML que usan los contratos OpenAPI. El plugin no lleva dependencias.
//
// Cubre: mapas y listas por sangria, listas de mapas, valores con y sin comillas, bloques | y >, {…} y […]
// (tambien en varias lineas), comentarios. NO cubre: anclas y alias (& *), etiquetas (!!), claves complejas (?) ni varios
// documentos. Ante algo que no entiende LANZA: un contrato leido a medias daria por bueno lo que no lo es.
'use strict';

const fail = (line, why) => { throw new Error(`YAML, línea ${line}: ${why}`); };

function scalar(raw, line) {
  const s = raw.trim();
  if (s === '' || s === '~' || s === 'null') return null;
  if (s[0] === '"') { try { return JSON.parse(s); } catch { return fail(line, 'cadena con comillas mal cerrada'); } }
  if (s[0] === "'") { if (s.length < 2 || !s.endsWith("'")) fail(line, 'cadena con comillas mal cerrada'); return s.slice(1, -1).replace(/''/g, "'"); }
  if (/^[&*!]/.test(s)) fail(line, 'usa anclas, alias o etiquetas, que este lector no admite');
  if (s === 'true' || s === 'false') return s === 'true';
  if (/^[-+]?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][-+]?\d+)?$/.test(s)) return Number(s);
  return s;
}

// Quita el comentario final respetando las comillas.
function uncomment(s) {
  let quote = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) { if (c === '\\' && quote === '"') i++; else if (c === quote) quote = null; }
    else if ((c === '"' || c === "'") && (i === 0 || /[\s[{,:]/.test(s[i - 1]))) quote = c;
    else if (c === '#' && (i === 0 || /\s/.test(s[i - 1]))) return s.slice(0, i).trimEnd();
  }
  return s.trimEnd();
}

// Forma compacta: {a: 1, b: [x, y]}.
function flow(text, line) {
  let i = 0;
  const ws = () => { while (/\s/.test(text[i] || '')) i++; };
  const token = (stops) => {
    ws();
    if (text[i] === '"' || text[i] === "'") {
      const q = text[i]; const from = i++;
      while (i < text.length && text[i] !== q) i += text[i] === '\\' && q === '"' ? 2 : 1;
      i++;
      return text.slice(from, i);
    }
    const from = i;
    while (i < text.length && !stops.includes(text[i]) && !(text[i] === ':' && /[\s,}\]]/.test(text[i + 1] || ' ') && stops.includes(':'))) i++;
    return text.slice(from, i);
  };
  const value = () => {
    ws();
    if (text[i] === '{') {
      const out = {}; i++;
      for (ws(); text[i] !== '}'; ws()) {
        if (i >= text.length) fail(line, 'falta cerrar }');
        const key = String(scalar(token(',}:'), line)); ws();
        if (text[i] === ':') { i++; out[key] = value(); } else out[key] = null;
        ws(); if (text[i] === ',') i++; else if (text[i] !== '}') fail(line, 'se esperaba , o }');
      }
      i++; return out;
    }
    if (text[i] === '[') {
      const out = []; i++;
      for (ws(); text[i] !== ']'; ws()) {
        if (i >= text.length) fail(line, 'falta cerrar ]');
        out.push(value()); ws();
        if (text[i] === ',') i++; else if (text[i] !== ']') fail(line, 'se esperaba , o ]');
      }
      i++; return out;
    }
    return scalar(token(',]}'), line);
  };
  const out = value(); ws();
  if (i < text.length) fail(line, 'sobra texto tras la forma compacta');
  return out;
}
const openFlow = (s) => {
  let depth = 0, quote = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) { if (c === '\\' && quote === '"') i++; else if (c === quote) quote = null; } else if (c === '"' || c === "'") quote = c;
    else if ('{['.includes(c)) depth++; else if ('}]'.includes(c)) depth--;
  }
  return depth > 0;
};

const KEY = /^((?:"(?:\\.|[^"\\])*"|'(?:''|[^'])*'|[^\s#"'{[][^#]*?))\s*:(?=\s|$)(.*)$/;

function parse(source) {
  const raw = String(source).replace(/^\uFEFF/, '').split(/\r?\n/);
  let n = 0;
  const indentOf = (s) => s.length - s.trimStart().length;
  const skip = () => { while (n < raw.length && (/^\s*(#.*)?$/.test(raw[n]) || (n === 0 && /^%/.test(raw[n])))) n++; };

  function block(style, parent) {                             // | o >, con - o +
    const out = [];
    let indent = 0;
    for (; n < raw.length; n++) {
      if (!raw[n].trim()) { out.push(''); continue; }
      const own = indentOf(raw[n]);
      if (own <= parent) break;
      if (!indent) indent = own;
      out.push(raw[n].slice(Math.min(indent, own)));
    }
    while (out.length && !out[out.length - 1]) out.pop();
    const text = style[0] === '|' ? out.join('\n') : out.join('\n').replace(/([^\n])\n(?=[^\n])/g, '$1 ');
    return style.includes('-') ? text : `${text}\n`;
  }
  // Valor que sigue a «clave:» o a «- ». parent = sangria de quien lo contiene.
  function inline(rest, parent, line, listOk) {
    const text = uncomment(rest.trim());
    if (/^[|>][-+\d]*$/.test(text)) return block(text, parent);
    if (text[0] === '{' || text[0] === '[') {
      let whole = text;
      while (openFlow(whole)) { if (n >= raw.length) fail(line, 'forma compacta sin cerrar'); whole += ` ${uncomment(raw[n++].trim())}`; }
      return flow(whole, line);
    }
    if (text) {
      let whole = text;                                       // texto que sigue en las lineas de abajo
      if (!/^["'].*["']$/.test(text)) while (n < raw.length && raw[n].trim() && indentOf(raw[n]) > parent && !/^\s*#/.test(raw[n])) {
        if (!/^["']/.test(text) && KEY.test(raw[n].trim())) fail(n + 1, 'sangría inesperada');
        whole += ` ${uncomment(raw[n++].trim())}`;
      }
      return scalar(whole, line);
    }
    skip();
    if (n >= raw.length) return null;
    const own = indentOf(raw[n]);
    if (own > parent || (listOk && own === parent && /^\s*-(\s|$)/.test(raw[n]))) return node(own);
    return null;
  }
  function node(indent) {
    skip();
    if (/^\s*-(\s|$)/.test(raw[n])) {
      const out = [];
      for (skip(); n < raw.length && indentOf(raw[n]) === indent && /^\s*-(\s|$)/.test(raw[n]); skip()) {
        const line = n + 1;
        const rest = raw[n].slice(indent + 1);
        const item = uncomment(rest.trim());
        if (item && !'{["\''.includes(item[0]) && KEY.test(item) || /^(["']).*\1\s*:(\s|$)/.test(item) || /^-\s/.test(item)) {
          raw[n] = `${' '.repeat(indent + 1)}${rest}`;        // «- a: 1» es un mapa sangrado dentro de la lista
          out.push(node(indentOf(raw[n])));
        } else { n++; out.push(inline(rest, indent, line, false)); }
      }
      if (n < raw.length && indentOf(raw[n]) > indent) fail(n + 1, 'sangría inesperada');
      return out;
    }
    const out = {};
    for (skip(); n < raw.length && indentOf(raw[n]) === indent; skip()) {
      const line = n + 1;
      if (/^\s*\t/.test(raw[n])) fail(line, 'sangría con tabuladores');
      if (/^(---|\.\.\.)/.test(raw[n])) fail(line, 'varios documentos en un fichero');
      const m = KEY.exec(uncomment(raw[n].trim()));
      if (!m) { if (/^\s*-(\s|$)/.test(raw[n])) break; fail(line, 'se esperaba «clave: valor»'); }
      const key = /^["']/.test(m[1]) ? scalar(m[1], line) : m[1].trim();
      if (/^[&*!?<]/.test(key)) fail(line, 'usa anclas, alias o claves complejas, que este lector no admite');
      if (Object.prototype.hasOwnProperty.call(out, key)) fail(line, `clave repetida: ${key}`);
      n++;
      Object.defineProperty(out, key, { value: inline(m[2], indent, line, true), enumerable: true, writable: true, configurable: true });
    }
    if (n < raw.length && indentOf(raw[n]) > indent) fail(n + 1, 'sangría inesperada');
    return out;
  }
  skip();
  if (n < raw.length && /^---\s*$/.test(raw[n])) n++;
  skip();
  if (n >= raw.length) return null;
  const out = node(indentOf(raw[n]));
  skip();
  if (n < raw.length && !/^\.\.\.\s*$/.test(raw[n])) fail(n + 1, 'no se entiende la estructura');
  return out;
}

module.exports = { parse };
