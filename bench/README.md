# Banco de pruebas

Aquí medimos si las ideas de FARO funcionan, antes de prometer nada en el [README](../README.md). No forma parte del
plugin ni del wizard: no se instala con ellos y no hace falta para usarlos.

## `grafo/`: ¿ahorra tokens el grafo?

Compara la misma tarea en tres situaciones («brazos»):

| Brazo | Qué recibe el agente |
|---|---|
| `frio` | Nada del grafo |
| `empuje` | FARO le enseña el contexto del grafo por su cuenta |
| `demanda` | Puede consultar el grafo, pero nadie se lo enseña |

**Resultado:** en la ronda publicada (10 tareas de localizar código, una repetición por brazo) no hubo ahorro
medible: las diferencias de coste fueron de ±2 %, dentro del ruido. Los datos y las conclusiones están en
[RESULTADOS.md](grafo/RESULTADOS.md).

| Fichero | Para qué sirve |
|---|---|
| `correr.js` | Lanza las tareas y escribe el informe |
| `banco.js` | Prepara cada ejecución y calcula las medidas |
| `comprobar.js` | Decide si la respuesta de una tarea es correcta |
| `tareas.ejemplo.json` | Plantilla para probar con tus repos |
| `tareas.faro.json` | Las tareas de la ronda publicada |

### Ejecutarlo

> **Cuesta dinero:** cada ejecución es una sesión real de Claude. El total es tareas × brazos × repeticiones, y se
> enseña antes de empezar. La ronda publicada costó 5,33 USD.

```bash
node bench/grafo/correr.js --tareas bench/grafo/tareas.ejemplo.json --solo explica-empuje --brazos frio
```

Cada ejecución trabaja en un clon desechable: tu repo no se toca. ¿Tienes una medida mejor, o que nos contradiga?
Abre un PR ([cómo contribuir](../CONTRIBUTING.md)).
