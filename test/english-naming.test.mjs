// Nombres en ingles en codigo y base de datos: se detecta lo nuevo, lo heredado no molesta.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HOOKS = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "plugins", "faro", "hooks");
const require = createRequire(import.meta.url);
const { spanishName, checkCode, checkTables } = require(path.join(HOOKS, "lib", "english-naming.js"));
const { readTables } = require(path.join(HOOKS, "lib", "db-schema.js"));
const { inspect, warnings } = require(path.join(HOOKS, "lib", "naming-cli.js"));

// Repo con una rama base (origin/main) y lo que se escriba despues como trabajo de la rama.
function repo(t, before, after) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "faro-naming-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (...a) => { const r = spawnSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); };
  const write = (files) => { for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); } };
  git("init", "-q", "-b", "main");
  write(before); git("add", "-A"); git("commit", "-qm", "base", "--allow-empty");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("checkout", "-qb", "feat/x");
  write(after);
  return dir;
}
const harness = (dir, ...args) => spawnSync(process.execPath, [path.join(HOOKS, "harness.js"), ...args], { cwd: dir, encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: dir } });

const rules = (list) => list.map((f) => f.rule);

test('detecta español en cualquier estilo y propone el nombre en inglés', () => {
  assert.equal(spanishName('fecha_pago').suggestion, 'payment_date');
  for (const n of ['obtenerUsuario', 'UsuarioService', 'precio_total', 'CLAVE_CLIENTE']) assert.ok(spanishName(n), n);
});

test('no confunde inglés con español', () => {
  for (const n of ['getUser', 'payment_date', 'total', 'error', 'real', 'animal', 'roles', 'todos', 'mover', 'normal', 'final', 'idea', 'note']) assert.equal(spanishName(n), null, n);
});

test('lo permitido en la configuración no se avisa', () => {
  assert.equal(spanishName('factura', new Set(['factura'])), null);
});

test('mira nombres declarados, no textos ni comentarios', () => {
  assert.deepEqual(checkCode('a.js', '// el usuario paga la factura\nconst message = "usuario no encontrado";\n'), []);
  const found = checkCode('a.js', 'const x = 1;\nfunction obtenerUsuario() {}\n');
  assert.equal(found.length, 1);
  assert.equal(found[0].line, 2);
});

test('estándares del esquema: snake_case, palabras reservadas y claves foráneas', () => {
  const r = rules(checkTables(readTables([{ rel: 'm.sql', text: 'CREATE TABLE customers (id int, "firstName" text, created_at timestamp, updated_at timestamp);\nCREATE TABLE "order" (id int, customer int REFERENCES customers(id));' }])));
  for (const x of ['snake-case', 'reserved-word', 'foreign-key']) assert.ok(r.includes(x), `${x} en ${r}`);
});

test('un esquema correcto no tiene hallazgos', () => {
  assert.deepEqual(checkTables(readTables([{ rel: 'm.sql', text: 'CREATE TABLE customers (id uuid primary key, first_name text not null, created_at timestamptz, updated_at timestamptz);' }])), []);
});

test('trinquete: solo es nuevo lo que añade la rama', (t) => {
  const dir = repo(t, { 'src/a.js': 'function obtenerUsuario() {}\n' }, { 'src/a.js': 'function obtenerUsuario() {}\nfunction guardarCliente() {}\n' });
  const { findings } = inspect(dir, { base: 'origin/main' });
  assert.deepEqual(findings.filter((f) => f.isNew).map((f) => f.name), ['guardarCliente']);
  assert.ok(findings.some((f) => f.name === 'obtenerUsuario' && !f.isNew));
});

test('mover un nombre heredado de línea no lo convierte en nuevo', (t) => {
  const dir = repo(t, { 'src/a.js': 'function obtenerUsuario() {}\n' }, { 'src/a.js': 'export function obtenerUsuario(id) {}\n' });
  assert.deepEqual(inspect(dir, { base: 'origin/main' }).findings.filter((f) => f.isNew), []);
});

test('avisa de la migración nueva y del código nuevo, y calla con la rama limpia', (t) => {
  const dir = repo(t, {}, { 'db/001.sql': 'CREATE TABLE usuarios (id int, nombre text);\n', 'src/b.ts': 'export const precioTotal = 1;\n' });
  const w = warnings(dir, 'origin/main');
  assert.equal(w.length, 2);
  assert.match(w[0], /base de datos.*usuarios/);
  assert.match(w[1], /precioTotal/);
  assert.deepEqual(warnings(repo(t, { 'src/a.js': 'const cliente = 1;\n' }, {}), 'origin/main'), []);
});

test('naming.allow y naming.exclude de faro/config.json', (t) => {
  const dir = repo(t, {}, { 'faro/config.json': '{"naming":{"allow":["factura"],"exclude":["legacy/"]}}', 'src/a.js': 'const factura = 1;\n', 'legacy/b.js': 'const usuario = 1;\n' });
  assert.deepEqual(warnings(dir, 'origin/main'), []);
});

test('el comando dice lo que no ha comprobado', (t) => {
  const r = harness(repo(t, {}, { 'src/a.js': 'const usuario = 1;\n' }), 'naming');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /usuario/);
  assert.match(r.stdout, /Sin comprobar/);
});
