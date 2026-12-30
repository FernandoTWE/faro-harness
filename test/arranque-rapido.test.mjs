// El arranque de sesion bloquea lo que escribe el usuario hasta que termina. En un repo con cientos de
// documentos, 129 ramas y 7 worktrees pasaba de 5 minutos: un 'git log' por documento (la orden unica
// superaba el maximo de Windows), un 'merge-tree' por rama y el analisis de codigo de cada worktree.
import { test } from 'node:test';
import assert from 'node:assert';
import cp from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HOOKS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'faro', 'hooks');
const require = createRequire(import.meta.url);

// git.js toma execFileSync al cargarse: el espia va antes.
const ordenes = [];
const cjs = require('child_process');
const original = cjs.execFileSync;
cjs.execFileSync = (cmd, args, o) => { ordenes.push(args); return original(cmd, args, o); };
const crearGit = require(path.join(HOOKS, 'lib', 'git.js'));
cjs.execFileSync = original;

function repo(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-arranque-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const g = (...a) => cp.execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  g('init', '-q', '-b', 'main'); g('config', 'user.name', 'Prueba'); g('config', 'user.email', 'prueba@example.com');
  g('config', 'commit.gpgsign', 'false'); g('config', 'core.longpaths', 'true');
  return { dir, g };
}
const cargar = (dir) => crearGit({
  fs, path, ROOT: dir, ESTADO_FILE: 'faro/ESTADO.md', DOC_PATHS: [], WORK_BRANCH_RE: /^(feat|fix)\//, PROTECTED_BRANCHES: ['main'],
  BRANCH_TYPES: ['feat', 'fix'], isProtected: (b) => b === 'main', isDone: () => false, NO_INSTANCIA: false, IS_ENGINE: false,
  listFiles: () => [], fmtDate: String, parseEstado: () => null, labelSlugs: () => [],
});

test('las fechas de cientos de documentos se piden por lotes, no con un proceso por documento', (t) => {
  const { dir, g } = repo(t);
  const carpeta = `docs/${'d'.repeat(60)}`;
  fs.mkdirSync(path.join(dir, carpeta), { recursive: true });
  const docs = Array.from({ length: 450 }, (_, i) => `${carpeta}/documento-numero-${i}-con-revisión.md`);
  docs.forEach((rel) => fs.writeFileSync(path.join(dir, rel), 'x'));
  assert.ok(docs.join(' ').length > 32767, 'el caso debe superar el maximo de Windows');
  g('add', '.'); g('commit', '-q', '-m', 'docs');
  const esperada = new Date(g('log', '-1', '--format=%cI').trim()).getTime();
  const api = cargar(dir);
  ordenes.length = 0;
  const files = docs.map((rel) => ({ rel, name: path.basename(rel), mtime: new Date(0) }));
  api.latest(files);
  const logs = ordenes.filter((a) => a.includes('log'));
  assert.ok(logs.length <= 5, `se lanzaron ${logs.length} 'git log'`);
  assert.ok(logs.every((a) => a.join(' ').length < 32000), 'ningun lote supera el maximo de Windows');
  assert.ok(files.every((f) => api.docDate(f).getTime() === esperada), 'todas las fechas son las del commit');
});

test('las ramas solo se comparan con main cuando alguien pide el reparto', (t) => {
  const { dir, g } = repo(t);
  process.env.CLAUDE_PLUGIN_DATA = path.join(dir, '.git', 'datos');
  t.after(() => { delete process.env.CLAUDE_PLUGIN_DATA; });
  g('commit', '-q', '--allow-empty', '-m', 'base');
  g('branch', 'feat/integrada');
  g('checkout', '-q', '-b', 'feat/pendiente'); fs.writeFileSync(path.join(dir, 'a.txt'), 'a'); g('add', '.'); g('commit', '-q', '-m', 'a'); g('checkout', '-q', 'main');
  const api = cargar(dir);
  ordenes.length = 0;
  const flow = api.gitFlow();
  assert.equal(flow.mainName, 'main');
  assert.equal(ordenes.filter((a) => a[0] === 'merge-tree' || a.includes('--merged')).length, 0);
  assert.deepEqual(flow.merged, ['feat/integrada']);
  assert.deepEqual(flow.unmerged, ['feat/pendiente']);
});

test('el analisis de codigo no entra en los worktrees de .claude/', () => {
  const { excluidoPorRuta } = require(path.join(HOOKS, 'lib', 'generados.js'));
  assert.equal(excluidoPorRuta('.claude/worktrees'), true);
  assert.equal(excluidoPorRuta('.claude/worktrees/otra/src/a.js'), true);
  assert.equal(excluidoPorRuta('.claude/hooks/a.js'), false);
  assert.equal(excluidoPorRuta('src/worktrees/a.js'), false);
});

test('el hook de arranque tiene tope de tiempo', () => {
  const { hooks } = JSON.parse(fs.readFileSync(path.join(HOOKS, 'hooks.json'), 'utf8'));
  const h = hooks.SessionStart.flatMap((x) => x.hooks).find((x) => / session$/.test(x.command));
  assert.ok(h.timeout > 0 && h.timeout <= 60);
});
