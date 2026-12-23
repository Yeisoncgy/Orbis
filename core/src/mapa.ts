// El mapa es lo primero que ve un agente y se paga en cada sesión: tiene un presupuesto de tokens. Si el cerebro entero
// cabe, se lista entero. Si no, va lo que importa ahora (lo que más se usa y lo último que cambió) y los temas, que se
// abren aparte. El del cerebro personal se carga en todos los proyectos: primero van las reglas del usuario, completas.
import { ErrorNota, fechaCorta, hoy, slug, tokensDe, vencida } from './nota.ts';
import { NOMBRE_TIPO, TIPOS, type Grafo, type MetaCerebro, type Nota, type Tipo, type Uso } from './tipos.ts';

export const PRESUPUESTO_MAPA = 3000;
/** Nota con las reglas del usuario: llega completa al empezar, a cada ayudante y después de compactar */
export const ID_REGLAS = 'reglas-duras';

const dias = (desde: string | undefined): number => (desde ? Math.max(0, (Date.parse(hoy()) - Date.parse(desde)) / 86400000) : 999);

/**
 * Cuánto importa una nota ahora: lo que se ha abierto en estos días, lo reciente que es y, muy poco, cuánto la enlazan.
 * El número de enlaces solo no sirve: un grupo de notas viejas que se citan entre sí ganaría siempre.
 */
export function vigencia(nota: Nota, uso: Map<string, Uso>, grafo: Grafo): number {
  const interes = uso.get(nota.id)?.interes ?? 0;
  const edad = dias(nota.actualizado);
  const frescura = 1.6 * 0.5 ** (edad / 10);
  const enlaces = 0.12 * Math.log2(1 + (grafo.entrantes.get(nota.id)?.length ?? 0));
  const vieja = nota.tipo === 'estado' && edad > 30 ? 0.3 : 1;
  return vieja * (Math.log2(1 + interes) + frescura + enlaces);
}

// el id ya es el título en slug: repetir el título duplicaría el costo del mapa
function linea(nota: Nota, conFecha = false): string {
  const marca = vencida(nota) ? ` (valía hasta el ${fechaCorta(nota.validoHasta)})` : conFecha ? ` (${fechaCorta(nota.actualizado)})` : '';
  return `- [${nota.id}] ${nota.descripcion}${marca}`;
}

/** El tema de una nota es su primera etiqueta; sin etiquetas cae en «general» */
export function temaDe(nota: Nota): string {
  return slug(nota.tags[0] ?? '') || 'general';
}

const vivasDe = (grafo: Grafo) => [...grafo.notas.values()].filter((n) => n.estado !== 'obsoleta');

/** Los temas de cada tipo con cuántas notas tienen, en una línea por tipo */
export function temasPorTipo(notas: Nota[], maximoPorTipo = 14): string[] {
  const lineas: string[] = [];
  for (const tipo of TIPOS) {
    const delTipo = notas.filter((n) => n.tipo === tipo);
    if (!delTipo.length) continue;
    // una etiqueta que llevan casi todas las notas del tipo no separa nada: se usa la siguiente
    const frecuencia = new Map<string, number>();
    for (const n of delTipo) for (const t of new Set(n.tags.map((x) => slug(x)))) frecuencia.set(t, (frecuencia.get(t) ?? 0) + 1);
    const temas = new Map<string, number>();
    for (const n of delTipo) {
      const tema = n.tags.map((t) => slug(t)).find((t) => t && (frecuencia.get(t) ?? 0) <= delTipo.length * 0.6) ?? temaDe(n);
      temas.set(tema, (temas.get(tema) ?? 0) + 1);
    }
    const orden = [...temas].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const van = orden.slice(0, maximoPorTipo).map(([t, c]) => `${t} ${c}`);
    if (orden.length > maximoPorTipo) van.push(`y ${orden.length - maximoPorTipo} temas más`);
    lineas.push(`- ${tipo} (${delTipo.length}): ${van.join(' · ')}`);
  }
  return lineas;
}

/** Las líneas que quepan en lo que queda del presupuesto */
function mientrasQuepan(notas: Nota[], gastado: number, presupuesto: number, conFecha: boolean): { lineas: string[]; gastado: number } {
  const lineas: string[] = [];
  for (const n of notas) {
    const l = linea(n, conFecha);
    const cuesta = tokensDe(l) + 1;
    if (gastado + cuesta > presupuesto) break;
    lineas.push(l);
    gastado += cuesta;
  }
  return { lineas, gastado };
}

function cabecera(meta: MetaCerebro, vivas: Nota[]): string[] {
  return [`# Cerebro ${meta.nombre}`, meta.descripcion, `${vivas.length} notas: se abren con \`leer\` por el id entre corchetes y se encuentran con \`buscar\`.`];
}

function mapaCompleto(meta: MetaCerebro, grafo: Grafo, errores: string[], uso: Map<string, Uso>): string {
  const vivas = vivasDe(grafo);
  const lineas = cabecera(meta, vivas);
  if (vivas.length === 0) lineas.push('', 'Cerebro vacío.');
  for (const tipo of TIPOS) {
    const delTipo = vivas.filter((n) => n.tipo === tipo).sort((a, b) => vigencia(b, uso, grafo) - vigencia(a, uso, grafo) || a.titulo.localeCompare(b.titulo));
    if (delTipo.length) lineas.push('', `## ${NOMBRE_TIPO[tipo]}`, ...delTipo.map((n) => linea(n)));
  }
  if (errores.length) lineas.push('', `Notas con errores (no cargadas): ${errores.join('; ')}`);
  return lineas.join('\n');
}

function mapaPorTemas(meta: MetaCerebro, grafo: Grafo, errores: string[], uso: Map<string, Uso>, presupuesto: number): string {
  const vivas = vivasDe(grafo);
  const lineas = cabecera(meta, vivas);
  const temas = ['', `## Temas (\`mapa ${meta.nombre} <tipo>/<tema>\` los abre)`, ...temasPorTipo(vivas, presupuesto < PRESUPUESTO_MAPA / 2 ? 8 : 14)];
  const pie = errores.length ? ['', `Notas con errores (no cargadas): ${errores.join('; ')}`] : [];
  const gastado = tokensDe([...lineas, ...temas, ...pie].join('\n')) + 30;
  const orden = [...vivas].sort((a, b) => vigencia(b, uso, grafo) - vigencia(a, uso, grafo) || a.titulo.localeCompare(b.titulo));
  const ahora = mientrasQuepan(orden, gastado, presupuesto, true);
  if (ahora.lineas.length) lineas.push('', '## Lo que importa ahora (lo más usado y lo último que cambió)', ...ahora.lineas);
  return [...lineas, ...temas, ...pie].join('\n');
}

/**
 * El personal se carga en todas las sesiones de todos los proyectos. Lleva las reglas del usuario completas, cómo le
 * gusta trabajar y sus proyectos; lo demás solo se nombra por temas.
 */
function mapaPersonal(meta: MetaCerebro, grafo: Grafo, errores: string[], uso: Map<string, Uso>, presupuesto: number): string {
  const vivas = vivasDe(grafo);
  const reglas = grafo.notas.get(ID_REGLAS);
  const lineas = [
    `# Memoria personal del usuario (cerebro ${meta.nombre})`,
    `Cómo trabaja, en cualquier proyecto. ${vivas.length} notas: se abren con \`leer\` (cerebro: ${meta.nombre}) y se encuentran con \`buscar\`.`,
  ];
  if (reglas && reglas.estado !== 'obsoleta') lineas.push('', `## ${reglas.titulo} [${ID_REGLAS}]`, reglas.contenido);
  const resto = vivas.filter((n) => n.id !== ID_REGLAS);
  const temas = ['', '## De qué más hay notas', ...temasPorTipo(resto, 10)];
  const pie = errores.length ? ['', `Notas con errores (no cargadas): ${errores.join('; ')}`] : [];
  const orden = [...resto].sort((a, b) => vigencia(b, uso, grafo) - vigencia(a, uso, grafo) || a.titulo.localeCompare(b.titulo));
  // lo importado de golpe (guías, investigaciones, el equipo anterior) no habla de cómo trabaja: se encuentra buscando
  const importada = (n: Nota) => n.origen === 'importacion' && n.creado === n.actualizado;
  const deEl = orden.filter((n) => (n.tipo === 'convencion' || n.tipo === 'persona') && !importada(n));
  const otros = orden.filter((n) => !deEl.includes(n) && !importada(n) && dias(n.actualizado) <= 60).slice(0, 12);
  let gastado = tokensDe([...lineas, ...temas, ...pie].join('\n')) + 40;
  const primero = mientrasQuepan(deEl, gastado, presupuesto * 0.8, false);
  gastado = primero.gastado;
  if (primero.lineas.length) lineas.push('', '## Cómo le gusta trabajar', ...primero.lineas);
  const luego = mientrasQuepan(otros, gastado, presupuesto, true);
  if (luego.lineas.length) lineas.push('', '## Sus proyectos y lo que está en curso', ...luego.lineas);
  return [...lineas, ...temas, ...pie].join('\n');
}

/** Temas disponibles, para decirlos cuando piden uno que no existe */
export function temasDe(grafo: Grafo): string[] {
  const temas = new Set<string>();
  for (const n of grafo.notas.values()) if (n.estado !== 'obsoleta') temas.add(`${n.tipo}/${temaDe(n)}`);
  return [...temas].sort();
}

/**
 * Submapa. El selector puede ser un tipo (`decision`), un tema (`precios`), los dos (`modulo/precios`)
 * o `recientes` (lo que cambió en los últimos días).
 */
function mapaDeTema(meta: MetaCerebro, grafo: Grafo, uso: Map<string, Uso>, selector: string): string {
  const vivas = vivasDe(grafo);
  const s = selector.toLowerCase().trim();
  let elegidas: Nota[];
  if (s === 'recientes') elegidas = vivas.sort((a, b) => b.actualizado.localeCompare(a.actualizado)).slice(0, 40);
  else {
    const [a, b] = s.includes('/') ? s.split('/', 2) : [s, undefined];
    const tipo = TIPOS.includes(a as Tipo) ? (a as Tipo) : undefined;
    const tema = slug(b ?? (tipo ? '' : a));
    elegidas = vivas.filter((n) => (!tipo || n.tipo === tipo) && (!tema || n.tags.some((t) => slug(t) === tema)));
    if (tema === 'general') elegidas = vivas.filter((n) => (!tipo || n.tipo === tipo) && n.tags.length === 0);
  }
  if (elegidas.length === 0) {
    throw new ErrorNota(`No hay notas en "${selector}" de ${meta.nombre}. Temas que sí existen: ${temasDe(grafo).join(', ')}, recientes.`);
  }
  const lineas = [`# Cerebro ${meta.nombre} · ${selector}`, `${elegidas.length} notas.`];
  const orden = [...elegidas].sort((a, b) => vigencia(b, uso, grafo) - vigencia(a, uso, grafo) || a.titulo.localeCompare(b.titulo));
  for (const tipo of TIPOS) {
    const delTipo = orden.filter((n) => n.tipo === tipo);
    if (delTipo.length) lineas.push('', `## ${NOMBRE_TIPO[tipo]}`, ...delTipo.map((n) => linea(n, true)));
  }
  return lineas.join('\n');
}

export function textoMapa(meta: MetaCerebro, grafo: Grafo, errores: string[], uso: Map<string, Uso>, selector?: string): string {
  if (selector) return mapaDeTema(meta, grafo, uso, selector);
  const presupuesto = meta.presupuestoMapa ?? PRESUPUESTO_MAPA;
  if (meta.personal && grafo.notas.has(ID_REGLAS)) return mapaPersonal(meta, grafo, errores, uso, presupuesto);
  // en un cerebro grande se sabe sin armarlo que el listado completo no cabe
  let letras = 0;
  for (const n of grafo.notas.values()) if (n.estado !== 'obsoleta') letras += n.id.length + n.descripcion.length + 6;
  if (letras / 3.5 <= presupuesto) {
    const completo = mapaCompleto(meta, grafo, errores, uso);
    if (tokensDe(completo) <= presupuesto) return completo;
  }
  return mapaPorTemas(meta, grafo, errores, uso, presupuesto);
}
