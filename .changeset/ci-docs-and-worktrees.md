---
"faro": minor
---

Los cambios solo de documentación tampoco gastan CI al integrarse en `main` (GitHub y GitLab): el CI que genera `harness.js ci` sale en verde sin instalar nada, y compara el push completo, no solo el último commit. `validate` avisa si un CI hecho a mano corre todo con un cambio de documentación o lo filtra en el disparador (`paths-ignore`, `workflow:rules:changes`), que deja la petición sin poder fusionarse.

Al abrir sesión, FARO indica cuándo repartir el trabajo en subagentes con worktree propio y cómo se integra (el detalle, en la skill `ramas`), y `harness.js worktrees` cita las carpetas de `.claude/worktrees/` que git ya no reconoce.
