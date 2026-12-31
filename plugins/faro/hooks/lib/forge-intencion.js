// lib/forge-intencion.js — Comandos por INTENCION para skills y agentes: leer, comentar y editar una
// tarea o pedir revision sin escribir rutas de una API concreta. Cada uno llama al adaptador de la forja.
'use strict';
const fs = require('fs');

const num = (v) => { const s = String(v || '').replace(/^#/, ''); return /^\d+$/.test(s) ? s : null; };
const SIN_TOKEN = 'SIN_TOKEN: conectate con  node .claude/hooks/harness.js auth.';
function valor(argv, flag) { const i = argv.indexOf(flag); return i >= 0 ? (argv[i + 1] === undefined ? '' : argv[i + 1]) : null; }

const values = (argv, flag) => argv.reduce((out, a, i) => (a === flag && argv[i + 1] !== undefined ? [...out, ...argv[i + 1].split(',').map((s) => s.trim()).filter(Boolean)] : out), []);
const login = (v) => (v ? v.replace(/^@/, '') : null);
const usage = (text) => { console.log(`Uso: harness.js ${text}`); process.exit(1); };
// Resultado de una escritura: sin token sale con 2; si la forja la rechaza, con 1 y su motivo.
function report(r, done, failed) {
  if (r.sinToken) { console.log(SIN_TOKEN); process.exit(2); }
  if (r.ok) { console.log(`✅ ${done}`); return; }
  const said = r.msg || (r.body && r.body.message && (typeof r.body.message === 'string' ? r.body.message : JSON.stringify(r.body.message)));
  console.log(`${failed}${said ? `: ${said}` : ` (HTTP ${r.status})`}.`);
  process.exit(1);
}

// harness.js issue reopen|close|edit <N> … · issue list …
const ISSUE_ACTIONS = {
  async list(m, argv) {
    const state = valor(argv, '--state') || 'open';
    const limit = Number(valor(argv, '--limit') || 50);
    if (!['open', 'closed', 'all'].includes(state) || !(limit > 0)) usage('issue list [--state open|closed|all] [--label <a,b>] [--assignee <login>] [--search "<texto>"] [--limit <n>] [--json]');
    const r = await m.listIssues({ state, labels: values(argv, '--label'), assignee: login(valor(argv, '--assignee')), search: valor(argv, '--search'), limit });
    if (!r.ok) return report(r, '', 'No pude listar las tareas');
    if (argv.includes('--json')) { process.stdout.write(JSON.stringify(r.items, null, 2) + '\n'); return; }
    if (!r.items.length) { console.log('Ninguna tarea cumple el filtro.'); return; }
    for (const i of r.items) {
      const labels = (i.labels || []).map((l) => l.name || l).join(', ');
      const people = (i.assignees || []).map((a) => `@${a.login}`).join(' ');
      console.log(`#${i.number} [${i.state === 'closed' ? 'cerrada' : 'abierta'}] ${i.title}${labels ? ` [${labels}]` : ''}${people ? ` · ${people}` : ''}`);
    }
    if (r.more) console.log(`Hay mas de ${r.items.length}: acota con --search o --label, o sube --limit.`);
  },
  async reopen(m, argv) {
    const n = num(argv[0]), note = argv[1];
    if (!n) usage('issue reopen <N> ["<motivo>"]');
    report(await m.reopenIssue(n), `Tarea #${n} reabierta.`, `No pude reabrir #${n}`);
    // El motivo va DESPUES: si la reapertura falla, no queda una nota mintiendo.
    if (note && !(await m.comentarIssue(n, `Reabierta: ${note}`))) console.log('   Aviso: se reabrio, pero no pude dejar el motivo como comentario.');
  },
  async close(m, argv) {
    const n = num(argv[0]);
    if (!n) usage('issue close <N>');
    return m.cmdCerrarTarea(n);   // misma guarda del Backlog que cerrar-tarea
  },
  async edit(m, argv) {
    const n = num(argv[0]);
    const change = { title: valor(argv, '--title'), addLabels: values(argv, '--add-label'), removeLabels: values(argv, '--remove-label'), assignee: login(valor(argv, '--assignee')) };
    if (!n || !(change.title || change.addLabels.length || change.removeLabels.length || change.assignee)) usage('issue edit <N> [--title "<texto>"] [--add-label <a,b>] [--remove-label <a,b>] [--assignee <login>|none]');
    report(await m.updateIssue(n, change), `Tarea #${n} actualizada.`, `No pude actualizar #${n} del todo`);
  },
};

// harness.js pr close|reopen <N> ["<motivo>"] · pr comment <N> "<texto>"
async function cmdPrAction(m, action, argv) {
  const n = num(argv[0]), text = argv[1];
  if (!n || (action === 'comment' && !text)) usage(action === 'comment' ? 'pr comment <N> "<texto>"' : `pr ${action} <N> ["<motivo>"]`);
  if (action !== 'comment') report(await m.setPrState(n, action === 'reopen' ? 'open' : 'closed'), `Peticion #${n} ${action === 'reopen' ? 'reabierta' : 'cerrada sin integrar'}.`, `No pude ${action === 'reopen' ? 'reabrir' : 'cerrar'} la peticion #${n}`);
  if (!text) return;
  const ok = await m.comentarPeticion(n, text);
  if (action === 'comment') report({ ok, msg: '¿sin token? harness.js auth' }, `Comentado en la peticion #${n}.`, `No pude comentar en la peticion #${n}`);
  else if (!ok) console.log('   Aviso: el cambio esta hecho, pero no pude dejar el motivo como comentario.');
}

// harness.js issue <N> [--comentarios] [--cuerpo "<texto>" | --cuerpo-fichero <ruta>]
async function cmdIssue(m, argv) {
  if (Object.hasOwn(ISSUE_ACTIONS, argv[0] || '')) return ISSUE_ACTIONS[argv[0]](m, argv.slice(1));
  const n = num(argv[0]);
  if (!n) { console.log('Uso: harness.js issue <N> [--comentarios] [--cuerpo "<texto>" | --cuerpo-fichero <ruta>]\n     harness.js issue list|reopen|close|edit …'); process.exit(1); }
  const fichero = valor(argv, '--cuerpo-fichero');
  const cuerpo = fichero !== null ? fs.readFileSync(fichero, 'utf8') : valor(argv, '--cuerpo');
  if (cuerpo !== null) {
    const r = await m.editarCuerpoIssue(n, cuerpo);
    if (r.sinToken) { console.log(SIN_TOKEN); process.exit(2); }
    console.log(r.ok ? `✅ Cuerpo de #${n} actualizado.` : `No pude actualizar #${n} (HTTP ${r.status}).`);
    if (!r.ok) process.exit(1);
    return;
  }
  const r = await m.leerIssue(n);
  if (r.sinToken) { console.log(SIN_TOKEN); process.exit(2); }
  if (!r.ok || !r.body) { console.log(`No pude leer el issue #${n} (HTTP ${r.status}).`); process.exit(1); }
  const salida = { ...r.body };
  if (argv.includes('--comentarios')) salida.comentarios = (await m.leerComentarios(n)) || [];
  process.stdout.write(JSON.stringify(salida, null, 2) + '\n');
}

// harness.js comentar <N> "<texto>"
async function cmdComentar(m, argv) {
  const n = num(argv[0]), texto = argv[1];
  if (!n || !texto) { console.log('Uso: harness.js comentar <N> "<texto>"'); process.exit(1); }
  const ok = await m.comentarIssue(n, texto);
  console.log(ok ? `✅ Comentado en #${n}.` : `No pude comentar en #${n} (¿sin token? harness.js auth).`);
  if (!ok) process.exit(1);
}

// harness.js pr revisor <N> <login> [<login>...]
async function cmdPrRevisor(m, argv) {
  const n = num(argv[0]), logins = argv.slice(1).map((l) => l.replace(/^@/, ''));
  if (!n || !logins.length) { console.log('Uso: harness.js pr revisor <N> <login> [<login>...]'); process.exit(1); }
  const ok = await m.pedirRevision(n, logins);
  console.log(ok ? `✅ Revision de #${n} pedida a ${logins.join(', ')}.` : `No pude pedir la revision de #${n}.`);
  if (!ok) process.exit(1);
}

module.exports = { cmdPrAction, cmdIssue, cmdComentar, cmdPrRevisor };
