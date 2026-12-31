// lib/english-naming.js — nombres en INGLES en el codigo y en la base de datos, y estandares de esquema.
//
// Mezclar idiomas en los identificadores sale caro: `getUsuario` y `getUser` conviven, se busca uno y no
// se encuentra el otro, y nadie de fuera puede leerlo. En la base de datos es peor, porque un nombre se
// queda para siempre (renombrarlo exige migracion).
//
// Diccionario CONSERVADOR a proposito: solo palabras que no existen en ingles. `red`, `final`, `actual`,
// `anterior`, `conductor` o `cargo` no se avisan: una regla que se equivoca se aprende a ignorar. Lo que
// no se puede traducir (DNI, NIF, CUPS…) no esta; lo demas se exceptua en faro/config.json (naming.allow).
//
// Logica PURA: recibe textos y devuelve hallazgos. Lo que lee git y disco es lib/naming-cli.js.
'use strict';

const { snake } = require('./db-schema.js');

const DICTIONARY = Object.fromEntries(`
usuario user|cliente customer|nombre name|apellido last_name|correo email|telefono phone|direccion address|ciudad city
pais country|provincia province|calle street|contrasena password|clave key|fecha date|hora hour|semana week|numero number
cantidad quantity|precio price|importe amount|saldo balance|descuento discount|impuesto tax|factura invoice|pedido order
producto product|servicio service|proveedor supplier|empresa company|empleado employee|categoria category|descripcion description
titulo title|imagen image|archivo file|fichero file|carpeta folder|pagina page|mensaje message|respuesta response|peticion request
solicitud request|resultado result|cuenta account|sesion session|tarea task|proyecto project|equipo team|miembro member
reunion meeting|informe report|documento document|cobro charge|pago payment|envio shipment|compra purchase|venta sale
tienda store|almacen warehouse|inventario inventory|cita appointment|paciente patient|medico doctor|alumno student|profesor teacher
curso course|vehiculo vehicle|contrato contract|campo field|fila row|columna column|tabla table|clase class|ruta path|puerto port
servidor server|cadena string|entero integer|vacio empty|lleno full|caso case|texto text|codigo code|comentario comment|etiqueta label
permiso permission|rol role|idioma language|moneda currency|cambio change|visita visit|reserva booking|habitacion room|oferta offer
cupon coupon|tarjeta card|banco bank|estado status|tipo type|valor value|lista list|modelo model|marca brand|lugar place
inicio start|siguiente next|primero first|ultimo last|cada each|desde from|hasta until|entre between|mientras while
activo active|inactivo inactive|nuevo new|nueva new|viejo old|pendiente pending|aprobado approved|rechazado rejected
cancelado canceled|terminado finished|enviado sent|recibido received|pagado paid|eliminado deleted|borrado deleted|creado created
actualizado updated|modificado modified|validado validated|cerrado closed|abierto open|bloqueado blocked|seleccionado selected
crear create|obtener get|guardar save|borrar delete|eliminar delete|actualizar update|buscar search|listar list|enviar send
recibir receive|leer read|escribir write|cargar load|descargar download|subir upload|mostrar show|ocultar hide|validar validate
comprobar check|calcular calculate|generar generate|procesar process|convertir convert|agregar add|anadir add|quitar remove
editar edit|abrir open|cerrar close|iniciar start|terminar finish|registrar register|consultar query|filtrar filter|ordenar sort
contar count|sumar add|pagar pay|cobrar charge|comprar buy|vender sell|asignar assign|notificar notify|exportar export
importar import|configurar configure|ejecutar run|esperar wait|devolver return|cambiar change|copiar copy
renombrar rename|aplicar apply|pedir request|elegir choose|preguntar ask|avisar warn|responder reply|autorizar authorize
aviso notice|alerta alert|ayuda help|boton button|ventana window|pantalla screen|formulario form|entrada input
salida output|busqueda search|filtro filter|carrito cart|gasto expense|ingreso income|presupuesto budget
ganancia profit|deuda debt|cuota fee|tarifa rate|horario schedule|calendario calendar|evento event|invitado guest|dueno owner
propietario owner|grupo group|departamento department|puesto position|sueldo salary|nomina payroll|contacto contact
sucursal branch|oficina office|edificio building|piso floor|zona zone|ubicacion location|comunidad community|pregunta question
encuesta survey|puntuacion score|calificacion rating|nivel level|progreso progress|objetivo goal|tamano size
altura height|ancho width|peso weight|longitud length|suma sum|promedio average|maximo max|minimo min|porcentaje percentage
llave key|enlace link|adjunto attachment|firma signature|plantilla template|registro record|historial history|bitacora log
fallo failure|exito success|intento attempt|cola queue|trabajo job|nodo node|arbol tree|padre parent|hijo child|hija child
hermano sibling|vecino neighbor|camino path|origen source|destino destination|fuente source|motivo reason|razon reason
observacion note|observaciones notes|notas notes|publicado published|borrador draft|habilitado enabled
deshabilitado disabled|obligatorio required|requerido required|duracion duration|vencimiento expiration|caducidad expiration
nacimiento birth|edad age|genero gender|sexo sex|foto photo|juego game|jugador player|partido match|puntos points|premio prize
creacion creation|actualizacion update|validacion validation|configuracion configuration|informacion information|operacion operation
conexion connection|cancelacion cancellation|notificacion notification|autorizacion authorization|facturacion billing|prioridad priority
actividad activity|unidad unit|seguridad security|cierre closing|completo full
`.trim().split(/[|\n]/).map((pair) => pair.trim().split(' ')).filter(([es]) => !es.includes('_')));

// Terminaciones que solo tiene el espanol: cubren lo que el diccionario no trae (sin traduccion propuesta).
const SPANISH_ENDING = /^(?=.{6,})\w+(?:cion|ciones|idad|idades|miento|mientos|adores|edores)$/;
// Coinciden con una palabra inglesa aunque el diccionario las derive (rol → roles).
const ALSO_ENGLISH = new Set(['roles']);
const fold = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** Palabras de un identificador: camelCase, PascalCase, snake_case, kebab-case y siglas. */
const splitWords = (id) => String(id)
  .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2').replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, '$1 $2')
  .split(/[^\p{L}]+/u).filter(Boolean);

function translate(word) {
  const w = fold(word).toLowerCase();
  const own = (k) => (Object.prototype.hasOwnProperty.call(DICTIONARY, k) ? DICTIONARY[k] : null);
  if (ALSO_ENGLISH.has(w)) return null;
  if (own(w)) return { es: w, en: own(w) };
  const plural = (en) => (/(s|x|ch|sh)$/.test(en) ? `${en}es` : /[^aeiou]y$/.test(en) ? `${en.slice(0, -1)}ies` : `${en}s`);
  for (const cut of [1, 2]) {
    const stem = w.slice(0, -cut);
    if (w.endsWith(cut === 1 ? 's' : 'es') && stem.length > 2 && own(stem)) return { es: w, en: plural(own(stem)) };
  }
  if (w.endsWith('ces') && own(`${w.slice(0, -3)}z`)) return { es: w, en: plural(own(`${w.slice(0, -3)}z`)) };
  return SPANISH_ENDING.test(w) ? { es: w, en: null } : null;
}

const CONNECTOR = new Set(['de', 'del', 'la', 'el', 'los', 'las']);
const VERB = /(?:ar|er|ir)$/;
// Traduccion del identificador con su mismo estilo de escritura y en el orden del ingles: en espanol el
// nucleo va delante (fecha_pago, usuario_activo) y en ingles detras (payment_date, active_user).
function rebuild(id, words) {
  const all = splitWords(id);
  const isSpanish = (w) => words.some((x) => x.word === w);
  let kept = all.filter((w) => !CONNECTOR.has(w.toLowerCase()));
  if (kept[0].toLowerCase() === 'id' && kept.length > 1) kept = [...kept.slice(1), kept[0]];
  else if (kept.every(isSpanish)) kept = VERB.test(kept[0].toLowerCase()) && kept.length > 1 ? [kept[0], ...kept.slice(1).reverse()] : [...kept].reverse();
  const out = kept.map((w) => (words.find((x) => x.word === w) || { en: w }).en.split('_')).flat();
  if (id.includes('_') || /^[^\p{Lu}]+$/u.test(id) && all.length === 1) {
    const s = out.join('_').toLowerCase();
    return id === id.toUpperCase() ? s.toUpperCase() : s;
  }
  if (id.includes('-')) return out.join('-').toLowerCase();
  const pascal = out.map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join('');
  return /^\p{Lu}/u.test(id) ? pascal : pascal[0].toLowerCase() + pascal.slice(1);
}

/**
 * null si el nombre es correcto; si no { name, words, suggestion }. `suggestion` es palabra por palabra
 * (el orden puede no ser el natural en ingles) y es null cuando alguna palabra no tiene traduccion segura.
 * allow: palabras o identificadores enteros que el repo acepta (sin mayusculas ni tildes).
 */
function spanishName(id, allow = new Set()) {
  if (allow.has(fold(id).toLowerCase())) return null;
  const words = splitWords(id).filter((w) => !allow.has(fold(w).toLowerCase()))
    .map((word) => ({ word, ...(translate(word) || (fold(word) !== word ? { es: word, en: null } : {})) })).filter((w) => w.es);
  if (!words.length) return null;
  return { name: id, words: words.map((w) => w.es), suggestion: words.every((w) => w.en) ? rebuild(id, words) : null };
}

// --- identificadores declarados en el codigo ---------------------------------
const CODE = /\.(?:[cm]?[jt]sx?|py|go|java|kt|cs|php|rb|rs)$/i;
const isJs = (rel) => /\.[cm]?[jt]sx?$/i.test(rel);

/** El codigo sin cadenas, comentarios ni expresiones regulares, con los mismos saltos de linea. */
function stripCode(text, rel) {
  const hash = /\.(py|rb|php)$/i.test(rel);
  const js = isJs(rel);
  const out = text.split('');
  const wipe = (a, b) => { for (let i = a; i < b && i < out.length; i++) if (out[i] !== '\n') out[i] = ' '; };
  let last = '';                                            // ultimo caracter con significado
  const depth = [];                                         // llaves abiertas dentro de cada ${ } de plantilla
  const template = (i) => {                                 // desde dentro de la plantilla hasta ` o ${
    let j = i;
    while (j < text.length && text[j] !== '`' && !(text[j] === '$' && text[j + 1] === '{')) j += text[j] === '\\' ? 2 : 1;
    wipe(i, j);
    if (text[j] === '$') { wipe(j, j + 2); depth.push(0); return j + 1; }
    wipe(j, j + 1);
    return j;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const two = text.slice(i, i + 2);
    if ((!/\.(py|rb)$/i.test(rel) && two === '//') || (hash && c === '#')) { const e = text.indexOf('\n', i); const end = e < 0 ? text.length : e; wipe(i, end); i = end - 1; continue; }
    if (two === '/*' && !/\.(py|rb)$/i.test(rel)) { const e = text.indexOf('*/', i + 2); const end = e < 0 ? text.length : e + 2; wipe(i, end); i = end - 1; continue; }
    const triple = text.slice(i, i + 3);
    if (/\.py$/i.test(rel) && (triple === '"""' || triple === "'''")) { const e = text.indexOf(triple, i + 3); const end = e < 0 ? text.length : e + 3; wipe(i, end); i = end - 1; last = '"'; continue; }
    if (c === '`' && js) { wipe(i, i + 1); i = template(i + 1); last = '"'; continue; }
    if (js && depth.length && c === '{') depth[depth.length - 1]++;
    if (js && depth.length && c === '}') {
      if (depth[depth.length - 1] === 0) { depth.pop(); wipe(i, i + 1); i = template(i + 1); last = '"'; continue; }
      depth[depth.length - 1]--;
    }
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < text.length && text[j] !== c && (text[j] !== '\n' || c === '`')) j += text[j] === '\\' ? 2 : 1;
      wipe(i, j + 1); i = j; last = '"'; continue;
    }
    if (js && c === '/' && (!last || '(,=:[!&|?{};+>\n'.includes(last) || /\breturn\s*$/.test(text.slice(Math.max(0, i - 10), i)))) {
      const m = /^\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+\/[a-z]*/.exec(text.slice(i, i + 2000));
      if (m) { wipe(i, i + m[0].length); i += m[0].length - 1; last = '"'; continue; }
    }
    if (/\S/.test(c)) last = c;
  }
  return out.join('');
}

const NAME = '[\\p{L}_$][\\p{L}\\p{N}_$]*';
const PATTERNS = [
  [/./, new RegExp(`\\b(?:const|let|var|val|function\\*?|class|interface|type|enum|struct|trait|record|def|func|fn|fun|namespace)\\s+(?:\\([^)]*\\)\\s*)?(?:self\\.)?(${NAME})`, 'gu')],
  [/\.[cm]?[jt]sx?$/i, new RegExp(`^[ \\t]*(?:(?:public|private|protected|static|readonly|async|override|abstract|get|set|declare)\\s+)*#?(${NAME})[?!]?[ \\t]*(?::|\\([^()]*\\)[ \\t]*(?::[^={;\\n]+)?\\{)`, 'gmu')],
  [/\.[cm]?[jt]sx?$/i, new RegExp(`[{,][ \\t]*(${NAME})\\??[ \\t]*:`, 'gu')],
  [/\.(py|rb)$/i, new RegExp(`^[ \\t]*(?:self\\.|@)?(${NAME})[ \\t]*(?::[^=\\n]+)?=(?![=~>])`, 'gmu')],
  [/\.py$/i, new RegExp(`^[ \\t]+(${NAME})[ \\t]*:[ \\t]*[\\p{Lu}a-z][^=\\n]*$`, 'gmu')],
  [/\.go$/i, new RegExp(`(${NAME})[ \\t]*:=`, 'gu')],
  [/\.php$/i, new RegExp(`\\$(${NAME})[ \\t]*=(?!=)`, 'gu')],
  [/\.(java|cs)$/i, new RegExp(`\\b(?:String|string|int|long|double|float|boolean|bool|char|decimal|void|\\p{Lu}[\\p{L}\\p{N}_]*(?:<[^>\\n]*>)?(?:\\[\\])?)[ \\t]+(${NAME})[ \\t]*[=;,()]`, 'gu')],
];
// Listas de parametros: la funcion, la flecha y el def.
const PARAMS = [/\bfunction\b[^(\n]*\(([^()]*)\)/g, /\bdef\s+\w+\s*\(([^()]*)\)/g, /\(([^()]*)\)\s*(?::[^=\n{]+)?=>/g, /(?:^|[=(,:\s])([\p{L}_$][\p{L}\p{N}_$]*)\s*=>/gu];

/** Nombres que el fichero DECLARA (no los que usa): [{ name, line }], el primero de cada uno. */
function declaredNames(text, rel) {
  if (!CODE.test(rel)) return [];
  const code = stripCode(text, rel);
  const found = new Map();
  const add = (name, index) => { if (name && (!found.has(name) || found.get(name) > index)) found.set(name, index); };
  for (const [ext, re] of PATTERNS) if (ext.test(rel)) for (const m of code.matchAll(re)) add(m[1], m.index + m[0].indexOf(m[1]));
  if (isJs(rel) || /\.py$/i.test(rel)) {
    for (const re of PARAMS) for (const m of code.matchAll(re)) {
      for (const part of m[1].split(/[,{}[\]]/)) { const n = /^[\s.*]*([\p{L}_$][\p{L}\p{N}_$]*)/u.exec(part); if (n) add(n[1], m.index + Math.max(0, m[0].indexOf(n[1]))); }
    }
  }
  const starts = [0];
  for (let i = 0; i < code.length; i++) if (code[i] === '\n') starts.push(i + 1);
  const lineOf = (index) => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= index) lo = mid; else hi = mid - 1; } return lo + 1; };
  return [...found].map(([name, index]) => ({ name, line: lineOf(index) })).sort((a, b) => a.line - b.line);
}

/** Identificadores del codigo con palabras en espanol. */
const checkCode = (rel, text, allow) => declaredNames(text, rel)
  .map(({ name, line }) => { const f = spanishName(name, allow); return f && { rule: 'english', kind: 'code', rel, line, ...f }; }).filter(Boolean);

// --- base de datos -----------------------------------------------------------
const SNAKE = /^_?[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;
// Palabras reservadas de SQL que obligan a entrecomillar siempre el nombre.
const RESERVED = new Set(['user', 'order', 'group', 'table', 'select', 'where', 'from', 'column', 'index', 'default', 'check', 'primary', 'references', 'grant', 'limit', 'offset', 'end', 'all', 'case', 'desc', 'asc', 'constraint']);
const isPlural = (name) => { const w = name.toLowerCase().split('_').pop(); return /(?:[^su]s|ses|xes|ches|shes|ies)$/.test(w) || ['people', 'children', 'data', 'media', 'news'].includes(w); };
const AUDIT = { created: 'created_at', creation_date: 'created_at', date_created: 'created_at', created_date: 'created_at', created_on: 'created_at', updated: 'updated_at', date_updated: 'updated_at', updated_date: 'updated_at', modified_date: 'updated_at', updated_on: 'updated_at' };

/** Nombres y convenciones de las tablas. Cada hallazgo dice la regla, donde y, si se puede, el nombre propuesto. */
function checkTables(tables, allow = new Set()) {
  const out = [];
  const push = (rule, kind, at, name, detail, suggestion = null) => out.push({ rule, kind, rel: at.rel, line: at.line, name, detail, suggestion });
  // Prisma usa PascalCase/camelCase en sus modelos: el estilo de la base de datos solo se exige a lo que mapea.
  const styled = (t, x) => t.source !== 'prisma' || x.mapped;
  const plural = tables.filter((t) => styled(t, t) && isPlural(t.name)).length;
  const counted = tables.filter((t) => styled(t, t));
  for (const t of tables) {
    const name = (x, kind, label) => {
      const es = spanishName(x.name, allow);
      if (es) push('english', kind, x, label, `en español: ${es.words.join(', ')}`, es.suggestion);
      if (styled(t, x) && !SNAKE.test(x.name) && !(kind === 'column' && AUDIT[snake(x.name)])) push('snake-case', kind, x, label, 'usa snake_case en minúsculas y sin tildes', es ? null : snake(fold(x.name)));
      return es;
    };
    const es = name(t, 'table', t.name);
    if (!es && styled(t, t) && t.source !== 'django') {
      if (RESERVED.has(t.name.toLowerCase())) push('reserved-word', 'table', t, t.name, 'es palabra reservada de SQL: hay que entrecomillarla siempre');
      // Mayoria clara (al menos 3 tablas y mas del doble): si no, no hay convencion que proteger.
      const same = isPlural(t.name) ? plural : counted.length - plural;
      if (counted.length >= 4 && counted.length - same > same * 2) push('plural', 'table', t, t.name, `rompe la convención del esquema: la mayoría de las tablas están en ${isPlural(t.name) ? 'singular' : 'plural'}`);
    }
    for (const c of t.columns) {
      const label = `${t.name}.${c.name}`;
      const cEs = name(c, 'column', label);
      if (cEs || !styled(t, c)) continue;
      if (c.references && c.name.toLowerCase() !== 'id' && !/_(id|uuid|code|key|by)$/i.test(c.name)) push('foreign-key', 'column', c, label, 'es clave foránea: termina en _id', `${snake(c.name).replace(/_?id$/, '')}_id`);
      const audit = AUDIT[snake(c.name)];
      if (audit && (/date|time/.test(c.type) || !SNAKE.test(c.name))) push('timestamps', 'column', c, label, 'usa el nombre habitual de la marca de tiempo', audit);
    }
  }
  return out;
}

module.exports = { DICTIONARY, CODE, splitWords, spanishName, stripCode, declaredNames, checkCode, checkTables, fold, SNAKE };
