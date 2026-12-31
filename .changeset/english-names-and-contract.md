---
"faro": minor
---

Nombres en inglés y contrato de API, comprobados. `harness.js naming` detecta nombres en español en código, tablas y columnas, y faltas a los estándares del esquema (snake_case, plural, claves foráneas, fechas, palabras reservadas). `harness.js contract` contrasta el OpenAPI con el código, con la base de datos y con la rama principal, y separa lo comprobado de lo supuesto. `validate` avisa solo de lo que añade la rama, sin bloquear.
