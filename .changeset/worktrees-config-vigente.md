---
"faro": patch
---

La preparación de worktrees vuelve a respetar `worktrees.instalar` en los repos con el layout vigente: solo leía `.faro.json` e ignoraba `faro/config.json`.
