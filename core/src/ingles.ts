// Buscar en inglés sobre notas en español. Un agente a veces le escribe el encargo a su ayudante en inglés, y ninguna
// palabra coincidía con la nota que hacía falta. Aquí se reconoce el idioma y cada palabra se busca también como se dice en
// español. Es un diccionario corto y unas reglas para las que se parecen («migration», «migración»): nada sale del equipo.
//
// No van las que se escriben igual en los dos idiomas (error, control, plan): esas ya coinciden solas, y una como «red» o
// «actual» quiere decir otra cosa. Las que aquí se usan tal cual (backup, link, hook) se repiten entre sus traducciones.
import { normalizar } from './nota.ts';
import { raizDe, terminos } from './texto.ts';

const DICCIONARIO = `
account cuenta|action accion|active activo activa|add agregar sumar|address direccion|admin administrador|agreement acuerdo contrato
alert alerta aviso|allow permitir|amount monto cantidad valor|annual anual|answer respuesta contestar|approval aprobacion|approve aprobar
approved aprobado aprueban|archive archivar|ask preguntar pedir|assign asignar|attach adjuntar|attachment adjunto|audience audiencia publico
available disponible|average promedio|avoid evitar|back atras volver|background fondo|backup backup respaldo copia|bank banco|battery bateria
behavior comportamiento|bill factura cobro|billing cobro facturacion|black negro|block bloque bloquear|blue azul|board tablero|book libro
booking reserva cita|border borde|bottom abajo|box caja|brain cerebro|branch branch rama|brand marca|break romper|bridge puente|brief encargo resumen
broken roto danado|browser navegador|budget presupuesto|bug bug falla error|build construir compilar armar|built construido hecho armado
bundle paquete|business negocio empresa|button boton|buy comprar|bought comprado|buyer comprador cliente|calendar calendario|call llamada llamar
camera camara|campaign campana|cancel cancelar|caption leyenda subtitulo|card tarjeta ficha|carousel carrusel|cart carrito|case caso|cash efectivo
category categoria|cause causa|change cambio cambiar|channel canal|chapter capitulo|character personaje|charge cobro cobrar|chart grafica
chat chat conversacion|cheap barato|check revisar comprobar|checkout pago|choose escoger elegir|chosen elegido|choice opcion|city ciudad
class clase|clean limpiar limpio|click clic|client cliente|close cerrar|closed cerrado cerrar|closing cierre|clothes ropa|clothing ropa
cloud nube|code codigo|collect cobrar recoger|column columna|comment comentario|community comunidad|company empresa|compare comparar
comparison comparacion|competitor competencia|compress comprimir|computer computador equipo|connect conectar|connection conexion
consent consentimiento autorizacion|constraint limite restriccion|contact contacto|content contenido|contract contrato|convert convertir
copy copia copiar|corner esquina|correct corregir correcto|cost costo cuesta|count contar conteo|country pais|course curso|cover portada
crash caida falla|create crear|credential credencial clave acceso|crop recortar|currency moneda|current actual vigente|customer cliente
cut cortar corte|daily diario diaria|dark oscuro|dashboard dashboard tablero panel|data datos|database base-de-datos|date fecha|day dia
deadline plazo fecha-limite|debt deuda|decide decidir|default defecto predeterminado|delay demora|delete borrar eliminar|deliver entregar
delivery entrega envio|dependency dependencia|deploy desplegar publicar despliegue|deployment despliegue|design diseno|designer disenador
desktop escritorio|detail detalle|developer desarrollador|development desarrollo|device dispositivo equipo|different diferente distinto
directory carpeta directorio|disabled desactivado apagado|discount descuento|disk disco|display mostrar pantalla|dollar dolar|domain dominio
download descargar descarga|draft borrador|draw dibujar|drawing dibujo plano|duplicate duplicado repetido|early temprano|edge borde filo
edit editar|email email correo|employee empleado|empty vacio|enable activar encender|encrypt cifrar|end final|engine motor|engineer ingeniero
engineering ingenieria|english ingles|enter entrar|entry entrada|environment entorno ambiente|estimate estimar estimacion|event evento
example ejemplo|exchange cambio|expense gasto|expensive caro|expire vencer|expired vencido|explain explicar|export exportar|external externo
extract extraer|eye ojo|face cara|factory fabrica|fail fallar fallo|failed fallo fallido|failure falla fallo|fast rapido|feature funcion
feedback observacion comentario|fee tarifa comision|field campo|figure cifra figura|file archivo|fill llenar relleno|filter filtro filtrar
finance finanzas|find encontrar|found encontrado hallazgo|finish terminar acabado|fix arreglar corregir arreglo|fixed fijo arreglado|flat plano
flow flujo|folder carpeta|follow seguir|follower seguidor|font fuente letra tipografia|footer pie|form formulario|format formato|frame cuadro marco
free gratis libre|friend amigo|full completo lleno|function funcion|funnel embudo|game juego|gap hueco espacio|garment prenda|generate generar
gift regalo|glass vidrio|goal meta objetivo|gold oro dorado|graph grafo grafica|gray gris|green verde|grid cuadricula|group grupo|grow crecer
growth crecimiento|guarantee garantia|guide guia|halftone trama semitono|hand mano|handle manejar|hard duro dificil|header encabezado cabecera
headline titular titulo|health salud|heavy pesado|height alto altura|help ayuda|hidden oculto|hide ocultar|highlight resaltar|hire contratar
history historial historia|hole hueco|home inicio|hook hook gancho|hosting hosting alojamiento|hour hora|icon icono|idle reposo inactivo|image imagen
improve mejorar|improvement mejora|inch pulgada|include incluir|income ingreso|index indice|ink tinta|input entrada|inside dentro|install instalar
interview entrevista|invite invitar invitacion|invoice factura|issue problema|item elemento articulo|job trabajo tarea|join unir
keep mantener guardar conservar|key clave llave|keyboard teclado|kind tipo|knowledge conocimiento|known conocido|label etiqueta
language idioma lenguaje|large grande|last ultimo|latency demora espera|launch lanzar lanzamiento|law ley|lawyer abogado|layer capa
layout disposicion maquetacion|lead prospecto|learn aprender|left falta izquierda|length largo longitud|lesson leccion clase|letter carta letra
level nivel|library biblioteca libreria|license licencia|life vida|light luz claro|line linea|link link enlace|list lista|listen escuchar
load carga cargar|location ubicacion lugar|lock bloqueo bloquear|log registro|login login ingreso entrar sesion|long largo|loop ciclo bucle|lose perder
loss perdida|lost perdido perdida|low bajo|machine maquina equipo|mail correo|main principal|maintain mantener sostenimiento
maintenance mantenimiento sostenimiento|manage manejar administrar|manager gerente administrador|manually mano|manufacture fabricar fabricacion
manufacturer fabricante|manufacturing fabricacion|map mapa|margin margen|mark marca|market mercado|marketing marketing mercadeo|mask mascara
match coincidir|measure medir medida|meeting reunion|member miembro|memory memoria|merge unir fusionar|mesh malla|message mensaje
missing falta|mistake equivocacion error|mix mezcla|mobile movil celular|mode modo|model modelo|mold molde|mould molde|money plata dinero
month mes|monthly mensual mes|mouse raton|move mover|music musica|name nombre|narration narracion voz|network red|news noticia
newsletter boletin|next siguiente proximo|night noche|noise ruido|notice aviso|number numero|obligation obligacion|offer oferta ofrecer
office oficina|old viejo antiguo|open abrir abierto|option opcion|order orden pedido|outage caida|output salida|outside fuera
outsource tercerizar tercerizacion|overlay capa superponer|owner dueno propietario|ownership propiedad|pace ritmo|package paquete|page pagina
paid pagado pago|paint pintar pintura|paper papel|part pieza parte|partner socio aliado|password contrasena clave|paste pegar|path ruta
pattern patron|pay pagar|payment pago|pending pendiente|people gente personas|performance rendimiento|permission permiso|phone telefono celular
photo foto|phrase frase|pick escoger|picture imagen foto|piece pieza|pitfall trampa|place lugar sitio|play reproducir|player reproductor
policy politica|port puerto|positioning posicionamiento|post post publicacion publicar|poster afiche|preference preferencia gusto|prevent evitar
preview vista-previa|previous anterior|price precio|pricing precios tarifa|print imprimir impresion|printer impresora|printing impresion
privacy privacidad|private privado|process proceso|product producto|profile perfil|profit ganancia utilidad|program programa
progress avance progreso|project proyecto|proof prueba|property propiedad|proposal propuesta|protect proteger|provider proveedor|public publico
publish publicar|published publicado publica|purchase compra|push subir|quality calidad|quantity cantidad|query consulta|question pregunta
queue cola fila|quick rapido|quotation cotizacion|quote cotizacion cotizar|quota cuota cupo|random azar|range rango|rank ordenar puesto
ranking orden relevancia|rate tasa tarifa|reach alcance|read leer|ready listo|reason razon motivo|receipt recibo|receive recibir
recommend recomendar recomendacion|record registro grabar|recording grabacion|recover recuperar|recovery recuperacion|reduce reducir bajar
reference referencia|refund reembolso devolucion|register registrar|registration registro|reject rechazar|release version lanzamiento
reliable confiable|remember recordar|reminder recordatorio|remote remoto|remove quitar eliminar|rename renombrar|repair reparar|repeat repetir
replace reemplazar|reply responder respuesta|report informe reporte|repository repositorio|request pedido solicitud pide|requirement requisito
reset reiniciar restablecer|resource recurso|restart reiniciar|restore restaurar recuperar|retry reintentar reintento|return devolver
revenue ingresos|review revision revisar|revert revertir deshacer|rhythm ritmo|right derecho|role rol|rollback rollback volver-atras revertir|root raiz
round ronda|row fila|rule regla|run correr ejecutar|safe seguro|sale venta|salesperson vendedor|salesman vendedor|seller vendedor|sample muestra
save guardar|say decir dice|said dijo decir|told decir dicho|tell decir|scale escala|scene escena|schedule programar horario
scheduled programada programado|scope alcance|score puntaje|screen pantalla|screenshot captura|script script guion|search buscar busqueda buscador
season temporada|secret secreto clave|section seccion|secure seguro|security seguridad|select escoger seleccionar|sell vender|sold vendido vender
send enviar mandar|sending envio enviar|sent enviado manda|sentence frase|separate separado|server servidor|service servicio|session sesion
setting ajuste configuracion|setup montar instalacion configuracion|shadow sombra|shape forma|share compartir|sheet hoja|shipping envio
shirt camiseta|shop tienda taller|short corto|shortcut atajo|show mostrar|side lado|sign firmar firma|signature firma|signup registro
silence silencio|site sitio pagina|size tamano talla|sketch boceto|skill skill habilidad|sleep dormir|slide lamina diapositiva|slow lento|small pequeno
smooth fluido suave|solve resolver|song cancion|sort ordenar|sound sonido|source fuente origen|speed velocidad|spend gastar gasto|spending gasto
split dividir partir|spreadsheet hoja-de-calculo|staff personal equipo|stage etapa fase|start empezar arrancar inicio|startup arranque
state estado|status estado|steel acero|step paso|stock stock inventario|stop parar detener|storage almacenamiento|store tienda guardar|story historia
strategy estrategia|strong fuerte|student estudiante alumno|style estilo|subject asunto tema|subscription suscripcion|subtitle subtitulo
suggest sugerir|suggestion sugerencia|summary resumen|supplier proveedor|support soporte apoyo|survey encuesta|switch cambiar|sync sincronizar
system sistema|table tabla|tag etiqueta|target objetivo meta|task tarea|tax impuesto|teach ensenar|teacher profesor|team equipo|template plantilla
temporary temporal|terms terminos condiciones|test prueba probar|text texto|thickness espesor grosor|thread hilo|threshold umbral
thumbnail miniatura portada|time tiempo|timeline linea-de-tiempo|title titulo|tone tono|tool herramienta|topic tema|touch tactil tocar
track seguir pista|trademark marca|traffic trafico|training capacitacion entrenamiento|transfer transferencia cesion transferir
translate traducir|translation traduccion|transparency transparencia|transparent transparente|trap trampa|trash papelera|tree arbol|trend tendencia
trial prueba|trigger disparar|trust confianza confiar|try probar intentar|tried probo intento|turn turno girar|type tipo|typography tipografia
unit unidad|update actualizar actualizacion|upload subir subida|usage uso consumo|user usuario|validate validar|value valor|vendor proveedor
verify verificar comprobar|view vista|viewer visor|visitor visitante|voice voz|volume volumen|wait esperar espera|wall pared|warehouse bodega
warning advertencia aviso|water agua|website pagina sitio web|week semana|weekly semanal|weight peso|welcome bienvenida|white blanco
wide ancho|width ancho|win ganar|window ventana|winner ganador|word palabra|work trabajo funcionar|worker trabajador|workflow flujo
workshop taller aliado|world mundo|write escribir|written escrito|wrong mal equivocado|year ano|yellow amarillo|cavity cavidad
engagement interaccion|added agregado sumar|limit limite tope|hosted alojado|purpose proposito|decision decision|rights derechos|law ley
`;

/** Dos palabras que juntas dicen otra cosa */
const FRASES = `
artificial intelligence:inteligencia-artificial ia|search engine:buscadores posicionamiento|roll back:volver-atras revertir rollback
working tree:arbol-de-trabajo|row level:por-fila rls|rate limit:limites-de-uso|third party:terceros|social media:redes-sociales
open source:codigo-abierto|source code:codigo-fuente|sign in:entrar ingreso|log in:entrar ingreso|sign up:registro|set up:montar levantar instalar
shut down:apagar|turn off:apagar desactivar|turn on:encender activar|follow up:seguimiento|voice over:voz locucion|value added:valor-agregado
hard rule:reglas-duras|landing page:pagina|home page:pagina inicio|credit card:tarjeta|exchange rate:tasa-de-cambio|work order:orden-de-trabajo
sales person:vendedor|file size:tamano peso|up date:actualizar|look feel:aspecto diseno|color palette:paleta|call action:llamado
`;

const separar = (formas: string): string[] => [...new Set(formas.split(' ').flatMap((f) => terminos(f.replace(/-/g, ' '))))];

const PALABRAS = new Map<string, string[]>();
for (const entrada of DICCIONARIO.split(/[|\n]/)) {
  const [clave, ...formas] = entrada.trim().split(' ');
  if (clave && formas.length) PALABRAS.set(clave, [...new Set([...(PALABRAS.get(clave) ?? []), ...separar(formas.join(' '))])]);
}
const JUNTAS = new Map<string, string[]>();
for (const entrada of FRASES.split(/[|\n]/)) {
  const [clave, formas] = entrada.trim().split(':');
  if (clave && formas) JUNTAS.set(clave, separar(formas));
}

// Solo las que no existen en el otro idioma: «no», «me», «son» o «has» no dicen en cuál se está hablando
const DEL_INGLES = new Set(
  ('the and of to is for with that this these those what which when how why who where can do does did from on in be not it by an should must ' +
    'was were have had you your i if or its their they we our there been will would could into about than then').split(' '),
);
const DEL_ESPANOL = new Set(
  ('el la los las de que y en un una para con por del se es al lo como su sus mas cuando esta este esto hay ya si le les porque pero donde ' +
    'cual quien cuanto sobre desde hasta entre ser fue era muy sin son cada cuanta cuantos cuantas nos mi tu').split(' '),
);

/** Palabras del inglés que no dicen de qué se trata: en un texto en inglés no se buscan */
const VACIAS = new Set(
  (
    [...DEL_INGLES].join(' ') +
    ' a as at are am any all also another anything because before after again against along already always am among around away being below ' +
    'besides between both but come comes done down during each either else enough even ever every everything few first get gets getting give given ' +
    'go goes going got has having he her here hers him his however just let like made make makes making many may maybe me might mine more most much ' +
    'my near neither never no nobody none nor nothing now off often once one only other others ought out over own per please quite rather really s ' +
    'same see seem seems several shall she since so some something somewhere soon still such sure take takes taken t them themselves therefore ' +
    'though through thus together too toward two under until up upon us use used uses using very via want wants way well went whatever whether ' +
    'while whole whose within without yes yet yourself re ve ll don doesn didn isn aren wasn won'
  ).split(' '),
);

/** Las de cualquier encargo («find», «report», «answer»): pesan poco al sugerir, como las de charla en español */
const CHARLA = new Set(
  (
    'answer answers ask check checks context describe exact exactly explain find finds finding findings good better best goal help idea important ' +
    'information know known list lists look looks mean means need needs needed note notes output part parts point points precise precisely provide ' +
    'question questions quote read reading ready reason report reports result results return returns say says show shows short long simple start ' +
    'step steps task tasks tell think thing things try understand useful verify word words work works working write writing agent agents ' +
    'file files folder new current existing actual possible relevant specific detail details example examples full complete modify change changes ' +
    'plain plainly state whether run running tool tools line lines name names call calls'
  ).split(' '),
);

/** De cómo está escrita a cómo sale en el diccionario: companies → company, stopped → stop, using → use */
function bases(p: string): string[] {
  const salida = [p];
  const con = (...x: string[]) => salida.push(...x.filter((y) => y.length > 2));
  if (p.endsWith('ies')) con(`${p.slice(0, -3)}y`);
  if (p.endsWith('es')) con(p.slice(0, -2));
  if (p.endsWith('s') && !p.endsWith('ss')) con(p.slice(0, -1));
  for (const fin of ['ing', 'ed', 'er', 'ly']) {
    if (!p.endsWith(fin) || p.length < fin.length + 3) continue;
    const base = p.slice(0, -fin.length);
    con(base, `${base}e`);
    if (base.at(-1) === base.at(-2)) con(base.slice(0, -1));
    if (base.endsWith('i')) con(`${base.slice(0, -1)}y`);
  }
  return salida;
}

// Las que se parecen: [cómo termina en inglés, cómo en español]. Solo valen si esa palabra existe en las notas
const TERMINACIONES: [RegExp, string[]][] = [
  [/ction$/, ['ccion', 'cion']],
  [/tion$/, ['cion']],
  [/ssion$/, ['sion']],
  [/ty$/, ['dad']],
  [/(a|e)nce$/, ['$1ncia']],
  [/(a|e)ncy$/, ['$1ncia']],
  [/(a|e)nt$/, ['$1nte', '$1nto']],
  [/ical$/, ['ico']],
  [/ic$/, ['ico', 'ica']],
  [/ive$/, ['ivo', 'iva']],
  [/ous$/, ['oso', 'o']],
  [/(a|o)ry$/, ['$1rio', '$1ria']],
  [/ure$/, ['ura']],
  [/ism$/, ['ismo']],
  [/ist$/, ['ista']],
  [/ate$/, ['ar', 'ado']],
  [/i[sz]e$/, ['izar']],
  [/ify$/, ['ificar']],
  [/y$/, ['ia']],
  [/ct$/, ['cto']],
  [/e$/, ['o', 'a', 'ar']],
  [/$/, ['o', 'a', 'e', '']],
];

/** Cómo se escribe con las letras del español: «session» → sesion, «photo» → foto, «system» → sistem */
const aLoEspanol = (p: string): string => p.replace(/ph/g, 'f').replace(/th/g, 't').replace(/([bdfgklmnpstz])\1/g, '$1').replace(/(?<=[a-z])y(?=[a-z])/g, 'i').replace(/qu(?=a)/g, 'cu').replace(/k/g, 'c');

function parientes(p: string, existe: (t: string) => boolean): string[] {
  for (const base of bases(p)) {
    if (base.length < 5) continue;
    for (const [fin, formas] of TERMINACIONES) {
      if (!fin.test(base)) continue;
      const hallados = formas.map((f) => raizDe(aLoEspanol(base.replace(fin, f)))).filter((t) => t.length > 3 && existe(t));
      if (hallados.length) return [...new Set(hallados)].slice(0, 2);
    }
  }
  return [];
}

export interface EnIngles {
  /** cada término escrito y los que lo dicen en español */
  dichas: Map<string, string[]>;
  /** los que también se buscan tal como están: se usan en español, o no es seguro que el texto esté en inglés */
  iguales: Set<string>;
  /** los que casi no dicen nada en un encargo */
  charla: Set<string>;
}

/**
 * ¿Está en inglés? Se cuentan las palabras que solo tiene cada idioma. Si no hay ninguna («database backup»), quizá lo
 * esté cuando casi todas salen en el diccionario.
 */
export function esIngles(palabras: string[]): 'si' | 'quiza' | 'no' {
  let en = 0;
  let es = 0;
  for (const p of palabras) {
    if (DEL_INGLES.has(p)) en++;
    else if (DEL_ESPANOL.has(p)) es++;
  }
  if (en || es) return en > es ? 'si' : 'no';
  return palabras.filter((p) => bases(p).some((b) => PALABRAS.has(b))).length * 2 > palabras.length ? 'quiza' : 'no';
}

/** Las palabras de un texto en inglés con su traducción, o nada si no está en inglés. `existe`: si un término sale en las notas */
export function enIngles(texto: string, existe: (termino: string) => boolean): EnIngles | undefined {
  const palabras = normalizar(texto.replace(/([a-z0-9])([A-Z])/g, '$1 $2')).split(/[^a-z0-9]+/).filter(Boolean);
  const idioma = esIngles(palabras);
  if (idioma === 'no') return undefined;
  const dichas = new Map<string, string[]>();
  const iguales = new Set<string>();
  const charla = new Set<string>();
  const anotar = (p: string, formas: string[]) => {
    const t = terminos(p)[0];
    if (!t) return;
    if (idioma === 'quiza' || formas.includes(t)) iguales.add(t);
    dichas.set(t, [...new Set([...(dichas.get(t) ?? []), ...formas.filter((f) => f !== t && existe(f))])]);
  };
  palabras.forEach((p, i) => {
    const juntas = JUNTAS.get(`${p} ${bases(palabras[i + 1] ?? '').find((b) => JUNTAS.has(`${p} ${b}`)) ?? ''}`);
    if (juntas) anotar(VACIAS.has(p) ? palabras[i + 1] : p, juntas);
    if (VACIAS.has(p)) return;
    const base = bases(p).find((b) => PALABRAS.has(b));
    anotar(p, base ? (PALABRAS.get(base) as string[]) : parientes(p, existe));
    const t = terminos(p)[0];
    if (t && CHARLA.has(p)) charla.add(t);
  });
  return { dichas, iguales, charla };
}
