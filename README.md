# FARO — Forge-Agnostic Repo Operations

[![CI](https://github.com/FernandoTWE/faro-harness/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/FernandoTWE/faro-harness/actions/workflows/ci.yml) [![npm](https://img.shields.io/npm/v/faro-harness)](https://www.npmjs.com/package/faro-harness) [![Licencia MIT](https://img.shields.io/npm/l/faro-harness)](LICENSE)

**FARO es un plugin de Claude Code que lleva el trabajo de un repo de principio a fin**: del issue a la
especificación, de la especificación al código y del código al PR integrado, en **GitHub, GitLab o un servidor
propio**. El agente hace el trabajo; FARO pone el orden, comprueba lo comprobable y deja escrito el porqué.

| Problema habitual con agentes | Qué hace FARO |
|---|---|
| Cada sesión empieza de cero | Al arrancar, resume estado, tareas y avisos. Lo aprendido se guarda en el repo, no en el chat |
| Se programa antes de acordar qué | Especificaciones con requisitos verificables, revisadas antes de escribir código |
| Los PR fallan en el CI una y otra vez | Valida en local lo que toca el cambio antes de abrir el PR |
| El CI gasta minutos en repetir lo mismo | Tests afectados, cachés y cancelación de pipelines superados |
| Nadie sabe qué rompe un cambio | Un grafo del código dice qué ficheros y tests alcanza |
| Los riesgos se apuntan y se olvidan | Registro de riesgos con dueño y estado, revisado en cada validación |

Código abierto con licencia [MIT](LICENSE) y sin telemetría.

**Contenido:** [Empezar](#empezar) · [El flujo](#el-flujo) · [Optimizaciones](#optimizaciones) ·
[El grafo](#el-grafo-de-código-y-los-aprendizajes) · [Riesgos y cumplimiento](#riesgos-y-cumplimiento) ·
[Comandos](#comandos) · [Configuración](#configuración) · [Arquitectura](#arquitectura) ·
[Código abierto](#código-abierto) · [Desarrollo](#desarrollo)

## Empezar

```
npx faro-harness instalar
```

Instala el plugin `faro` en Claude Code para todos tus repos, junto con `superpowers`, del que depende el ciclo de
especificaciones. No pide cuenta ni token. Si Claude Code estaba abierto, recarga con `/reload-plugins`.

Después, abre un repo con Claude Code y elige:

| Quieres… | Usa |
|---|---|
| Traer un repo que ya existe, sin tocar su código | `/faro:adoptar` |
| Entender un repo que no conoces | `/faro:conocer` |
| Empezar un trabajo nuevo | `/faro:iniciar` |
| Ver cómo va todo | `/faro:estado` |
| Crear un repo desde cero | `npx faro-harness` (conecta con tu forja y crea el repo) |

Requisitos: Claude Code reciente, Node.js 18 o superior (20.12 para el wizard) y git.

<details><summary>Instalación manual, activación por repo, actualizar y problemas frecuentes</summary>

**Instalación manual**, dentro de Claude Code:

```
/plugin marketplace add FernandoTWE/faro-harness
/plugin install faro@faro-marketplace
/reload-plugins
```

Claude Code muestra un aviso de confianza (normal con cualquier plugin externo) y pregunta el scope:
`user` lo activa en todos tus repos; `project` solo en ese repo y para todo el que lo clone.

Comprueba que está activo:

- Escribe `/faro:` — deben aparecer las skills (`/faro:estado`, `/faro:pr`, `/faro:cambio`…).
- Al arrancar sesión en un repo FARO verás el bloque `HARNESS...` del hook de sesión.
- `/plugin list` confirma que quedó instalado; `/plugin` → pestaña **Errors** muestra cualquier
  fallo de carga si algo no arranca.

**Activación automática por repo** (opcional)

Un repo puede dejar el plugin declarado en su `.claude/settings.json` — al abrirlo, Claude Code
ofrece instalarlo solo (esto lo escribe el wizard `faro` al crear/adoptar):

```json
{
  "extraKnownMarketplaces": {
    "faro-marketplace": {
      "source": { "source": "github", "repo": "FernandoTWE/faro-harness" },
      "autoUpdate": true
    }
  },
  "enabledPlugins": { "faro@faro-marketplace": true }
}
```

La descarga es **una vez por máquina** (cache `~/.claude/plugins/`); los demás repos solo lo habilitan.
⚠ Instala siempre desde la **raíz del repo git** (el scope project se ancla al directorio de la sesión,
no a la raíz del repo — lanzar Claude Code desde una subcarpeta deja el settings en el sitio equivocado).
El harness avisa en sesión si a un repo le falta este bloque o el `autoUpdate`.

**Actualizar**

- **Automático**: SOLO si el marketplace tiene `"autoUpdate": true` (bloque de arriba) o se activa en
  `/plugin` → Marketplaces → faro-marketplace → *Enable auto-update*. ⚠ Para marketplaces no
  oficiales viene **desactivado por defecto** — sin ese flag NO se actualiza solo. Con él, Claude Code
  comprueba novedades al arrancar sesión (con hasta ~10 min de retardo aleatorio).
- **Manual/inmediato**: `/plugin update faro@faro-marketplace` (o desde el menú `/plugin`).
- **Aviso**: FARO dice al abrir sesión si hay una versión nueva (consulta en segundo plano, una vez al
  día como mucho, sin enviar datos). Se apaga con `FARO_SIN_AVISO_VERSION=1`.
- La versión instalada aparece en `/plugin` → faro. Novedades: `CHANGELOG.md`.

**Problemas frecuentes**

| Síntoma | Causa y solución |
|---|---|
| `marketplace add` falla con error de red/404 | Tu git no llega a GitHub: prueba `git ls-remote https://github.com/FernandoTWE/faro-harness.git` (proxy, firewall). Con un espejo propio: `git config faro.marketplaceUrl <url>` |
| Sesión dice `PLUGIN faro INHIBIDO` | El repo aún lleva la copia legada `.claude/hooks/` (flujo antiguo): sigue gobernando la copia, sin duplicar. Migra con `npx faro-harness` → adoptar cuando quieras |
| Skills piden token (`SIN_TOKEN`) | Ejecuta `node "<ruta del harness que indica la sesión>" auth` (device-flow, código de 6 dígitos) |
| Un repo necesita enums propios | Crea `.claude/faro-schema.json` en ese repo: el override local tiene prioridad sobre el contrato del plugin |

</details>

## El flujo

Todo cambio sigue el mismo camino. No hay rama `develop`: el trabajo sale de `main` y vuelve a `main`.

```mermaid
flowchart LR
  I[Issue] --> R[Rama tipo/N-slug]
  R --> E{¿Cambia el<br/>comportamiento?}
  E -- sí --> S[Spec revisada<br/>y aprobada]
  E -- no --> C[Código y tests]
  S --> C
  C --> V[Validación local<br/>de lo afectado]
  V -- falla --> C
  V -- pasa --> P[PR listo<br/>con auto-merge]
  P --> CI[CI]
  CI -- falla --> C
  CI -- pasa --> M[main]
  M --> A[Issue cerrado<br/>y estado al día]
```

| Paso | Qué ocurre | Comando |
|---|---|---|
| **1. Issue** | Todo parte de una tarea con dueño. Un fallo detectado se declara como bug | `/faro:tareas` · `/faro:triaje` |
| **2. Rama** | `<tipo>/<N>-<slug>` desde `origin/main`. El tipo y el número enlazan rama, PR e issue | `harness.js rama feat "exportar a CSV" --issue 42` |
| **3. Spec** | Si cambia el comportamiento: qué cambia, requisitos y escenarios. Otro agente la revisa y una persona la aprueba | `/faro:cambio` → `/faro:revisar-spec` |
| **4. Código** | El agente implementa tarea a tarea, con sus tests | `/faro:aplicar` |
| **5. Revisión** | Un agente aparte contrasta el código con la arquitectura y los requisitos: APTO o NO APTO | `/faro:revisar-code` |
| **6. PR** | Comprueba conflictos con `main`, valida lo afectado, redacta título y cuerpo, sube la rama y abre el PR **listo** y con **auto-merge** | `/faro:pr` o `harness.js terminar` |
| **7. CI** | Un solo pipeline, como comprobación final. Mientras espera, FARO dice en qué fase está y por qué | `harness.js pr estado --esperar` |
| **8. Integración** | Con el CI en verde y las aprobaciones que exija el repo, el PR entra solo y cierra su issue | automático |
| **9. Archivo** | La spec del cambio pasa a formar parte de las specs vivas | `/faro:archivar` |

Los pasos 3, 5 y 9 son para cambios con contenido: una errata va del issue al PR.

**Una sola nomenclatura.** El tipo Conventional vale para la rama, el commit, el título del PR y la versión:

| Tipo | Versión |
|---|---|
| `fix`, `perf`, `refactor` | parche |
| `feat` | menor |
| `!` o `BREAKING CHANGE` | mayor |
| `docs`, `chore`, `test`, `ci` | no publica |

**Publicar.** FARO recomienda [Changesets](https://github.com/changesets/changesets): cada cambio deja su frase del
CHANGELOG en un fichero, y un PR de release las junta y sube la versión. `harness.js changeset init` lo prepara. El CI
que genera FARO valida, pero no publica ni despliega: eso lo decide cada proyecto.

**Avisa más que bloquea.** En local, los bloqueos al escribir y al ejecutar comandos vienen **apagados**; se encienden
con `FARO_GUARDAS=on`. Lo que sí frena es la validación: `pr crear` no abre un PR que no la pasa, salvo que pidas `--sin-validar`. Para que nadie
integre sin CI, protege `main` en tu forja.

<details><summary>Conflictos, constancia de la validación, historial de estado, Changesets y ajustes de la forja</summary>

**Constancia de la validación local.** Cada MR/PR abierto o marcado listo con `pr crear`/`pr listo` lleva un
comentario con el SHA validado en local, cada gate y su resultado, y los avisos de la subida: quien aprueba lo lee
en la petición sin repetir nada. Se apaga con `flujo.constancia_validacion: false`.

**Historial de estado (`harness.js status`).** El estado deja de depender de editar STATUS.md en cada rama:
- `faro/status/events/<fecha>-<rama>.jsonl` (versionado): un fichero por rama, solo se añaden líneas, así que dos
  peticiones nunca chocan. Quien clona el repo ve todo lo hecho sin red. Eventos: validaciones locales (SHA, gates,
  caché), peticiones abiertas y listas, notas, decisiones y bloqueos.
- Lo que pasa mientras se trabaja se apunta en el directorio de git (no ensucia el árbol). `pr crear` y `pr listo`
  lo vuelcan en un commit aparte que solo toca `faro/status/events`: la validación local sigue valiendo.
- `status.json` (en el directorio de git, fuera del árbol): instantánea derivada de los eventos, de las fases de
  STATUS.md y de la caché de la forja. `status --json` la imprime; `status --history` filtra por tarea, fecha,
  tipo o rama.
- faro/STATUS.md es la vista para personas: la prosa la escribe el agente y `status write` regenera solo el bloque
  entre `<!-- faro:auto -->` y `<!-- /faro:auto -->`.
- Proyectos ya en marcha: el primer volcado empieza con un evento `baseline` con las fases y tareas de su STATUS.md.
  Nada se renombra; `status migrate` enseña el plan para pasar a `faro/` (y `--aplicar` lo hace, en su propio PR).
- Se apaga con `status_historial: false` en la config.

**Changesets (`harness.js changeset [status|add|init]`).** El estándar de la industria para versionar, en un
monorepo o en un repo de un solo paquete: cada cambio deja en `.changeset/` un fichero con el paquete, el tipo
(patch, minor, major) y la frase del CHANGELOG, y un PR de release junta los ficheros, sube las versiones y escribe
los CHANGELOG. `changeset init --aplicar` lo prepara (config con las apps privadas versionadas) y dice qué
instalar y qué CI poner. FARO lo valida en `validate` y al abrir la petición (queda en la constancia), y cubre lo
que Changesets no mira bien: los cambios de docs y tests no piden changeset; un paquete que no existe, ignorado,
con tipo inválido o sin frase es error (el release fallaría); y avisa si el tipo queda por debajo de lo que piden
los commits, si sube un paquete que la rama no toca, si un privado no subiría o si la versión o el CHANGELOG se
tocan a mano. `changeset add --vacio` deja constancia de que el cambio no se publica.

**Ajustes de la forja (`harness.js forja ajustes [--aplicar]`).** El flujo necesita ajustes del repo que solo cambia
quien lo administra. El comando los lee y compara con los recomendados:
- GitHub: auto-merge, sugerir actualizar la rama, borrar la rama al integrar, squash.
- GitLab: pipeline obligatorio, borrar la rama al fusionar, pipelines de resultado combinado, tren de fusión y squash
  por defecto. Los que dependen del CI solo se recomiendan si hay `.gitlab-ci.yml`.

Con `--aplicar` los cambia por API y los relee, porque la forja a veces acepta un cambio y no lo guarda. Sin permiso
(admin en GitHub, Maintainer en GitLab) no falla: dice qué pedir al admin del repo, dónde está cada ajuste y por qué,
con el mensaje ya preparado. Nunca toca la protección de main, los rulesets ni los bypass.

**Conflictos de fusión.**
- Antes de validar, `pr crear` y `pr listo` comprueban la rama contra `origin/main`:
  - **Tren de fusión activo** en GitLab (*merged results pipelines* + *merge trains*): ir por detrás sin conflictos no
    para nada. El tren prueba el resultado combinado, y la petición se encola en él.
  - **Sin tren:** si el rebase es limpio y la rama aún no está publicada, el harness rebasa. Si ya está publicada,
    propone `git rebase` + `git push --force-with-lease`.
  - **Con conflictos:** da la receta de cada fichero, porque los generados se regeneran y no se resuelven a mano:
    lockfile → `pnpm install`; migraciones de drizzle → descartar la propia, rebasar, regenerar y `drizzle-kit check`;
    STATUS.md → `estado-forja --escribir`.
- `git rerere` se activa en el repo (si nadie lo ha decidido antes) para que cada resolución se recuerde.
- `STATUS.md` ya no se commitea en cada petición, porque era el fichero que más chocaba entre ramas. Se regenera
  aparte; `flujo.estado_en_pr: true` recupera el comportamiento anterior.
- `harness.js conflictos` informa de:
  - los ficheros que tocan casi todas las integraciones (barriles, `_journal.json`, lockfile, JSON de i18n) y cómo
    partirlos;
  - los ajustes de la forja (tren o cola, método de fusión; sin tren, mejor *merge commit* que fast-forward);
  - si el CI está preparado para el tren: atajos por etiqueta que no distinguen `merge_train`, `merge_group` en
    GitHub y caché remota de Turborepo firmada.

</details>

## Optimizaciones

La idea es una: **no repetir trabajo cuyo resultado ya se conoce y, ante la duda, ejecutarlo**.

### En tu máquina

| Optimización | Cómo funciona | Ajuste |
|---|---|---|
| **Solo lo afectado** | `validate --gates` corre los tests que alcanza el cambio (`--changed` en Vitest, `--changedSince` en Jest), con los que fallaron primero. En un monorepo, solo las apps tocadas | `--completo`, `--todas`, `--app <id>` |
| **Caché de validaciones** | Si el código de la app, sus dependencias internas y la configuración global no han cambiado, no se repite el gate. Solo guarda resultados en verde, van firmados y caducan a los 14 días | `--sin-cache` o `FARO_SIN_CACHE=1` |
| **Turnos para lo pesado** | Varias sesiones a la vez no saturan el equipo: como mucho 2 trabajos pesados simultáneos, con memoria mínima libre y tiempo límite. Los núcleos se reparten entre ellos | `FARO_PESADOS`, `FARO_WORKERS`, `FARO_MEM_MIN_MB` |
| **Worktrees listos** | Al crear uno, copia los ficheros locales declarados en `.worktreeinclude` e instala dependencias. Borrarlo es un renombrado; el vaciado va aparte. FARO retira solo los integrados y limpios, y le dice al orquestador cuándo repartir en subagentes y cómo integrar | `harness.js worktrees --crear <rama>` |

### En el CI

`harness.js ci` genera el pipeline de GitHub Actions o GitLab CI. Si ya tienes uno, no lo toca: te dice qué añadir.

| Optimización | Efecto |
|---|---|
| **Un pipeline por PR** | El PR se abre ya validado y listo, sin pasar por borrador |
| **Cancela lo superado** | Un commit nuevo detiene el pipeline anterior del mismo PR. En `main`, nunca |
| **Tests afectados en el PR, todos en `main`** | Si el cambio toca algo global (lockfile, configuración, migraciones), corre la suite completa |
| **Documentación, sin instalar nada** | Si solo cambian documentos, los gates salen en verde al momento, en la petición y en `main`. Si no se puede calcular el diff, corre todo |
| **Borradores sin gasto** | No consumen minutos hasta que se marcan listos |
| **Cachés y monorepo** | Dependencias por lockfile y, con Turborepo o Nx, solo los paquetes afectados |
| **Base de datos como plantilla** | Las migraciones se aplican una vez y cada test clona el resultado |
| **Tope de tiempo por job** | Un job colgado no agota la cuota |

### En el contexto del agente

| Optimización | Cómo funciona |
|---|---|
| **Presupuesto de arranque** | El resumen de sesión tiene un tope de 8.000 caracteres, repartido por prioridad. Los avisos repetidos se agrupan |
| **Solo novedades** | En cada mensaje se envía lo que ha cambiado, no el estado entero |
| **Subagentes para leer mucho** | Auditorías y revisiones leen en su propio contexto y devuelven solo la conclusión |
| **Lo pesado, en segundo plano** | El grafo se actualiza aparte y las ramas ya integradas se recuerdan |

### Entre ramas

| Optimización | Cómo funciona |
|---|---|
| **Rebase automático** | Si la rama va por detrás, el rebase es limpio y aún no está publicada, lo hace el harness |
| **Trenes de fusión** | Si GitLab los tiene activos, ir por detrás no detiene el PR: lo prueba el tren |
| **Lo generado se regenera** | Lockfiles y migraciones no se resuelven a mano: FARO da la receta de cada uno |
| **Conflictos recordados** | Activa `git rerere`, así que un conflicto resuelto no se resuelve dos veces |
| **El estado no choca** | Cada rama escribe su propio fichero de eventos |

### Lo que se ha medido

| Medida | Antes | Después |
|---|---|---|
| Arranque de sesión en este repo (3.8.14) | 10,5 s | 3,5 s |
| Texto del arranque (3.8.14) | ~6.400 caracteres | ~4.800 caracteres |
| Quitar un worktree en Windows con disco lento (3.12.2) | de 90 s a 7 min | un renombrado |

Son medidas de este repo; en el tuyo variarán.

## Cómo valida

Quien escribe el código, sea persona o agente, no decide si está bien. Lo decide una comprobación aparte, y FARO
separa siempre tres cosas: lo **comprobado**, lo **supuesto** y lo que queda **sin comprobar**.

| Pregunta | Quién responde |
|---|---|
| ¿Está bien definida la API? | `harness.js contract`: operaciones, errores, tipos y nombres del OpenAPI |
| ¿El código hace lo que dice el contrato? | `harness.js contract`: rutas que faltan o sobran |
| ¿Cuadra con la base de datos? | `harness.js contract`: tipos y campos obligatorios frente a migraciones, Prisma, Drizzle, SQLAlchemy o Django |
| ¿Rompe a quien ya la usa? | `harness.js contract`: compara con la rama principal |
| ¿Los nombres siguen el estándar? | `harness.js naming`: inglés en código y base de datos, y convenciones del esquema |
| ¿Se han aflojado los tests? | `harness.js tdd-revisar`: aserciones quitadas, tests saltados, mocks de lo probado |

Los avisos de nombres y contrato en `validate` no bloquean y solo hablan de lo que añade tu rama. Es análisis
estático: que las respuestas reales cumplan el contrato solo lo demuestra un test contra la API en marcha.

El enfoque se inspira en [rattle](https://github.com/anthropics/rattle), de Anthropic: especificaciones pequeñas y
un comprobador independiente. FARO toma la idea, no su código, y no hace demostraciones formales.

## El grafo de código y los aprendizajes

FARO construye un índice de tu repo: qué fichero importa a cuál, qué exporta cada uno, qué tablas SQL usa y qué tests
lo alcanzan. Es **local, determinista y sin modelo de IA**: lee los ficheros, no instala nada y se guarda en
`faro/.cache/`, fuera de git. Solo relee lo que ha cambiado. Analiza JavaScript, TypeScript, Python y SQL.

```mermaid
flowchart LR
  F[Código] --> G[(Grafo)]
  H[Historia de git] --> K[Candidatos]
  B[Revisiones y bugs<br/>de la forja] --> K
  T[Tus conversaciones<br/>en este repo] --> K
  K -- con tu sí --> A[Aprendizajes<br/>versionados]
  G --> Q[Impacto, tests,<br/>ciclos y código muerto]
  A --> E[Aviso antes de<br/>editar el fichero]
```

| Pregunta | Comando |
|---|---|
| ¿Dónde está lo de facturación? | `harness.js grafo contexto facturación` |
| ¿Qué puede romper mi rama? | `harness.js grafo impacto` |
| ¿Qué tests debo correr? | `harness.js grafo tests` |
| ¿Por qué este fichero es así? | `harness.js grafo porque src/pagos.ts` |
| ¿Qué hay dentro, sin leerlo entero? | `harness.js grafo esqueleto src/pagos.ts` |
| ¿Por dónde se entra y qué usa del entorno? | `harness.js grafo superficie` |
| ¿Qué parece código muerto? | `harness.js grafo legado` |
| ¿Hay ciclos o ficheros demasiado grandes? | `harness.js codigo` |

**Aprendizajes.** Lo que costó descubrir se guarda en un fichero corto dentro del repo, ligado al código que toca:
`decidido` (se eligió esto), `descartado` (se probó y no) o `cuidado` (aquí hay una trampa). Cuando el agente va a editar
ese fichero, FARO se lo recuerda **antes**, una vez por sesión. `validate` avisa si una rama reintroduce algo descartado.

- `/faro:conocer` busca candidatos al adoptar un repo y `/faro:aprender` los guarda. **Nada se guarda sin tu sí.**
- Los fragmentos con secretos se descartan, y los correos y teléfonos se enmascaran.
- Para que no lea tus conversaciones: `"grafo": { "aprender": { "conversaciones": false } }` en `faro/config.json`.

**Lo que no promete.** En [nuestro banco de pruebas](bench/grafo/RESULTADOS.md), el grafo **no ahorró tokens** al
localizar código: el agente ya lo encuentra buscando texto. Su valor está en el impacto, los tests afectados y los
aprendizajes.

## Riesgos y cumplimiento

### Riesgos del proyecto

`faro/governance/risks.md` es un registro RAID: riesgos, asunciones, impedimentos y dependencias. Es una tabla en
Markdown, así que se revisa en un PR como cualquier otro cambio.

```markdown
| ID | Riesgo | Prob | Impacto | Mitigación | Estado | Owner |
|----|--------|------|---------|------------|--------|-------|
| R1 | El proveedor retira la API v1 en marzo | alta | alto | Migrar a v2 en la fase 2 | abierto | @ana |
```

- El agente `gestor-riesgos` propone las filas y pregunta antes de escribir. **Ningún riesgo sin dueño ni respuesta.**
- Al llegar material nuevo (actas, briefs, PDF), los riesgos que contiene van al registro.
- `validate` avisa de los estados que no reconoce y de las fases estancadas.
- Los informes y la página de decisión para dirección (`/faro:onepager`) leen de aquí.

### Riesgos de la IA

Si tu proyecto usa IA, FARO lo detecta por sus dependencias y propone clasificarlo según el **Reglamento europeo de
IA** (UE 2024/1689). `/faro:cumplimiento-ia` analiza el repo, propone el nivel citando la evidencia y, tras tu
confirmación, escribe la declaración y las filas que faltan en el registro.

| Nivel declarado | Qué hace `validate` |
|---|---|
| `prohibido` | Error: no puede desplegarse en la UE |
| `alto` | Avisa de cada obligación sin cubrir en el registro (artículos 9 a 15) |
| `transparencia` | Avisa si falta en el registro la obligación del artículo 50 (informar de que hay IA) |
| `minimo` · `no-aplica` | Queda declarado |

También cubre los documentos de **ISO/IEC 42001**: evaluación de impacto y declaración de aplicabilidad. Clasificar un
sistema es una decisión humana y jurídica: FARO la prepara y la comprueba, pero no sustituye a un asesor.

### Riesgos técnicos

| Riesgo | Qué lo vigila |
|---|---|
| Un secreto publicado | Job de [gitleaks](https://github.com/gitleaks/gitleaks) en el CI generado |
| El negocio acoplado a la infraestructura | Verificación hexagonal: compara los imports reales con las capas que declara `ARCHITECTURE.md`. En un repo con deuda, solo bloquea lo **nuevo** |
| Código complejo sin tests, o duplicado | `harness.js calidad`: índice CRAP y duplicación de lo que toca la rama |
| Tests o CI debilitados para que pase | Aviso al abrir el PR |
| PR imposible de revisar | Aviso a partir de 400 líneas |
| Requisito sin demostrar | El agente `revisor-evidencia` busca el test que lo prueba |

## Comandos

En Claude Code, escribe `/faro:` para verlos todos. No hace falta memorizarlos: el agente los usa si le pides lo que
necesitas con tus palabras.

### Día a día

| Comando | Qué hace |
|---|---|
| `/faro:iniciar` | Arranca un trabajo: entrevista, brief, fuentes, riesgos y primer plan |
| `/faro:estado` | Estado ejecutivo: fases, validación, git y actividad por persona |
| `/faro:tareas` | Tus issues: el detalle de este repo y el recuento de los demás |
| `/faro:triaje` | Juzga lo que llega de fuera y publica el motivo en el issue |
| `/faro:sincronizar` | Trae lo que falta de `main` y avisa si tu rama choca |
| `/faro:pr` | Pide integrar tu rama |
| `/faro:pendientes` | Ramas sin PR y PR abiertos |
| `/faro:ramas` | Ramas vivas y muertas; limpia las muertas si lo confirmas |

### Especificaciones

| Comando | Qué hace |
|---|---|
| `/faro:cambio` | Propone un cambio: qué, por qué, requisitos y escenarios verificables |
| `/faro:revisar-spec` | Revisa la spec antes de aprobarla: APTA o NO APTA |
| `/faro:aplicar` | Implementa un cambio aprobado, tarea a tarea |
| `/faro:sync` | Lleva los requisitos a las specs vivas sin cerrar el cambio |
| `/faro:archivar` | Cierra un cambio terminado y actualiza las specs vivas |

### Código

| Comando | Qué hace |
|---|---|
| `/faro:code` | El proyecto pasa a tener código: stack, plan de tests, estructura y `ARCHITECTURE.md` |
| `/faro:tests` | Agrupa los tests por funcionalidad para correr solo los que tocan |
| `/faro:revisar-code` | Contrasta el código con la arquitectura y las specs antes del PR |
| `/faro:monorepo` | Convierte el repo en monorepo o importa otros como apps |
| `/faro:desplegar` | Prepara la infraestructura (Cloudflare, Terraform) y sus gates. No despliega |
| `/faro:observabilidad` | Lee logs y métricas de lo desplegado en Cloudflare |

### Documentos e informes

| Comando | Qué hace |
|---|---|
| `/faro:redactar` | Escribe o actualiza cualquier documento con su plantilla |
| `/faro:reportar` | Informe semanal, de cierre de fase o presentación a dirección |
| `/faro:onepager` | Una página para **dirección**: ¿qué decido? |
| `/faro:roadmap` | Hoja de ruta visual para **cliente y equipo**: ¿dónde estamos? |

### Conocimiento, gestión y plataforma

| Comando | Qué hace |
|---|---|
| `/faro:adoptar` · `/faro:conocer` · `/faro:aprender` | Traer un repo, entenderlo y guardar lo aprendido |
| `/faro:auditoria` | Auditoría de salud del repo, en segundo plano |
| `/faro:cumplimiento-ia` | Clasifica el uso de IA según el RIA e ISO/IEC 42001 |
| `/faro:cerrar-fase` | Valida que la fase esté terminada, cierra su hito y crea la etiqueta |
| `/faro:migrar-tareas` | Pasa a issues las tareas escritas a mano |
| `/faro:changelog` | Decide la versión y escribe el CHANGELOG en repos sin Changesets |
| `/faro:forja` | Peticiones, protección de ramas, releases, etiquetas y miembros |
| `/faro:renombrar` | Renombra un repo y sus referencias |

Tres más son directivas que consulta el propio agente: `/faro:documentacion` (qué documento va dónde),
`/faro:gestion-proyectos` (cómo fasear) y `/faro:delegacion` (cuándo usar subagentes).

<details><summary>Subcomandos del motor (<code>harness.js</code>)</summary>

Se ejecutan con `node "<ruta del harness que indica la sesión>" <comando>`.

| Comando | Qué hace |
|---|---|
| `validate [--gates]` | Comprueba el repo; con `--gates`, también tests, tipos y lint de lo afectado |
| `terminar [--confirmo]` | Enseña el plan para cerrar la rama y, al confirmarlo, valida y abre el PR |
| `pr crear` · `pr estado` · `pr listo` | Abre, sigue y marca lista la petición, igual en GitHub que en GitLab |
| `ci` · `ci fallos` | Genera el pipeline · clasifica un fallo y corre en local lo afectado |
| `conflictos` | Ficheros que más chocan entre ramas y cómo evitarlo |
| `issue list\|reopen\|close\|edit` · `pr close\|reopen\|comment` | Gestiona tareas y peticiones, igual en GitHub que en GitLab |
| `naming [--all]` | Nombres en español en código y base de datos, y faltas a los estándares del esquema |
| `contract` | Contrasta el OpenAPI con el código, la base de datos y la versión de la rama principal |
| `forja ajustes [--aplicar]` | Compara los ajustes del repo con los recomendados |
| `forge` · `auth` | Qué forja hay detrás del remoto · conecta con ella |
| `codigo` · `atomico` · `calidad` | Ciclos y código muerto · tamaño · complejidad y duplicación |
| `grafo …` · `aprender …` | [Grafo y aprendizajes](#el-grafo-de-código-y-los-aprendizajes) |
| `status [--history]` | Estado e historial del trabajo |

El tamaño de un fichero es una señal, no una ley: se separa por concepto. Por eso estos informes avisan y no bloquean.

</details>

<details><summary>Fases, tareas y fuentes: el formato que comprueba <code>validate</code></summary>

Cada fase se declara así, y el formato es **rígido** — lo valida el harness:

```
### Fase 1 · Mockup del informe — in_progress
Maquetar las tres pantallas con datos de ejemplo.   ← descripción: qué trae la fase
Objetivo: 2026-12-01                                 ← OBLIGATORIA en toda fase abierta
- [ ] #4 · Personalización e identidad — @usuario    ← una tarea por entregable, con su id y su dueño
```

- **`Objetivo: AAAA-MM-DD` es obligatoria** en toda fase abierta (desde 0.38.0): sin ella `validate`
  falla y el hito de la forja se queda sin vencimiento en silencio. **No es rígida en su valor** —
  se reajusta libremente si cambia el alcance, y `hito sync` actualiza el hito cuando difiere.
- **Estados**: `draft` · `backlog` · `pending` · `in_progress` · `testing` · `done`. Solo una fase
  activa a la vez (`in_progress`/`testing`).
- **`draft`** (no confundir con el `draft` de *documento*, que es otra cosa) es la fase escrita cuyo
  hito **todavía no existe** en la forja — el caso del onboarding, antes de correr `hito sync`. Ahí se
  eximen `#N` y `@usuario` porque aún no pueden existir, pero la descripción, las tareas y el
  `Objetivo:` se siguen exigiendo. Al asignar las tareas, la fase pasa a `pending`.

**Fuentes y requisitos.** Todo material que llega (transcripciones, briefs, funcionales de cliente, pdfs) entra por `faro/sources/`.
El harness detecta en cada sesión las **fuentes sin digerir** (posteriores a la última revisión del
funcional o del estado) y dirige la digestión — el agente `gestor-requisitos` la orquesta: extrae
requisitos al registro **`faro/governance/requirements.md`** (`REQ-NN` + estado `propuesto|aceptado|en-cambio|entregado|descartado`
+ `origen:` la fuente), decisiones a ADR, riesgos al RAID, y lo sustantivo abre cambio spec-driven.
`validate` bloquea el formato inválido (`[req]`) y avisa de trazabilidad (`[requisitos]`: aceptado sin
cambio/tarea que lo cubra) y de fuentes pendientes (`[digestion]`). Los binarios (pdf/docx) generan una
vez su extracto hermano `*.extracto.md` y las siguientes iteraciones leen el MD. Con fuentes históricas
y sin registro, la sesión sugiere la **digestión retrospectiva**. Las mismas señales salen como datos
en `estado-json` (bloque `senales`) y en las integraciones que lo consuman.

</details>

## Configuración

Todo es opcional. La configuración del repo vive en `faro/config.json` y viaja con él:

```json
{
  "flujo": {
    "rama_principal": "main",
    "auto_merge": true,
    "metodo_merge": "squash",
    "borrador": false,
    "constancia_validacion": true
  },
  "recursos": { "max_pesados": 1 },
  "naming": { "allow": ["factura"], "exclude": ["legacy/"] },
  "grafo": { "fondo": true, "empuje": true, "aprendizajes": true }
}
```

El repo solo puede **endurecer** los límites de recursos de tu máquina. Subirlos es decisión tuya, con las variables
`FARO_*`, que tienen prioridad.

Un repo nuevo guarda lo suyo en `faro/`: `STATUS.md`, `specs/`, `changes/`, `tasks/`, `decisions/`, `governance/` y
`sources/`. Los repos con carpetas de versiones anteriores siguen funcionando; `harness.js migrar-layout --dry-run`
enseña el plan para pasarlos al formato actual.

## Arquitectura

```mermaid
flowchart TB
  CC[Claude Code] -->|eventos| HK[Hooks]
  CC -->|/faro:*| SK[Skills]
  SK --> AG[Agentes especialistas]
  HK --> M[Motor determinista<br/>harness.js]
  SK --> M
  AG --> M
  M --> R[(Tu repo: faro/)]
  M --> X{Adaptador de forja}
  X --> GH[GitHub]
  X --> GL[GitLab]
```

| Pieza | Dónde | Qué es |
|---|---|---|
| Motor | `plugins/faro/hooks/` | Scripts de Node sin modelo de IA: los mismos datos dan el mismo resultado |
| Skills (36) | `plugins/faro/skills/` | Los flujos `/faro:*` |
| Agentes (16) | `plugins/faro/agents/` | Roles con una sola responsabilidad: revisar, auditar, redactar, gestionar riesgos… |
| Contrato | `plugins/faro/hooks/faro-schema.json` | Estados, tipos y umbrales; cada repo puede ajustar los suyos |
| Wizard | `cli/` | El paquete de npm `faro-harness` |

1. **Lo comprobable lo decide código; lo opinable, una persona.** El modelo propone y redacta. Que un requisito tenga
   test o que una capa importe lo que no debe lo comprueba el motor.
2. **La forja manda.** Issues, PR e hitos son la fuente de verdad, y el estado se deriva de ellos.
3. **Agnóstico de la forja.** El motor elige el adaptador por el remoto; las skills no conocen la API.
4. **El conocimiento vive en el repo**, en Markdown y JSON. Si dejas de usar FARO, no pierdes nada.
5. **Sin marca de nadie.** Las reglas de una organización van en la configuración de sus repos, no en el motor.
6. **Una clave documental por repo.** Los documentos se numeran `CLAVE-TIPO-NNN` leyendo ficheros locales; con una clave
   propia, dos repos no pueden emitir el mismo identificador.

## Código abierto

**Tus datos.** FARO no tiene servidor ni telemetría. El motor habla con la forja de tu repo, con tu propia credencial, y
con los registros públicos de los que se instala. Lo que lee el agente lo procesa Claude Code según tu propia cuenta.
Las credenciales se guardan en tu equipo y nunca en el repo.

**Todo a la vista.** El histórico completo es público:
[issues](https://github.com/FernandoTWE/faro-harness/issues?q=is%3Aissue),
[PR](https://github.com/FernandoTWE/faro-harness/pulls?q=is%3Apr),
[releases](https://github.com/FernandoTWE/faro-harness/releases), [CHANGELOG](CHANGELOG.md) y
[decisiones](faro/decisions/), con su porqué. También los resultados que no salieron como esperábamos, como el
[banco del grafo](bench/grafo/RESULTADOS.md).

**Participa:**

- ¿Algo falla o falta? Abre un [issue](https://github.com/FernandoTWE/faro-harness/issues/new).
- ¿Quieres programarlo? [CONTRIBUTING.md](CONTRIBUTING.md) explica cómo, del fork al PR.
- ¿Es una vulnerabilidad? No abras un issue: sigue [SECURITY.md](SECURITY.md).

**Limitaciones conocidas:**

- El wizard (`npx faro-harness`) aún crea una rama `develop` y la deja por defecto, un resto del flujo anterior. Tras
  crear o traer un repo, pon `main` como rama por defecto.
- El grafo no analiza otros lenguajes que JavaScript, TypeScript, Python y SQL.
- La interfaz y la documentación están en español.

**Próximos pasos:** alinear el wizard con el flujo sin `develop`, seguir dividiendo el motor en módulos y medir el grafo
en tareas de edición de varios ficheros.

## Desarrollo

El plugin vive en `plugins/faro/` y el wizard en `cli/`. **Versiones con Changesets**: todo cambio de
comportamiento deja un `.changeset/<rama>.md` (`node plugins/faro/hooks/harness.js changeset add` lo propone con
el tipo que piden los commits); no se toca la versión ni el `CHANGELOG.md` a mano. En `main`, el CI abre o
actualiza el PR `chore(release): version`, que sube `package.json` y `plugin.json` (`scripts/sync-version.js`)
y escribe el CHANGELOG; al fusionarlo, el CI pone el tag `v<version>` y el release. Tests: mientras trabajas, `npm run test:afectados` (solo los dominios que
tocas, deducidos de `git diff`) o `npm run test:dominio -- <nombre>`; `npm test` es la suite completa, para el CI
(corre en cada PR, no en cada iteración). Node ≥ 18.

`npm test` en local no repite lo que ya pasó: cada fichero de test que quedó en verde y cuyas entradas no han
cambiado sale como «cacheado». Entradas = lo que ese test cargó o leyó de verdad la última vez (se traza con
`test/traza-cargas.cjs`; si la traza no es fiable, el cierre estático de imports y literales), lo que no es código
(json, md, plantillas) y la infraestructura de `test/`, más node, git y las variables `FARO_*`. Solo se guarda el
verde; en CI y con `FARO_TEST_CACHE=0` está apagada; `npm test -- --sin-cache` lo ejecuta todo. Un test que depende
de algo que no se ve (red, reloj) lleva el comentario `faro:sin-cache`.

En repos sin Changesets, para no dejarse la mitad (el CHANGELOG llegó a quedarse 24 versiones atrás mientras el
manifiesto avanzaba), usa **`/faro:changelog`**: decide el salto major/minor/patch por impacto, escribe la
entrada y valida que versión, CHANGELOG y mensaje de commit digan lo mismo. Con `--check` solo
diagnostica —útil antes de abrir el PR—. Y antes de un release, `claude plugin validate ./plugins/faro`:
un `description` con `": "` sin comillas rompe el frontmatter entero y la skill carga sin metadata
(el modelo deja de saber cuándo usarla).

### Nuestro CI

[`ci.yml`](.github/workflows/ci.yml) corre en cada PR, también en los que llegan desde un fork:

| Job | Qué comprueba |
|---|---|
| `test` (Ubuntu y Windows, 4 trozos cada uno) | El plugin: en un PR, los tests afectados; en `main`, la suite completa |
| `wizard` | El paquete de npm, en Ubuntu con la versión mínima de Node y en Windows |
| `secretos` | gitleaks sobre los commits nuevos |
| `version` | Que el changeset corresponda a lo que cambia. Solo avisa |
| `release-pr` · `release` | Solo en `main`: prepara el PR de release y, al fusionarlo, publica la etiqueta y la release |

Todo corre en paralelo y un commit nuevo cancela el run anterior del PR. El código de un PR se ejecuta con un token de
solo lectura y sin secretos; únicamente los jobs de release pueden escribir, y nunca corren en un fork.

### Probar sin publicar

Prueba local sin publicar: `/plugin marketplace add <ruta-local-del-clon>` en un repo de prueba.

## Licencia

[MIT](LICENSE) © 2026 Fernando Acevedo.
