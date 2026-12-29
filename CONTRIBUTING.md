# Contribuir a FARO

FARO es código abierto con licencia [MIT](LICENSE). Se agradecen errores, propuestas y PR.

## Errores y propuestas

Abre un [issue](https://github.com/FernandoTWE/faro-harness/issues). Si es un error, incluye los pasos para
reproducirlo, lo que esperabas y lo que ocurrió, y las versiones de FARO, Claude Code, Node y tu sistema
operativo. No pegues tokens ni datos de tus repos.

## Enviar un cambio

1. Haz un fork y crea una rama `<tipo>/<N>-<slug>` desde `main`, donde `N` es el número del issue.
2. Instala las dependencias con `npm ci` y haz el cambio con su test.
3. Ejecuta `npm run test:afectados` y, si tocas `cli/`, `npm test` dentro de esa carpeta. La suite completa (`npm test`) la pasa el CI.
4. Si el cambio se publica, añade un fichero en `.changeset/` ([cómo](.changeset/README.md)). Los de
   documentación, tests o CI no lo necesitan. No edites a mano la versión del plugin ni su CHANGELOG.
5. Abre el PR contra `main` y enlaza el issue.

Abrir un PR no cambia nada en FARO hasta que se integra, y eso lo decide el responsable del repo. Si es tu primera
contribución, el CI espera a que lo apruebe. [Qué comprueba](README.md#nuestro-ci).

El plugin está en `plugins/faro/` y el wizard de npm en `cli/`. La sección
[Desarrollo](README.md#desarrollo) del README explica los tests y la publicación.
