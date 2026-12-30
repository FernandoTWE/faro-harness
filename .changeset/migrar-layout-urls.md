---
"faro": patch
---

`harness.js migrar-layout` ya no estropea lo que va entre comillas invertidas y no es una ruta de FARO: `https://…` pasaba a `https:/…`, y se reescribían las rutas con `..`, con `//` o con barras invertidas. Si migraste con una versión anterior, busca `https:/` con una sola barra en tus `.md`.
