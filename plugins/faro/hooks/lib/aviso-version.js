// lib/aviso-version.js — avisa de que hay una version nueva del plugin, sin red en el arranque.
//
// El arranque solo lee una cache local. Si tiene mas de un dia, lanza este mismo fichero desacoplado para
// refrescarla: el aviso sale en la sesion siguiente y nadie espera a la red. Se lee el plugin.json de main,
// que es lo que instala el marketplace. La peticion es un GET publico sin datos del usuario ni del repo.
// Se apaga con FARO_SIN_AVISO_VERSION=1.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const DIA_MS = 24 * 60 * 60 * 1000;
const SEMVER = /^\d+\.\d+\.\d+$/;

function esMayor(a, b) {
  if (!SEMVER.test(a) || !SEMVER.test(b)) return false;
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

function leerJson(ruta) { try { return JSON.parse(fs.readFileSync(ruta, 'utf8')); } catch { return null; } }
const manifiesto = () => leerJson(path.join(__dirname, '..', '..', '.claude-plugin', 'plugin.json')) || {};
const rutaCache = (env) => path.join(env.CLAUDE_PLUGIN_DATA || path.join(os.homedir(), '.cache', 'faro'), 'version-publicada.json');

// URL del plugin.json publicado, a partir del 'repository' del manifiesto. Solo GitHub.
function urlPublicada(repository) {
  const r = typeof repository === 'string' ? repository : (repository && repository.url) || '';
  const m = /github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(r);
  return m ? `https://raw.githubusercontent.com/${m[1]}/${m[2]}/main/plugins/faro/.claude-plugin/plugin.json` : null;
}

function guardar(ruta, datos) {
  fs.mkdirSync(path.dirname(ruta), { recursive: true, mode: 0o700 });
  require('./json-seguro.js').escribirJsonAtomico(ruta, datos, 0o600);
}

function lanzarRefresco(env) {
  require('child_process').spawn(process.execPath, [__filename, '--refrescar'], { detached: true, stdio: 'ignore', windowsHide: true, env }).unref();
}

// avisoVersion() -> linea para el usuario, o '' si esta al dia, no se sabe o esta apagado.
function avisoVersion({ env = process.env, ahora = Date.now(), instalada = manifiesto().version, lanzar = lanzarRefresco } = {}) {
  try {
    if (env.FARO_SIN_AVISO_VERSION || env.CI || env.FARO_EN_BATERIA) return '';
    const ruta = rutaCache(env);
    const c = leerJson(ruta) || {};
    const edad = ahora - Number(c.consultado || 0);
    if (!(edad >= 0 && edad < DIA_MS)) {
      // La marca va ANTES de lanzar: sin red, o con varias sesiones a la vez, tampoco se repite en el dia.
      guardar(ruta, { ...c, consultado: ahora });
      lanzar(env);
    }
    return esMayor(String(c.version || ''), String(instalada || ''))
      ? `Hay una versión nueva de FARO (${instalada} → ${c.version}). Actualiza con /plugin update faro@faro-marketplace y reinicia la sesión.`
      : '';
  } catch { return ''; }
}

async function refrescar({ env = process.env, fetchImpl = fetch, ahora = Date.now(), repository = manifiesto().repository } = {}) {
  try {
    const url = urlPublicada(repository);
    if (!url) return null;
    const r = await fetchImpl(url, { signal: AbortSignal.timeout(10000) });
    const version = r.ok ? String((await r.json()).version || '') : '';
    if (!SEMVER.test(version)) return null;
    guardar(rutaCache(env), { version, consultado: ahora });
    return version;
  } catch { return null; }
}

module.exports = { avisoVersion, refrescar, esMayor, urlPublicada, rutaCache };

if (require.main === module && process.argv[2] === '--refrescar') refrescar();
