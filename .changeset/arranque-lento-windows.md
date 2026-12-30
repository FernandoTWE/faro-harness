---
"faro": patch
---

El arranque de sesión ya no se queda minutos bloqueado en Windows en repos con muchos documentos, ramas o worktrees: pide las fechas por lotes, no compara ramas que no va a mostrar, no analiza las copias de `.claude/worktrees/` y tiene un tope de 60 segundos.
