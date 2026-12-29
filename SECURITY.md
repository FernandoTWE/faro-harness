# Seguridad

## Avisar de una vulnerabilidad

No abras un issue público. Usa el [aviso privado de GitHub](https://github.com/FernandoTWE/faro-harness/security/advisories/new)
e incluye la versión de FARO, los pasos para reproducirla y su impacto. No pegues tokens ni datos reales.

## Versiones con soporte

Solo la última versión publicada del plugin y del wizard `faro-harness` recibe correcciones.

## Qué nos interesa

- Fuga de credenciales, o envío de un token a un servidor no declarado.
- Ejecución de comandos a partir del contenido de un repo, un issue o un PR.
- Escritura fuera del repo, por ejemplo a través de enlaces simbólicos.
- Formas de saltarse la validación o de falsificar la caché de resultados.
