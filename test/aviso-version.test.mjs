// Aviso de version nueva del plugin: sale de una cache local y el arranque nunca espera a la red.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const M = require('../plugins/faro/hooks/lib/aviso-version.js');
const AHORA = 1_800_000_000_000;
const HORA = 3_600_000;

function entorno(t, cache) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-version-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = { CLAUDE_PLUGIN_DATA: dir };
  if (cache) fs.writeFileSync(M.rutaCache(env), JSON.stringify(cache));
  return env;
}
function avisar(env, instalada = '3.26.0', ahora = AHORA) {
  let lanzados = 0;
  const texto = M.avisoVersion({ env, ahora, instalada, lanzar: () => { lanzados += 1; } });
  return { texto, lanzados };
}

test('avisa si la version publicada es mayor, y no consulta otra vez en el dia', (t) => {
  const r = avisar(entorno(t, { version: '3.27.0', consultado: AHORA - HORA }));
  assert.match(r.texto, /3\.26\.0 → 3\.27\.0/);
  assert.match(r.texto, /\/plugin update faro@faro-marketplace/);
  assert.equal(r.lanzados, 0);
});

test('calla si esta al dia o por delante, y compara por numeros', (t) => {
  const env = entorno(t, { version: '3.9.0', consultado: AHORA - HORA });
  assert.equal(avisar(env, '3.9.0').texto, '');
  assert.equal(avisar(env, '3.10.0').texto, '');
  assert.match(avisar(env, '3.8.14').texto, /3\.8\.14 → 3\.9\.0/);
});

test('sin cache o con mas de un dia lanza UNA consulta en segundo plano', (t) => {
  const env = entorno(t);
  assert.deepEqual(avisar(env), { texto: '', lanzados: 1 });
  assert.equal(avisar(env).lanzados, 0);
  assert.equal(avisar(env, '3.26.0', AHORA + 25 * HORA).lanzados, 1);
});

test('apagado, en CI o en la bateria no avisa ni consulta', (t) => {
  for (const v of ['FARO_SIN_AVISO_VERSION', 'CI', 'FARO_EN_BATERIA']) {
    assert.deepEqual(avisar({ ...entorno(t, { version: '9.0.0', consultado: 0 }), [v]: '1' }), { texto: '', lanzados: 0 });
  }
});

test('refrescar guarda la version publicada; un fallo de red conserva la anterior', async (t) => {
  const env = entorno(t, { version: '3.26.0', consultado: 1 });
  const repository = 'https://github.com/duena/repo';
  const pedidas = [];
  const ok = async (url) => { pedidas.push(url); return { ok: true, json: async () => ({ version: '3.27.0' }) }; };
  await M.refrescar({ env, repository, ahora: AHORA, fetchImpl: async () => { throw new Error('sin red'); } });
  await M.refrescar({ env, repository, ahora: AHORA, fetchImpl: async () => ({ ok: true, json: async () => ({ version: 'rm -rf' }) }) });
  assert.equal(JSON.parse(fs.readFileSync(M.rutaCache(env), 'utf8')).version, '3.26.0');
  assert.equal(await M.refrescar({ env, repository, ahora: AHORA, fetchImpl: ok }), '3.27.0');
  assert.deepEqual(pedidas, ['https://raw.githubusercontent.com/duena/repo/main/plugins/faro/.claude-plugin/plugin.json']);
  assert.match(avisar(env).texto, /3\.27\.0/);
});

test('el manifiesto del plugin permite saber donde mirar', () => {
  const { repository } = require('../plugins/faro/.claude-plugin/plugin.json');
  assert.ok(M.urlPublicada(repository));
  assert.equal(M.urlPublicada('https://gitlab.com/a/b'), null);
});
