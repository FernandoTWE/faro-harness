// Lectura del esquema final a partir de migraciones y ORM.
import { test } from 'node:test';
import assert from 'node:assert';
import path from 'path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HOOKS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'faro', 'hooks');
const { readTables } = createRequire(import.meta.url)(path.join(HOOKS, 'lib', 'db-schema.js'));
const shape = (tables) => tables.map((t) => `${t.name}(${t.columns.map((c) => c.name).join(',')})`);

test('aplica las migraciones en orden: añade, renombra y borra', () => {
  assert.deepEqual(shape(readTables([
    { rel: 'db/002.sql', text: 'ALTER TABLE users ADD COLUMN email text;\nALTER TABLE users RENAME COLUMN nick TO alias;\nDROP TABLE old;' },
    { rel: 'db/001.sql', text: 'CREATE TABLE users (id int primary key, nick text);\nCREATE TABLE old (id int);' },
  ])), ['users(id,alias,email)']);
});

test('lee nulabilidad y referencias', () => {
  const [, t] = readTables([{ rel: 'a.sql', text: 'CREATE TABLE users (id int primary key);\nCREATE TABLE posts (id int primary key, title text NOT NULL, body text, user_id int REFERENCES users(id));' }]);
  const col = Object.fromEntries(t.columns.map((c) => [c.name, c]));
  assert.equal(col.title.nullable, false);
  assert.equal(col.body.nullable, true);
  assert.ok(col.user_id.references);
});

test('lee Prisma con sus nombres reales', () => {
  const [t] = readTables([{ rel: 'schema.prisma', text: 'model User {\n  id Int @id\n  firstName String? @map("first_name")\n  @@map("users")\n}\n' }]);
  assert.equal(t.name, 'users');
  assert.ok(t.columns.some((c) => c.name === 'first_name' && c.nullable));
});

test('sin esquema no inventa tablas', () => {
  assert.deepEqual(readTables([{ rel: 'a.js', text: 'const table = "CREATE nothing";' }]), []);
});
