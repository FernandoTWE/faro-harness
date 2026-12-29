import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { mismaCarpeta } from '../bin/lib/repo.mjs';

test('mismaCarpeta: un enlace o una ruta corta de Windows a la raíz es la raíz; una subcarpeta no', (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-misma-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const repo = path.join(base, 'repositorio-largo');
  const enlace = path.join(base, 'enlace');
  fs.mkdirSync(path.join(repo, 'sub'), { recursive: true });
  execFileSync('git', ['init', '-q', repo]);
  fs.symlinkSync(repo, enlace, 'junction');
  const raiz = execFileSync('git', ['-C', enlace, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  assert.equal(mismaCarpeta(repo, enlace), true);
  assert.equal(mismaCarpeta(raiz, enlace), true);
  assert.equal(mismaCarpeta(raiz, path.join(enlace, 'sub')), false);
  assert.equal(mismaCarpeta(raiz, path.join(base, 'no-existe')), false);
  if (process.platform === 'win32') {
    const corta = execFileSync('cmd', ['/d', '/c', `for %I in ("${repo}") do @echo %~sI`], { encoding: 'utf8', windowsVerbatimArguments: true }).trim();
    if (corta.includes('~')) assert.equal(mismaCarpeta(raiz, corta), true, corta);
  }
});
