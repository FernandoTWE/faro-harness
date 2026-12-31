// Contrato OpenAPI: definicion, codigo, base de datos y cambios incompatibles. Cada regla se prueba tambien
// en negativo: un contrato correcto no da hallazgos, y romperlo a proposito si.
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
const { lintContract, compareRoutes, compareDatabase, breakingChanges } = require(path.join(HOOKS, "lib", "api-contract.js"));
const { warnings, findContracts, parseContract } = require(path.join(HOOKS, "lib", "api-contract-cli.js"));
const { parse } = require(path.join(HOOKS, "lib", "yaml-lite.js"));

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

const GOOD = `openapi: 3.0.3
info: { title: Users, version: 1.0.0 }
servers:
  - url: https://api.example.com/api
paths:
  /users/{id}:
    get:
      operationId: getUser
      parameters:
        - { name: id, in: path, required: true, schema: { type: string } }
      responses:
        "200":
          description: ok
          content:
            application/json:
              schema: { $ref: "#/components/schemas/User" }
        "404": { $ref: "#/components/responses/Error" }
  /users:
    post:
      operationId: createUser
      requestBody:
        required: true
        content:
          application/json:
            schema: { $ref: "#/components/schemas/NewUser" }
      responses:
        "201":
          description: ok
          content:
            application/json:
              schema: { $ref: "#/components/schemas/User" }
        default: { $ref: "#/components/responses/Error" }
components:
  responses:
    Error:
      description: error
      content:
        application/json:
          schema: { $ref: "#/components/schemas/Error" }
  schemas:
    Error:
      type: object
      properties:
        message: { type: string }
    NewUser:
      type: object
      required: [email]
      properties:
        email: { type: string }
        plan: { type: string, enum: [free, pro] }
    User:
      type: object
      required: [id, firstName]
      properties:
        id: { type: string }
        firstName: { type: string }
        age: { type: integer }
`;
const doc = (from, to) => { if (from) assert.ok(GOOD.includes(from), from); return parse(from ? GOOD.replace(from, to) : GOOD); };
const rules = (l) => l.map((f) => f.rule);
const SQL = 'CREATE TABLE users (id uuid primary key, first_name text not null, age int);';
const tables = (text) => require(path.join(HOOKS, 'lib', 'db-schema.js')).readTables([{ rel: 'a.sql', text }]);

test('un contrato bien definido no tiene hallazgos', () => assert.deepEqual(lintContract(doc()), []));

for (const [name, from, to, rule] of [
  ['operationId ausente', '      operationId: getUser\n', '', 'operation-id'],
  ['operationId repetido', 'operationId: createUser', 'operationId: getUser', 'operation-id'],
  ['parámetro de ruta sin declarar', 'name: id, in: path', 'name: other, in: query', 'path-param'],
  ['sin respuesta de error', '        "404": { $ref: "#/components/responses/Error" }\n', '', 'error-response'],
  ['referencia rota', '"#/components/schemas/NewUser"', '"#/components/schemas/Nope"', 'broken-ref'],
  ['nombre en español', 'operationId: getUser', 'operationId: obtenerUsuario', 'english'],
  ['valor de enum en español', '[free, pro]', '[free, factura]', 'english'],
  ['ruta con mayúsculas', '  /users:', '  /userAccounts:', 'path-style'],
  ['propiedad sin tipo', 'age: { type: integer }', 'age: { description: x }', 'untyped'],
]) test(`definición: ${name}`, () => assert.ok(rules(lintContract(doc(from, to))).includes(rule)));

test('código: casa rutas montadas con prefijo y señala lo que falta y lo que sobra', () => {
  const r = compareRoutes(doc(), [{ rel: 'src/a.js', texto: "app.use('/api', router);\nrouter.get('/users/:id', h);\nrouter.delete('/users/:id', h);" }]);
  assert.equal(r.matched, 1);
  assert.deepEqual(r.missing.map((o) => o.operationId), ['createUser']);
  assert.deepEqual(r.undocumented.map((x) => x.method), ['DELETE']);
});

test('código: entiende Flask', () => {
  const r = compareRoutes(doc(), [{ rel: 'app.py', texto: "@app.route('/api/users/<int:id>')\n@app.route('/api/users', methods=['POST'])\n" }]);
  assert.equal(r.matched, 2);
});

test('base de datos: cuadra, y avisa si cambian el tipo o la nulabilidad', () => {
  assert.deepEqual(compareDatabase(doc(), tables(SQL)).findings, []);
  assert.deepEqual(rules(compareDatabase(doc(), tables(SQL.replace('age int', 'age text'))).findings), ['type']);
  assert.deepEqual(rules(compareDatabase(doc(), tables(SQL.replace('text not null', 'text'))).findings), ['nullable']);
});

test('compatibilidad: igual o con campos opcionales nuevos no rompe', () => {
  assert.deepEqual(breakingChanges(doc(), doc()), []);
  assert.deepEqual(breakingChanges(doc(), doc('        email: { type: string }\n', '        email: { type: string }\n        phone: { type: string }\n')), []);
});

for (const [name, from, to, rule] of [
  ['quitar una operación', '  /users:', '  /people:', 'removed-operation'],
  ['quitar un campo de la respuesta', '        age: { type: integer }\n', '', 'removed-property'],
  ['cambiar un tipo', 'age: { type: integer }', 'age: { type: string }', 'type'],
  ['exigir un campo que era opcional', 'required: [email]', 'required: [email, plan]', 'required'],
  ['aceptar menos valores', '[free, pro]', '[free]', 'enum'],
  ['dejar de garantizar un campo', 'required: [id, firstName]', 'required: [id]', 'optional'],
]) test(`incompatible: ${name}`, () => assert.ok(rules(breakingChanges(doc(), doc(from, to))).includes(rule)));

test('YAML que no se entiende es un error, nunca un contrato vacío', () => {
  for (const bad of ['a: &x 1', 'a: 1\na: 2', 'a: [1', 'a: 1\n   b: 2', '---\na: 1\n---\nb: 2']) assert.throws(() => parse(bad), /línea/, bad);
  assert.ok(parseContract('openapi.yaml', 'a: *x').error);
});

test('YAML: bloques de texto, comentarios y listas al nivel de la clave', () => {
  assert.deepEqual(parse('a: |\n  x: 1 # no\n  y\nb: >-\n  una\n  dos\nc:\n- k: "1" # sí\n  z: http://h/#x\n- 2\n'), { a: 'x: 1 # no\ny\n', b: 'una dos', c: [{ k: '1', z: 'http://h/#x' }, 2] });
});

test('localiza el contrato y no los ejemplos', () => {
  assert.deepEqual(findContracts(['docs/openapi.yaml', 'api/users.openapi.json', 'swagger.yml', 'test/fixtures/openapi.yaml', 'src/openapi.ts']), ['docs/openapi.yaml', 'api/users.openapi.json', 'swagger.yml']);
});

test('avisa solo si la rama toca el contrato, y el informe separa lo no comprobado', (t) => {
  const dir = repo(t, { 'docs/openapi.yaml': GOOD, 'db/1.sql': SQL }, { 'docs/openapi.yaml': GOOD.replace('        age: { type: integer }\n', '') });
  const w = warnings(dir, 'origin/main');
  assert.equal(w.length, 1);
  assert.match(w[0], /incompatibles.*age/);
  assert.deepEqual(warnings(repo(t, { 'docs/openapi.yaml': GOOD.replace('operationId: getUser', 'operationId: obtenerUsuario') }, { 'a.txt': 'x' }), 'origin/main'), []);
  const r = harness(dir, 'contract');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Supuesto[\s\S]*User ↔ users[\s\S]*Sin comprobar:[\s\S]*respuestas reales/);
});
