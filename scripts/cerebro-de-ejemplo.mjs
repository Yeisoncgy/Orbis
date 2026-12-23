// La «Tienda Aurora»: un cerebro inventado de unas 100 notas para probar Orbis o tomarle fotos sin mostrar uno de verdad.
//   CEREBRO_RAIZ=/una/carpeta/aparte node scripts/cerebro-de-ejemplo.mjs
// Solo escribe donde diga CEREBRO_RAIZ: sin esa variable no hace nada, para no mezclarse con tus cerebros.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const RAIZ = process.env.CEREBRO_RAIZ;
if (!RAIZ) {
  console.error('Di dónde: CEREBRO_RAIZ=/una/carpeta/aparte node scripts/cerebro-de-ejemplo.mjs');
  process.exit(1);
}
const DIR = join(RAIZ, 'aurora');
if (existsSync(DIR)) {
  console.error(`Ya existe ${DIR}`);
  process.exit(1);
}

// tipo > título | descripción | con qué se enlaza
const NOTAS = `
contexto > Mapa del proyecto | Por dónde empezar y qué hay en cada parte de la tienda | Arquitectura general, Flujo de un pedido, Stack tecnológico, Pago, Incidente de cobros duplicados
contexto > Arquitectura general | Una web, una API y una cola de tareas sobre la misma base | Stack tecnológico, ADR-001 Un solo repositorio, ADR-002 Cola en la base, Integraciones externas
contexto > Flujo de un pedido | Del carrito a la entrega, y qué módulo manda en cada paso | Carrito, Pago, Reserva de existencias, Envíos, Webhooks, Facturación, Devoluciones, Impuestos, Arquitectura general
contexto > Stack tecnológico | TypeScript en todo, Postgres y una cola propia | ADR-001 Un solo repositorio, ADR-003 Postgres para todo
contexto > Integraciones externas | Pasarela, transportadora, correo y facturación electrónica | Pasarela de pago, Seguimiento de paquetes, Correo transaccional, Facturación
contexto > Qué vende Aurora | Lámparas y objetos de luz hechos por encargo | Catálogo, Variantes, Flujo de un pedido
contexto > Quién compra | Personas que regalan y estudios de diseño que piden por volumen | Precios por volumen, Qué vende Aurora
contexto > Ambientes | Local, pruebas y producción, cada uno con su base | Despliegue sin cortes, Datos de prueba
contexto > Metas del trimestre | Menos carritos abandonados y entregas en dos días | Carrito, Envíos, Tablero de ventas
contexto > Límites conocidos | Qué no hace la tienda y por qué | ADR-009 Sin aplicación móvil, Integraciones externas
decision > ADR-001 Un solo repositorio | Web, API y tareas juntas para cambiar todo en una sola entrega | Stack tecnológico
decision > ADR-002 Cola en la base | Las tareas van en Postgres: una pieza menos que cuidar | ADR-003 Postgres para todo, Cola de tareas
decision > ADR-003 Postgres para todo | Búsqueda, cola y datos en la misma base mientras aguante | Stack tecnológico
decision > ADR-004 Pagos idempotentes | Cada intento lleva una llave: repetirlo no vuelve a cobrar | Pago, Pasarela de pago, Idempotencia, Incidente de cobros duplicados
decision > ADR-005 Precios con impuestos incluidos | El cliente ve lo que paga, sin sorpresas al final | Impuestos, Catálogo
decision > ADR-006 Reserva antes del pago | Se aparta la pieza quince minutos mientras se paga | Reserva de existencias, Pago
decision > ADR-007 Sesiones de treinta días | Menos ingresos repetidos; se cierran todas al cambiar la contraseña | Autenticación
decision > ADR-008 Imágenes fuera del servidor | Las fotos salen de un almacén con caché y no de la API | Fotos de producto, Rendimiento de la portada
decision > ADR-009 Sin aplicación móvil | La web instalable alcanza; se revisa con más de mil pedidos al mes | Límites conocidos
decision > ADR-010 Webhooks con firma y reintentos | Se valida la firma y se descartan los repetidos | Webhooks, Idempotencia, Pasarela de pago
decision > ADR-011 Correo por una cola aparte | Si el correo falla, el pedido no se detiene | Correo transaccional, Cola de tareas
decision > ADR-012 Búsqueda dentro de la base | Texto completo de Postgres antes que otro servicio | Buscador, ADR-003 Postgres para todo
decision > ADR-013 Devolución del dinero por el mismo medio | Lo exige la pasarela y evita fraudes | Devoluciones, Pago
decision > ADR-014 Un pedido, una factura | Las entregas parciales no parten la factura | Facturación, Envíos
decision > ADR-015 Cupones no acumulables | Uno por pedido: dos juntos daban precios negativos | Cupones, Flujo de un pedido
decision > ADR-016 Transportadora única | Una sola con recogida diaria; la segunda queda de respaldo | Envíos, Seguimiento de paquetes
decision > ADR-017 Suscripciones como pedidos | Cada mes se crea un pedido normal | Suscripciones, Flujo de un pedido
decision > ADR-018 Reseñas solo de compradores | Se piden siete días después de la entrega | Reseñas, Correo transaccional
convencion > Pruebas antes de fusionar | Nada entra sin pruebas del camino feliz y del que falla | Dos revisiones en pagos, Datos de prueba
convencion > Dos revisiones en pagos | Lo que toca dinero lo miran dos personas | Pago, Equipo de pagos
convencion > Dinero en centavos | Nunca decimales: enteros y la moneda al lado | Impuestos, Pago
convencion > Fechas en hora universal | Se guardan en UTC y se muestran en la hora del cliente | Tablero de ventas
convencion > Nombres en español | Tablas y módulos en español; el código, en inglés | Arquitectura general
convencion > Errores con código | Cada error lleva un código que soporte puede buscar | Soporte, Registro de errores
convencion > Migraciones de ida y vuelta | Toda migración trae cómo deshacerla | Despliegue sin cortes
convencion > Datos de prueba | Clientes inventados, nunca copias de producción | Ambientes, Privacidad
convencion > Textos cortos | Una idea por frase en botones y avisos | Correo transaccional
convencion > Accesibilidad primero | Teclado y contraste antes que efectos | Portada
modulo > Pago | Cobra un pedido una sola vez aunque el cliente toque el botón dos veces | Pasarela de pago, ADR-004 Pagos idempotentes, Facturación, Idempotencia, Reserva de existencias
modulo > Pasarela de pago | Habla con el banco, guarda cada intento y espera su aviso | Webhooks, ADR-004 Pagos idempotentes, Pago
modulo > Webhooks | Recibe los avisos de la pasarela y de la transportadora, y descarta los repetidos | ADR-010 Webhooks con firma y reintentos, Cola de tareas
modulo > Facturación | Emite la factura electrónica y la reintenta si no hay servicio | Impuestos, Pago, ADR-014 Un pedido, una factura
modulo > Carrito | Guarda lo elegido, aplica cupones y calcula el envío | Cupones, Variantes, Envíos, Impuestos
modulo > Reserva de existencias | Aparta piezas al pagar y las suelta si el pago vence | Inventario, ADR-006 Reserva antes del pago
modulo > Inventario | Cuántas piezas hay, dónde están y cuándo reponer | Taller, Reserva de existencias
modulo > Envíos | Calcula tarifas, crea la guía y avisa la recogida | Seguimiento de paquetes, ADR-016 Transportadora única
modulo > Seguimiento de paquetes | Traduce los estados de la transportadora a los del cliente | Webhooks, Envíos
modulo > Devoluciones | Pide el motivo, genera la guía de regreso y devuelve el dinero | ADR-013 Devolución del dinero por el mismo medio, Envíos, Inventario
modulo > Suscripciones | Crea un pedido cada mes y reintenta el cobro tres veces | ADR-017 Suscripciones como pedidos, Pago, Correo transaccional
modulo > Cupones | Vigencia, usos y a qué productos aplican | ADR-015 Cupones no acumulables, Carrito
modulo > Impuestos | Tarifa según producto y ciudad | Dinero en centavos, ADR-005 Precios con impuestos incluidos
modulo > Catálogo | Productos, colecciones y qué se muestra primero | Variantes, Fotos de producto, Buscador
modulo > Variantes | Color, tamaño y tipo de bombillo, cada uno con su código | Catálogo, Inventario
modulo > Buscador | Encuentra por nombre, color y uso, y perdona errores | ADR-012 Búsqueda dentro de la base, Catálogo
modulo > Reseñas | Recoge, modera y muestra opiniones | ADR-018 Reseñas solo de compradores, Privacidad
modulo > Correo transaccional | Confirmación, guía y recordatorios | ADR-011 Correo por una cola aparte, Textos cortos
modulo > Autenticación | Ingreso con correo o con un enlace de un solo uso | ADR-007 Sesiones de treinta días, Privacidad
modulo > Cola de tareas | Corre lo que no puede hacer esperar al cliente | ADR-002 Cola en la base, Registro de errores
modulo > Portada | Lo primero que se ve: una colección y tres productos | Rendimiento de la portada, Catálogo
modulo > Fotos de producto | Tamaños, recortes y fondo parejo | ADR-008 Imágenes fuera del servidor
modulo > Precios por volumen | Descuentos desde diez piezas para estudios | Carrito, Quién compra
modulo > Tablero de ventas | Pedidos, ingresos y lo que está por salir | Metas del trimestre, Fechas en hora universal
modulo > Taller | Qué fabricar hoy y con qué materiales | Inventario, Flujo de un pedido
modulo > Soporte | Busca un pedido y permite corregirlo sin tocar la base | Errores con código, Devoluciones
modulo > Privacidad | Qué datos se guardan, por cuánto tiempo y cómo se borran | Autenticación
modulo > Registro de errores | Junta los errores iguales y avisa si crecen | Errores con código
modulo > Despliegue sin cortes | Sube la versión nueva al lado y cambia cuando responde | Migraciones de ida y vuelta, Ambientes
modulo > Mapa de sitio | Lo que leen los buscadores, al día con el catálogo | Catálogo, Portada
modulo > Lista de deseos | Guarda para después y avisa si baja el precio | Catálogo, Correo transaccional
modulo > Tarjetas de regalo | Un código con saldo que se gasta por partes | Pago, Cupones
estado > Incidente de cobros duplicados | Once clientes pagaron dos veces; se devolvió el dinero y no volvió a pasar | Pago, Pasarela de pago, ADR-004 Pagos idempotentes, Webhooks
estado > Rendimiento de la portada | De cuatro segundos a uno y medio después de mover las fotos | ADR-008 Imágenes fuera del servidor, Portada
estado > En qué va la facturación electrónica | Falta la nota crédito; lo demás ya sale solo | Facturación, Devoluciones
estado > Versión 2.4 publicada | Lista de deseos y tarjetas de regalo | Lista de deseos, Tarjetas de regalo
estado > Pendientes de envíos | Recogida los sábados y tarifa para islas | Envíos, ADR-016 Transportadora única
estado > Migración del catálogo viejo | Trescientos productos pasados; quedan las fichas técnicas | Catálogo, Fotos de producto
estado > Prueba de carga de noviembre | Aguanta seiscientos pedidos por hora | Cola de tareas, Pago
estado > Caída del correo del 3 de octubre | Los avisos salieron tarde y ningún pedido se perdió | Correo transaccional, ADR-011 Correo por una cola aparte
estado > Auditoría de accesibilidad | Dos botones sin nombre y un contraste bajo, corregidos | Accesibilidad primero, Portada
estado > Plan para diciembre | Congelar cambios desde el día 10 | Despliegue sin cortes, Metas del trimestre
estado > Encuesta a compradores | Lo que más piden es saber cuándo llega | Seguimiento de paquetes, Quién compra
estado > Costos de la nube | Bajaron un tercio al mover las fotos | ADR-008 Imágenes fuera del servidor
estado > Suscripciones en prueba | Veinte clientes; dos cobros fallidos bien resueltos | Suscripciones, Pago
estado > Envío gratis de temporada | Desde cien mil pesos hasta enero | Envíos, Tarifa plana
estado > Reseñas por moderar | Se revisan los lunes; quedan ocho | Reseñas, Soporte
glosario > Idempotencia | Repetir la misma orden da el mismo resultado | ADR-004 Pagos idempotentes
glosario > Guía | El número con el que la transportadora sigue un paquete | Seguimiento de paquetes
glosario > Nota crédito | El documento que anula una factura, toda o en parte | Facturación
glosario > Carrito abandonado | El que lleva un día quieto y tenía correo | Carrito
glosario > Código de variante | Cómo se nombra cada pieza que se puede vender | Variantes
glosario > Pago vencido | Un intento que nadie terminó en quince minutos | Reserva de existencias
glosario > Colección | Un grupo de productos con una misma idea | Catálogo
glosario > Reposición | Volver a fabricar cuando quedan menos de cinco | Inventario, Taller
glosario > Cobro fallido | El banco dijo que no; se reintenta en tres días | Suscripciones, Pasarela de pago
glosario > Tarifa plana | El mismo envío para todo el país desde cierto valor | Envíos
persona > Equipo de pagos | Quién aprueba lo que toca dinero | Pago, Dos revisiones en pagos
persona > Equipo de taller | Fabrica por encargo y define los tiempos | Taller, Inventario
persona > Equipo de soporte | Contesta de lunes a sábado | Soporte, Devoluciones
persona > La dueña | Decide colecciones y precios | Qué vende Aurora, Metas del trimestre
persona > La fotógrafa | Entrega las fotos con fondo parejo | Fotos de producto
persona > La contadora | Revisa la facturación cada mes | Facturación, Impuestos
`
  .trim()
  .split('\n')
  .map((l) => {
    const [, tipo, titulo, descripcion, enlaces] = /^(\w+) > (.+?) \| (.+?) \| (.+)$/.exec(l);
    return { tipo, titulo, descripcion, enlaces };
  });

const idDe = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const titulos = NOTAS.map((n) => n.titulo).sort((a, b) => b.length - a.length);
const dia = (atras) => new Date(Date.now() - atras * 864e5).toISOString().slice(0, 10);
// para que «Por decidir» traiga algo: dos que se contradicen y una vencida
const EXTRAS = { 'Envío gratis de temporada': 'contradice: [tarifa-plana]\n', 'Plan para diciembre': `valido_hasta: ${dia(4)}\n` };
const FRASES = ['Ver también', 'Va de la mano con', 'Depende de', 'Nace de'];

mkdirSync(join(DIR, 'notas'), { recursive: true });
writeFileSync(join(DIR, 'cerebro.json'), `${JSON.stringify({ nombre: 'aurora', descripcion: 'Tienda Aurora: una tienda de lámparas inventada, de ejemplo', creado: dia(60) }, null, 2)}\n`);
NOTAS.forEach((n, i) => {
  // los títulos pueden llevar comas («Un pedido, una factura»): se van sacando del más largo al más corto
  let resto = n.enlaces;
  const ids = [];
  for (const t of titulos) if (resto.includes(t)) { ids.push([n.enlaces.indexOf(t), idDe(t)]); resto = resto.replace(t, ''); }
  if (resto.replace(/[, ]/g, '')) throw new Error(`«${n.titulo}» se enlaza con algo que no existe: ${resto}`);
  const lista = ids.sort((a, b) => a[0] - b[0]).map(([, id], j) => `${FRASES[(i + j) % FRASES.length]} [[${id}]].`).join(' ');
  const fecha = dia(3 + ((i * 7) % 50));
  writeFileSync(join(DIR, 'notas', `${idDe(n.titulo)}.md`), `---\ntitulo: ${JSON.stringify(n.titulo)}\ntipo: ${n.tipo}\ndescripcion: ${JSON.stringify(n.descripcion)}\ntags: [${n.tipo === 'modulo' ? 'tienda' : 'general'}]\nestado: consolidada\ncreado: ${fecha}\nactualizado: ${fecha}\n${EXTRAS[n.titulo] ?? ''}---\n${n.descripcion}.\n\n${lista}\n`);
});
console.log(`«aurora», con ${NOTAS.length} notas, en ${DIR}`);
