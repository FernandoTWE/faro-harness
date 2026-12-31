'use strict';
// Modulo minimo a proposito: lo carga harness.js en CADA hook, tambien en los que no deben cargar el motor.
const fs = require('fs');
const path = require('path');

/** ¿`dir` es la raiz de un arbol git? `.git` fichero (worktree, submodulo) o carpeta con HEAD: sin HEAD git no la reconoce. */
function isRepoRoot(dir) {
  const p = path.join(dir, '.git');
  try { return fs.statSync(p).isFile() || fs.existsSync(path.join(p, 'HEAD')); } catch { return false; }
}

module.exports = { isRepoRoot };
