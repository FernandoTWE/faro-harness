// lib/github-contrato.js — Las operaciones del contrato de forja que el adaptador de GitHub aun no tenia
// con nombre propio: leer y editar una tarea, sus comentarios y adjuntos, y pedir revision de un PR.
// El contrato completo esta en lib/forge-contrato.js.
'use strict';

module.exports = function (g) {
  const { ghApi, ghRepo, ghToken, ghHost, ensureUser, invalidarResumen = () => {} } = g;
  const issuePath = (R, num) => `repos/${R.org}/${R.repo}/issues/${num}`;
  const sinRepo = { ok: false, status: 0, body: null, msg: 'No detecto el repo remoto (origin).' };

  async function leerIssue(num) {
    const R = ghRepo();
    if (!R) return sinRepo;
    return ghApi(issuePath(R, num));
  }

  const comentarioComun = (c) => ({ autor: c.user && c.user.login, fecha: c.created_at, body: c.body || '' });

  async function leerComentarios(num, repo) {
    const R = repo || ghRepo();
    if (!R) return null;
    const r = await ghApi(`${issuePath(R, num)}/comments?per_page=100`);
    return r.ok && Array.isArray(r.body) ? r.body.map(comentarioComun) : null;
  }

  async function editarCuerpoIssue(num, cuerpo) {
    const R = ghRepo();
    if (!R) return sinRepo;
    return ghApi(issuePath(R, num), { method: 'PATCH', body: { body: cuerpo } });
  }

  // GitHub no deja auto-asignarse la revision: se filtra al autor. true si no queda nadie que pedir.
  async function pedirRevision(numero, logins) {
    const R = ghRepo();
    if (!R) return false;
    const yo = (await ensureUser()) || {};
    const revisores = (logins || []).filter((l) => l && l.toLowerCase() !== String(yo.login || '').toLowerCase());
    if (!revisores.length) return true;
    const r = await ghApi(`repos/${R.org}/${R.repo}/pulls/${numero}/requested_reviewers`, { method: 'POST', body: { reviewers: revisores } });
    return !!r.ok;
  }

  // proyecto: 'org/repo' para leer otro repo; sin el, el de origin.
  async function adjuntosDeIssue(num, proyecto) {
    const partes = proyecto ? String(proyecto).split('/') : null;
    const R = partes ? { org: partes[0], repo: partes[1] } : ghRepo();
    if (!R) return { ok: false, msg: 'No se de que repo es el issue: usa <org>/<repo>#<N>.' };
    if (!ghToken()) return { ok: false, sinToken: true };
    const [issue, comentarios] = await Promise.all([ghApi(issuePath(R, num)), leerComentarios(num, R)]);
    if (!issue.ok) return { ok: false, msg: `No pude leer ${R.org}/${R.repo}#${num} (HTTP ${issue.status}).` };
    return {
      ok: true,
      nombre: `${R.org}/${R.repo}#${num}`,
      carpeta: `${R.repo}-${num}`,
      textos: [issue.body.body || '', ...(comentarios || []).map((c) => c.body)],
      token: ghToken(),
      host: ghHost ? ghHost() : null,
    };
  }

  async function asegurarEtiquetaApp(id, descripcion) {
    const R = ghRepo();
    if (!R) return null;
    return require('./apps-forja.js').asegurarEtiquetaGithub(ghApi, R.org, R.repo, id, descripcion);
  }

  // Estado del CI de un PR (#289) y POR QUE: head SHA -> check-runs (con su fase: queued, in_progress,
  // waiting...) + estado combinado; de los fallidos se leen las anotaciones para separar "sin minutos" de
  // un fallo del codigo. Ademas, por que el PR no se fusiona (mergeable_state, que GitHub calcula en
  // diferido: si viene sin calcular se relee una vez) y si tiene auto-merge. Dominio puro: lib/estado-ci.js.
  async function estadoCi(numero, { esperaMs = 1500 } = {}) {
    const R = ghRepo();
    if (!R) return sinRepo;
    const base = `repos/${R.org}/${R.repo}`;
    let pr = await ghApi(`${base}/pulls/${numero}`);
    if (pr.sinToken) return { ok: false, sinToken: true };
    if (!pr.ok || !pr.body || !pr.body.head) return { ok: false, msg: `No pude leer el PR #${numero} (HTTP ${pr.status}).` };
    if (pr.body.mergeable === null && esperaMs > 0) {
      await new Promise((r) => setTimeout(r, esperaMs));
      const otra = await ghApi(`${base}/pulls/${numero}`); if (otra.ok && otra.body && otra.body.head) pr = otra;
    }
    const ci = await estadoCiCommit(pr.body.head.sha);
    if (!ci.ok) return ci;
    const E = require('./estado-ci.js');
    const fusion = E.fusionGithub(pr.body, { ci });
    return { ...ci, numero: pr.body.number, url: pr.body.html_url, rama: pr.body.head.ref, fusion, siguiente: E.siguientePaso({ ci, fusion }) };
  }

  // Lo mismo para un commit concreto (p. ej. la punta de develop al publicar).
  async function estadoCiCommit(sha) {
    const R = ghRepo();
    if (!R) return sinRepo;
    const base = `repos/${R.org}/${R.repo}`;
    const [cr, st] = await Promise.all([ghApi(`${base}/commits/${sha}/check-runs?per_page=100&filter=latest`), ghApi(`${base}/commits/${sha}/status`)]);
    if (cr.sinToken) return { ok: false, sinToken: true };
    const checkRuns = cr.ok && cr.body && Array.isArray(cr.body.check_runs) ? cr.body.check_runs : [];
    const statuses = st.ok && st.body && Array.isArray(st.body.statuses) ? st.body.statuses : [];
    const ci = require('./estado-ci.js');
    const anotaciones = {};
    await Promise.all(ci.fallidosGithub(checkRuns).slice(0, 10).map(async (c) => {
      const a = await ghApi(`${base}/check-runs/${c.id}/annotations`);
      anotaciones[c.id] = a.ok && Array.isArray(a.body) ? a.body : [];
    }));
    return { ok: true, sha, ...ci.normalizarGithub({ checkRuns, statuses, anotaciones }) };
  }

  const refreshed = (r) => { if (r.ok) invalidarResumen(); return r; };
  const patchIssue = async (num, body) => { const R = ghRepo(); return R ? refreshed(await ghApi(issuePath(R, num), { method: 'PATCH', body })) : sinRepo; };

  const reopenIssue = (num) => patchIssue(num, { state: 'open', state_reason: 'reopened' });

  // state: 'open' | 'closed'. Un PR ya fusionado no se puede reabrir: GitHub responde 422.
  async function setPrState(num, state) {
    const R = ghRepo();
    if (!R) return sinRepo;
    return refreshed(await ghApi(`repos/${R.org}/${R.repo}/pulls/${num}`, { method: 'PATCH', body: { state } }));
  }

  // -> { ok, items: [issue], more }. La lista de GitHub mezcla PR con issues: se filtran, y por eso se
  // piden varias paginas hasta reunir 'limit'. more = quedan resultados sin mostrar.
  async function listIssues({ state = 'open', labels = [], assignee = null, search = null, limit = 50 } = {}) {
    const R = ghRepo();
    if (!R) return sinRepo;
    const items = [];
    for (let page = 1; page <= 10; page++) {
      let route;
      if (search) {
        const q = [search, `repo:${R.org}/${R.repo}`, 'is:issue', state === 'all' ? '' : `is:${state}`, ...labels.map((l) => `label:"${l}"`), assignee ? `assignee:${assignee}` : ''].filter(Boolean).join(' ');
        route = `search/issues?q=${encodeURIComponent(q)}&per_page=100&page=${page}`;
      } else {
        route = `repos/${R.org}/${R.repo}/issues?state=${state}${labels.length ? `&labels=${encodeURIComponent(labels.join(','))}` : ''}${assignee ? `&assignee=${encodeURIComponent(assignee)}` : ''}&per_page=100&page=${page}`;
      }
      const r = await ghApi(route);
      const batch = r.ok && r.body ? (search ? r.body.items : r.body) : null;
      if (!Array.isArray(batch)) return r.ok ? { ...r, ok: false } : r;
      items.push(...batch.filter((i) => !i.pull_request));
      if (items.length > limit) return { ok: true, items: items.slice(0, limit), more: true };
      if (batch.length < 100) return { ok: true, items, more: false };
    }
    return { ok: true, items, more: true };
  }

  // Etiquetas con altas y bajas sueltas (no la lista entera): no pisa lo que otra persona cambie a la vez.
  // Una etiqueta que no existe se rechaza: GitHub la crearia sin avisar, y una errata seria una etiqueta mas.
  async function updateIssue(num, { title = null, addLabels = [], removeLabels = [], assignee = null } = {}) {
    const R = ghRepo();
    if (!R) return sinRepo;
    for (const l of addLabels) {
      const e = await ghApi(`repos/${R.org}/${R.repo}/labels/${encodeURIComponent(l)}`);
      if (!e.ok) return e.status === 404 ? { ...e, msg: `la etiqueta '${l}' no existe en el repo` } : e;
    }
    const body = {};
    if (title) body.title = title;
    if (assignee) body.assignees = assignee === 'none' ? [] : [assignee];
    let r = { ok: true, status: 200, body: null };
    if (Object.keys(body).length) r = await patchIssue(num, body);
    if (!r.ok) return r;
    // GitHub ignora en silencio a quien no puede recibir la tarea: se comprueba en la respuesta.
    if (assignee && assignee !== 'none' && !((r.body && r.body.assignees) || []).some((a) => a.login.toLowerCase() === assignee.toLowerCase())) return { ...r, ok: false, msg: `GitHub no permite asignar la tarea a '${assignee}'` };
    if (addLabels.length) r = refreshed(await ghApi(`${issuePath(R, num)}/labels`, { method: 'POST', body: { labels: addLabels } }));
    for (const l of removeLabels) {
      if (!r.ok) return r;
      const d = await ghApi(`${issuePath(R, num)}/labels/${encodeURIComponent(l)}`, { method: 'DELETE' });
      r = d.status === 404 ? { ...d, ok: false, msg: `#${num} no tiene la etiqueta '${l}'` } : refreshed(d);
    }
    return r;
  }

  return { reopenIssue, setPrState, listIssues, updateIssue, leerIssue, leerComentarios, editarCuerpoIssue, pedirRevision, adjuntosDeIssue, asegurarEtiquetaApp, estadoCi, estadoCiCommit };
};
