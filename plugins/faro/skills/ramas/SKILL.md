---
description: "Úsala cuando se acumulen ramas y no sepas cuáles están integradas — distingue muertas (aunque fuera squash) de vivas y borra solo las muertas, con tu confirmación."
---

Normaliza las ramas del repo con `node "${CLAUDE_PLUGIN_ROOT}/hooks/harness.js" ramas` (petición del usuario: $ARGUMENTS).

Por defecto **solo informa** (read-only): ejecuta `node "${CLAUDE_PLUGIN_ROOT}/hooks/harness.js" ramas` y presenta el resultado — **☠ MUERTAS** (integradas en `main`, incluye squash/rebase con el contenido ya en base) vs **● VIVAS** (trabajo NO integrado, con aviso de *posible abandono* si llevan mucho sin tocar). Protege SIEMPRE la rama actual, `main`/`master` y las ramas protegidas que declare el repo.

Si el usuario pide **limpiar / purgar**:
- Muestra primero el informe y **pide confirmación** (se van a borrar ramas locales).
- Con el OK, ejecuta `node "${CLAUDE_PLUGIN_ROOT}/hooks/harness.js" ramas --purge` (añade `--remotes` si quiere podar también `origin`). Borra SOLO las muertas; **las vivas NUNCA se tocan**.
- No borres ramas a mano: deja que el script decida (`-d` para mergeadas, `-D` solo para las squash ya integradas). Ajusta el umbral de abandono con `--stale <dias>` si lo pide.

**Worktrees de agentes.** Las ramas no son lo único que se acumula: los agentes aislados dejan worktrees en `.claude/worktrees/`. FARO ya borra solo los limpios e integrados al arrancar la sesión y al terminar cada agente; para verlos o forzar el barrido ejecuta `node "${CLAUDE_PLUGIN_ROOT}/hooks/harness.js" worktrees` (lista) o `... worktrees --limpiar` (borra solo los **limpios con su rama integrada**; un worktree con cambios sin guardar o rama sin integrar NUNCA se borra: se cita por nombre y decide el usuario). Hazlo antes de `--purge`: al quitar el worktree, su rama pasa a poder borrarse como muerta.

**Orquestar subagentes en paralelo.** Compensa con 2 o más tareas independientes que escriben código; para leer o para tareas que tocan los mismos ficheros, no: el conflicto cuesta más que lo que se gana.

1. **Repartir.** Un subagente por tarea con `isolation: "worktree"`. En su encargo van los ficheros que le tocan, la comprobación que debe pasar y que termine con commit en su rama, sin push, sin petición y sin tocar `main`. Haz commit de lo que deba ver antes de lanzarlo: un worktree no incluye lo que tengas sin guardar. Pídele que compruebe que su rama contiene ese commit.
2. **Integrar.** Lo hace el orquestador, nunca el subagente:

   | Caso | Cómo llega a `main` |
   |---|---|
   | Partes de un mismo cambio | `git merge <rama>` de cada una en la rama del orquestador, de una en una; pruebas del conjunto y UNA petición (`pr crear`). Un solo CI |
   | Cambios independientes, cada uno con su tarea | Una petición por rama, con su CI. Si una falla, las demás siguen |

3. **Revisar.** Lee el diff de cada rama antes de juntarla: el resumen del subagente dice lo que quiso hacer, no lo que hizo. Tras juntar, prueba el conjunto: dos ramas verdes por separado pueden fallar juntas.
4. **Recoger.** Integrada la rama en `main`, FARO borra el worktree y la rama. `harness.js worktrees` dice qué queda y por qué, incluidas las carpetas que git ya no reconoce (no las borra: compruébalas antes).

**Crear y preparar worktrees.** `... worktrees --crear <rama> [--base <ref>]` crea `.claude/worktrees/<rama>` y lo prepara. `... worktrees --preparar [ruta]` prepara uno creado por otra herramienta o a mano. Preparar es copiar del checkout principal los ignorados declarados en `.worktreeinclude` (`.env`, `.dev.vars`…; el mismo formato que Claude Code, sin pisar nada y nunca `node_modules`) e instalar con el gestor del lockfile (`pnpm install --frozen-lockfile`, `npm ci`…; `worktrees.instalar` en `.faro.json` lo sustituye, o `false` lo desactiva). `... worktrees --orca` deja el mismo script en el repo, `scripts/preparar-worktree.cjs` (sin dependencias), y lo engancha a `orca.yaml` (`scripts.setup`) sin pisar un setup existente: así un worktree de Orca, Conductor o hecho a mano queda igual que uno de FARO. Si el repo usa npm, sugiere pnpm: con varios worktrees instala y se borra casi al instante.

Con el auto-merge las ramas entran solas en `main` vía squash: por eso se acumulan muertas aunque nadie las borre a mano, y esta skill es su sitio. Presenta: cuántas muertas se borraron, qué vivas se mantienen (y si alguna lleva demasiado sin actividad → decisión del usuario), y si podaste remotas.
