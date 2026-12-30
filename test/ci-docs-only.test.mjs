// Cambios SOLO de documentacion en el CI generado: se ejecutan de verdad los guiones que `harness.js ci` escribe,
// contra un repo git real, y se revisan los avisos para un CI hecho a mano.
import { test, before, after } from 'node:test';
import assert from 'node:assert';
import { spawnSync, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const CI = require(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'faro', 'hooks', 'lib', 'ci-ahorro.js'));
let TMP, ORIGIN, REPO, base;
const git = (...a) => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commit = (files) => {
  for (const [f, txt] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(REPO, f)), { recursive: true }); fs.writeFileSync(path.join(REPO, f), txt); }
  git('add', '-A'); git('commit', '-q', '-m', 'c');
};
const CODE = 'export const a = 1;\nexport const b = 2;\nexport const c = 3;\n';

before(() => {
  TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-docs-only-'));
  ORIGIN = path.join(TMP, 'origin.git'); REPO = path.join(TMP, 'repo');
  execFileSync('git', ['init', '-q', '--bare', ORIGIN], { windowsHide: true });
  fs.mkdirSync(REPO);
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'T'); git('config', 'core.autocrlf', 'false');
  git('remote', 'add', 'origin', ORIGIN);
  commit({ 'src/a.js': CODE, 'README.md': '# x\n' });
  git('push', '-q', 'origin', 'main');
  base = git('rev-parse', 'HEAD');
});
after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {} });

const bash = (script, env) => spawnSync('bash', ['-e', '-c', script], { cwd: REPO, encoding: 'utf8', windowsHide: true, env: { ...process.env, ...env } });
function skips(before) {
  const envFile = path.join(TMP, 'github-env'); fs.writeFileSync(envFile, '');
  const step = CI.docsOnlyPushGithubStep().at(-1).trim();
  const gh = bash(step, { BEFORE: before, GITHUB_ENV: envFile.replace(/\\/g, '/') });
  assert.strictEqual(gh.status, 0, gh.stderr);
  const gl = bash(`${CI.soloDocsPushGitlab()}; echo RUN`, { CI_COMMIT_BEFORE_SHA: before });
  assert.strictEqual(gl.status, 0, gl.stderr);
  return { github: /FARO_SOLO_DOCS=1/.test(fs.readFileSync(envFile, 'utf8')), gitlab: !/RUN/.test(gl.stdout) };
}
const BOTH = { github: true, gitlab: true }; const NONE = { github: false, gitlab: false };

test('push a main: solo documentacion se omite; con codigo, faro/ o sin commit anterior, corre todo', () => {
  git('checkout', '-q', '-B', 'docs', base); commit({ 'README.md': '# y\n', 'docs/g.txt': 'g\n' });
  assert.deepStrictEqual(skips(base), BOTH);
  assert.deepStrictEqual(skips('0'.repeat(40)), NONE, 'primer push de la rama');
  assert.deepStrictEqual(skips('1'.repeat(40)), NONE, 'commit que no se puede traer');
  git('checkout', '-q', '-B', 'faro', base); commit({ 'faro/x.md': 'x\n' });
  assert.deepStrictEqual(skips(base), NONE);
});

test('push de varios commits: el ultimo es documentacion pero antes va codigo -> corre todo', () => {
  git('checkout', '-q', '-B', 'varios', base); commit({ 'src/b.js': 'x\n' }); commit({ 'README.md': '# z\n' });
  assert.deepStrictEqual(skips(base), NONE);
});

test('mover codigo a docs/ no pasa por documentacion', () => {
  git('checkout', '-q', '-B', 'mover', base); fs.mkdirSync(path.join(REPO, 'docs'), { recursive: true });
  git('mv', 'src/a.js', 'docs/a.md'); git('commit', '-q', '-m', 'mv');
  assert.deepStrictEqual(skips(base), NONE);
});

test('avisos: el filtro en el disparador bloquea la fusion; dentro del job, no', () => {
  const review = (gitlab, gh) => CI.reviewDocsOnly({ gitlab, workflows: gh ? [{ nombre: 'ci.yml', txt: gh }] : [] }).join('\n');
  assert.match(review('workflow:\n  rules:\n    - changes: [src/**]\n    - when: never\ntest:\n  script: [x]\n'), /SIN pipeline/);
  assert.strictEqual(review('workflow:\n  rules:\n    - if: $X\ntest:\n  script: [x]\n  rules:\n    - changes: [src/**]\n'), '');
  assert.match(review('test:\n  script: [npm test]\n'), /corre todo aunque/);
  assert.match(review('', 'on:\n  pull_request:\n    paths-ignore: ["**.md"]\njobs:\n  a: {}\n'), /pendiente para siempre/);
  assert.strictEqual(review('', 'on:\n  push:\n    paths: [x]\njobs:\n  a: {}\n'), '', 'sin pull_request no bloquea ninguna fusion');
  assert.strictEqual(review('', 'on: [pull_request]\njobs:\n  a:\n    steps:\n      - with:\n          paths: x\n'), '');
});
