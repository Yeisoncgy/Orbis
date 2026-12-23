import { parse } from 'yaml';
import {
  cargarNotas,
  commit,
  conBloqueo,
  guardarMapa,
  guardarNota,
  hacerDespues,
  leerEventos,
  leerMeta,
  leerUso,
  listarCerebros,
  memoriaViva,
  nombresDeCerebros,
  origenActual,
  proyectoActual,
  registrarActividad,
  respaldoDiario,
  rotarActividad,
  sesionActual,
  textoDeVersion,
  unirCambios,
} from './almacen.ts';
import { buscarEnGrafo, parecidoDeTitulo, sugerencias, type Filtros, type Resultado } from './busqueda.ts';
import { dudas } from './confianza.ts';
import { construirGrafo, enlaceExterno, indiceDeNotas, resolverEnlace, salientesDe, vecindario } from './grafo.ts';
import { textoMapa } from './mapa.ts';
import { ErrorNota, extraerEnlaces, fechaCorta, hoy, idDeTitulo, leerNota, relacionesDe, slug, tokensDe, vencida } from './nota.ts';
import { avisosDeForma, buscarSecretos, CONTENIDO_MINIMO, DESCRIPCION_MAXIMA } from './reglas.ts';
import {
  ESTADOS,
  NOMBRE_RELACION,
  RELACIONES,
  TIPOS,
  type Estado,
  type Grafo,
  type Nota,
  type Relacion,
  type Tipo,
} from './tipos.ts';

export type { Resultado };

const grafos = new WeakMap<Map<string, Nota>, { cerebros: string; grafo: Grafo }>();

export async function abrir(nombre: string): Promise<{ grafo: Grafo; errores: string[] }> {
  const { notas, errores } = await cargarNotas(nombre);
  // el motor entrega el mismo mapa de notas mientras nada cambie: con él vale el mismo grafo
  const cerebros = [...nombresDeCerebros()].join(' ');
  let g = grafos.get(notas);
  if (!g || g.cerebros !== cerebros) {
    g = { cerebros, grafo: construirGrafo(notas, nombresDeCerebros()) };
    grafos.set(notas, g);
  }
  return { grafo: g.grafo, errores };
}

/** Búsqueda sobre un grafo ya abierto (la usa el servidor de la app) */
export function puntuar(grafo: Grafo, consulta: string, tipo?: Tipo, limite = 8): Resultado[] {
  return buscarEnGrafo(grafo, consulta, { tipo }, limite);
}

/* ── Mapa ───────────────────────────────────────────────────────────── */

// MAPA.md lo importan los CLAUDE.md de los proyectos (@ruta): así el agente arranca con el mapa
// sin depender de hooks, que la política corporativa desactiva (allowManagedHooksOnly)
const CABECERA_MAPA = '<!-- Generado por Cerebro. No editar: se reescribe con cada cambio. -->';

async function mapaRaiz(nombre: string): Promise<string> {
  const meta = await leerMeta(nombre);
  const { grafo, errores } = await abrir(nombre);
  return textoMapa(meta, grafo, errores, await leerUso(nombre));
}

export async function regenerarMapa(nombre: string): Promise<void> {
  const tarea = async () => guardarMapa(nombre, `${CABECERA_MAPA}\n${await mapaRaiz(nombre)}\n`);
  // MAPA.md se lee al abrir una sesión: que llegue un segundo después no le importa a nadie, y esperarlo sí
  if (memoriaViva()) hacerDespues(`mapa:${nombre}`, 1500, tarea);
  else await tarea();
}

/** `presupuesto`: otro tope solo para esta vez (los hooks piden uno corto); no reescribe MAPA.md */
export async function mapa(nombre: string, selector?: string, presupuesto?: number): Promise<string> {
  const meta = await leerMeta(nombre);
  const { grafo, errores } = await abrir(nombre);
  const uso = await leerUso(nombre);
  const texto = textoMapa(presupuesto ? { ...meta, presupuestoMapa: presupuesto } : meta, grafo, errores, uso, selector);
  await registrarActividad(nombre, 'mapa', [], { consulta: selector, tokens: tokensDe(texto) });
  return texto;
}

/* ── Buscar ─────────────────────────────────────────────────────────── */

export interface OpcionesBuscar extends Filtros {
  limite?: number;
  /** busca en todos los cerebros y dice de cuál es cada resultado */
  todos?: boolean;
  /** cuántas de las primeras trae completas, para no tener que pedirlas aparte */
  abrir?: number;
}

// El id ya es el título: repetirlo costaría lo mismo que otro resultado
function lineaResultado(r: Resultado, cerebro?: string): string {
  const titulo = slug(r.titulo).startsWith(r.id) ? '' : `${r.titulo}. `;
  const fragmento = r.fragmento.replace(/[#*`>|]/g, '').replace(/\s+/g, ' ').trim();
  return `- [${cerebro ? `${cerebro}:` : ''}${r.id}] ${titulo}${r.descripcion} (${r.tipo}, ${fechaCorta(r.actualizado)})\n  ${fragmento}`;
}

export async function buscar(nombre: string, consulta: string, opciones: OpcionesBuscar | Tipo = {}): Promise<string> {
  const op: OpcionesBuscar = typeof opciones === 'string' ? { tipo: opciones } : opciones;
  const limite = Math.min(Math.max(op.limite ?? 8, 1), 30);

  if (op.todos) {
    const juntos: { cerebro: string; r: Resultado }[] = [];
    for (const c of await listarCerebros()) {
      const { grafo } = await abrir(c.nombre);
      const resultados = buscarEnGrafo(grafo, consulta, op, limite, await leerUso(c.nombre));
      // los puntajes de cerebros distintos no se comparan tal cual: se llevan a la escala del mejor de cada uno
      const mejor = resultados[0]?.puntaje || 1;
      juntos.push(...resultados.map((r) => ({ cerebro: c.nombre, r: { ...r, puntaje: r.puntaje / mejor } })));
    }
    juntos.sort((a, b) => b.r.puntaje - a.r.puntaje);
    const texto = juntos.length
      ? juntos.slice(0, limite).map((j) => lineaResultado(j.r, j.cerebro)).join('\n')
      : `Sin resultados para "${consulta}" en ningún cerebro.`;
    await registrarActividad(nombre, 'buscar', juntos.filter((j) => j.cerebro === nombre).map((j) => j.r.id), {
      consulta,
      tokens: tokensDe(texto),
    });
    return texto;
  }

  await leerMeta(nombre);
  const { grafo } = await abrir(nombre);
  const resultados = buscarEnGrafo(grafo, consulta, op, limite, await leerUso(nombre));
  let texto: string;
  if (resultados.length === 0) {
    const parecidas = sugerencias(grafo, consulta);
    const otros = (await listarCerebros()).filter((c) => c.nombre !== nombre).map((c) => c.nombre);
    texto = [
      `Sin resultados para "${consulta}" en ${nombre}.`,
      parecidas.length ? `Palabras parecidas que sí están: ${parecidas.join(', ')}.` : '',
      otros.length ? `Otros cerebros: ${otros.join(', ')} (se buscan todos con \`todos\`).` : '',
      'Si aparece por otro camino, un `alias` en esa nota con estas palabras hace que la próxima búsqueda la encuentre.',
    ]
      .filter(Boolean)
      .join('\n');
  } else {
    texto = resultados.map((r) => lineaResultado(r)).join('\n');
    // vecinas de los mejores resultados que no salieron: a menudo son el siguiente paso
    const ids = new Set(resultados.map((r) => r.id));
    const cercanas = new Set<string>();
    for (const r of resultados.slice(0, 3)) {
      for (const v of [...salientesDe(grafo, r.id), ...(grafo.entrantes.get(r.id) ?? [])]) {
        if (!ids.has(v) && grafo.notas.get(v)?.estado !== 'obsoleta') cercanas.add(v);
      }
    }
    if (cercanas.size) texto += `\nCerca de esas: ${[...cercanas].slice(0, 4).join(', ')}`;
  }
  await registrarActividad(nombre, 'buscar', resultados.map((r) => r.id), { consulta, tokens: tokensDe(texto) });
  const abiertas = resultados.slice(0, Math.min(Math.max(op.abrir ?? 0, 0), 3)).map((r) => r.id);
  return abiertas.length ? `${texto}\n\n---\n\n${await leer(nombre, abiertas)}` : texto;
}

/* ── Leer ───────────────────────────────────────────────────────────── */

export interface OpcionesLeer {
  /** solo la ficha: descripción, secciones y enlaces */
  breve?: boolean;
  /** solo la sección con este título */
  seccion?: string;
  /** seguir una nota muy larga desde esta letra */
  desde?: number;
}

/** Lo que devuelve una lectura, en letras. Lo que no cabe se pide por sección: una nota enorme no llena la conversación */
const LEER_MAXIMO = 24000;

function ficha(nota: Nota): string[] {
  const datos = [nota.tipo, `actualizada el ${fechaCorta(nota.actualizado)}`];
  if (nota.verificado && nota.verificado > nota.actualizado) datos.push(`confirmada el ${fechaCorta(nota.verificado)}`);
  if (nota.version) datos.push(`version: ${nota.version}`);
  const lineas = [`# ${nota.titulo} [${nota.id}]`, datos.join(' · ')];
  if (nota.fuente?.length) lineas.push(`Fuente: ${nota.fuente.join(', ')}`);
  return lineas;
}

function secciones(contenido: string): { titulo: string; texto: string }[] {
  const partes: { titulo: string; texto: string }[] = [];
  let actual: { titulo: string; lineas: string[] } = { titulo: '', lineas: [] };
  let enBloque = false;
  for (const l of contenido.split(/\r?\n/)) {
    if (/^\s*```/.test(l)) enBloque = !enBloque;
    const m = !enBloque && l.match(/^#{1,4}\s+(.+?)\s*$/);
    if (m) {
      if (actual.lineas.join('').trim()) partes.push({ titulo: actual.titulo, texto: actual.lineas.join('\n').trim() });
      actual = { titulo: m[1], lineas: [l] };
    } else actual.lineas.push(l);
  }
  if (actual.lineas.join('').trim()) partes.push({ titulo: actual.titulo, texto: actual.lineas.join('\n').trim() });
  return partes;
}

/** Lo que quepa, cortado en un renglón, y cómo pedir el resto: por sección o desde la letra donde va */
function recortarNota(contenido: string, maximo: number, desde = 0): string {
  const resto = contenido.slice(desde);
  if (resto.length <= maximo) return resto;
  // mejor cortar donde empieza una sección, si no deja por fuera más de un tercio de lo que cabe
  const titulos = [...resto.slice(0, maximo).matchAll(/\n(?=#{1,4}\s)/g)].map((m) => m.index);
  const enTitulo = titulos.at(-1) ?? 0;
  const enRenglon = resto.lastIndexOf('\n', maximo);
  const corte = enTitulo > maximo * 0.66 ? enTitulo : enRenglon > maximo * 0.5 ? enRenglon : maximo;
  const faltan = secciones(resto.slice(corte)).map((p) => p.titulo).filter(Boolean);
  const siguiente = desde + corte;
  return `${resto.slice(0, corte).trimEnd()}\n\n[la nota sigue: van ${siguiente} de ${contenido.length} letras. El resto se pide con \`desde: ${siguiente}\`${faltan.length ? `, o con \`seccion\`: ${faltan.slice(0, 12).join(' | ')}` : ''}]`;
}

function pieDeEnlaces(grafo: Grafo, nota: Nota): string[] {
  const pie: string[] = [];
  for (const r of RELACIONES) {
    const ids = grafo.aristas.filter((a) => a.origen === nota.id && a.relacion === r).map((a) => a.destino);
    if (ids.length) pie.push(`${NOMBRE_RELACION[r]}: ${ids.join(', ')}`);
  }
  // las que ella cita ya están en su texto: aquí van las que la citan a ella
  const suyas = new Set(salientesDe(grafo, nota.id));
  const ent = [...new Set(grafo.entrantes.get(nota.id) ?? [])].filter((e) => !suyas.has(e) && grafo.notas.get(e)?.estado !== 'obsoleta');
  const recientes = ent.sort((a, b) => (grafo.notas.get(b)?.actualizado ?? '').localeCompare(grafo.notas.get(a)?.actualizado ?? ''));
  if (recientes.length) pie.push(`La citan: ${recientes.slice(0, 8).join(', ')}${recientes.length > 8 ? ` y ${recientes.length - 8} más` : ''}`);
  return pie;
}

export async function leer(nombre: string, ids: string[], opciones: OpcionesLeer = {}): Promise<string> {
  await leerMeta(nombre);
  const { grafo } = await abrir(nombre);
  const indice = indiceDeNotas(grafo.notas);
  const leidas: Nota[] = [];
  const bloques: string[] = [];
  const maximo = Math.floor(LEER_MAXIMO / Math.max(1, ids.length));
  // lo que una nota corta no usa lo aprovechan las demás
  let sobra = 0;

  for (const pedido of ids) {
    // [[otro-cerebro:id]] se lee desde aquí sin cambiar de cerebro
    const externo = enlaceExterno(pedido, nombresDeCerebros());
    if (externo && !grafo.notas.has(pedido)) {
      bloques.push(await leer(externo.cerebro, [externo.id], opciones));
      continue;
    }
    const id = resolverEnlace(grafo.notas, indice, pedido);
    const nota = id ? grafo.notas.get(id) : undefined;
    if (!nota) {
      const parecidas = buscarEnGrafo(grafo, pedido.replace(/-/g, ' '), {}, 3).map((r) => r.id);
      bloques.push(`[${pedido}] no existe en ${nombre}.${parecidas.length ? ` Quizás: ${parecidas.join(', ')}.` : ' Búscala con `buscar`.'}`);
      continue;
    }
    leidas.push(nota);
    const partes = secciones(nota.contenido).filter((p) => p.titulo);

    if (opciones.seccion) {
      const buscada = slug(opciones.seccion);
      const parte = partes.find((p) => slug(p.titulo) === buscada) ?? partes.find((p) => slug(p.titulo).includes(buscada));
      bloques.push(
        parte
          ? [`# ${nota.titulo} [${nota.id}] · ${parte.titulo}`, `version: ${nota.version}`, '', parte.texto].join('\n')
          : `[${nota.id}] no tiene la sección "${opciones.seccion}". Secciones: ${partes.map((p) => p.titulo).join(' | ') || '(ninguna)'}.`,
      );
      continue;
    }
    const cabecera = [...ficha(nota), ...(await dudas(nombre, grafo, nota)).map((d) => `Ojo: ${d}`)];
    const pie = pieDeEnlaces(grafo, nota);
    if (opciones.breve) {
      const resumen = [...cabecera, '', nota.descripcion];
      if (partes.length) resumen.push(`Secciones: ${partes.map((p) => p.titulo).join(' | ')}`);
      resumen.push(`Completa: ~${tokensDe(nota.contenido)} tokens`, ...pie);
      bloques.push(resumen.join('\n'));
      continue;
    }
    const cabe = maximo + sobra;
    const cuerpo = recortarNota(nota.contenido, cabe, ids.length === 1 ? Math.max(0, opciones.desde ?? 0) : 0);
    sobra = Math.max(0, cabe - cuerpo.length);
    bloques.push([...cabecera, '', cuerpo, ...(pie.length ? ['', ...pie] : [])].join('\n'));
  }

  const texto = bloques.join('\n\n---\n\n');
  // una lectura breve no cuenta como uso: el refuerzo mide notas que de verdad se leyeron
  if (leidas.length) {
    await registrarActividad(nombre, opciones.breve ? 'buscar' : 'leer', leidas.map((n) => n.id), {
      tokens: tokensDe(texto),
      versiones: leidas.map((n) => n.version ?? ''),
    });
  }
  return texto;
}

/* ── Vecinos ────────────────────────────────────────────────────────── */

export async function vecinos(nombre: string, pedido: string, saltos = 1): Promise<string> {
  const { grafo } = await abrir(nombre);
  const id = resolverEnlace(grafo.notas, indiceDeNotas(grafo.notas), pedido);
  const nota = id ? grafo.notas.get(id) : undefined;
  if (!nota) throw new ErrorNota(`[${pedido}] no existe en ${nombre}. Búscala con \`buscar ${nombre} <palabras>\`.`);
  const n = Math.min(Math.max(saltos, 1), 3);
  const cerca = vecindario(grafo, nota.id, n);
  const lineas = [`# Alrededor de ${nota.titulo} [${nota.id}]`];
  const relaciones = pieDeEnlaces(grafo, nota).filter((l) => !l.startsWith('Enlaza') && !l.startsWith('Enlazada'));
  lineas.push(...relaciones);
  for (let d = 1; d <= n; d++) {
    const aEsta = [...cerca].filter(([, dist]) => dist === d).map(([v]) => grafo.notas.get(v)).filter((v): v is Nota => !!v);
    if (aEsta.length === 0) continue;
    lineas.push('', `## A ${d} ${d === 1 ? 'salto' : 'saltos'} (${aEsta.length})`);
    lineas.push(...aEsta.sort((a, b) => a.id.localeCompare(b.id)).map((v) => `- [${v.id}] ${v.descripcion}${v.estado === 'obsoleta' ? ' (obsoleta)' : ''}`));
  }
  if (cerca.size === 0) lineas.push('No tiene notas enlazadas.');
  const texto = lineas.join('\n');
  await registrarActividad(nombre, 'buscar', [nota.id], { consulta: `vecinos ${nota.id}`, tokens: tokensDe(texto) });
  return texto;
}

/* ── Escribir ───────────────────────────────────────────────────────── */

export interface EntradaNota {
  id?: string;
  titulo: string;
  tipo: Tipo;
  descripcion: string;
  contenido: string;
  tags?: string[];
  estado?: Estado;
  alias?: string[];
  fuente?: string[];
  verificado?: string;
  validoDesde?: string;
  validoHasta?: string;
  relaciones?: Partial<Record<Relacion, string[]>>;
  origen?: string;
  /** al actualizar: la versión que se leyó (sale en la ficha). Si otra sesión la cambió entre tanto, se unen los dos */
  version?: string;
  /** escribe aunque ya exista una nota con casi el mismo título */
  forzar?: boolean;
}

// Los agentes escriben "descripcion: algo: con dos puntos" y eso no es YAML válido.
// Si el YAML falla, cada línea es clave: valor cortando en el primer ":".
function frontmatterTolerante(texto: string): Record<string, unknown> {
  try {
    return (parse(texto) ?? {}) as Record<string, unknown>;
  } catch {
    const fm: Record<string, unknown> = {};
    for (const linea of texto.split(/\r?\n/)) {
      const m = linea.match(/^([a-z_]+):\s*(.*)$/);
      if (!m) continue;
      const valor = m[2].trim();
      fm[m[1]] = /^\[.*\]$/.test(valor)
        ? valor.slice(1, -1).split(',').map((t) => t.trim().replace(/^["']|["']$/g, '')).filter(Boolean)
        : valor.replace(/^["'](.*)["']$/, '$1');
    }
    return fm;
  }
}

const FORMATO_NOTA = `---
titulo: Caché de consultas con vencimiento corto
tipo: decision
descripcion: Las consultas se guardan 10 minutos; reemplaza la caché sin vencimiento que servía datos viejos
tags: [rendimiento]
fuente: [src/cache.ts]
---
Qué se decidió y **por qué**, con enlaces a lo relacionado: [[servicio-de-consultas]].`;

export function entradaDesdeTexto(texto: string): EntradaNota {
  const m = texto.replace(/^﻿/, '').match(/^\s*---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) throw new ErrorNota(`La nota debe llegar por la entrada estándar con este formato:\n\n${FORMATO_NOTA}`);
  const fm = frontmatterTolerante(m[1]);
  for (const campo of ['titulo', 'tipo', 'descripcion']) {
    if (!fm[campo]) throw new ErrorNota(`Falta "${campo}" en el frontmatter. Formato:\n\n${FORMATO_NOTA}`);
  }
  const lista = (v: unknown): string[] | undefined =>
    Array.isArray(v) ? v.map(String).filter(Boolean) : v === undefined || v === null || v === '' ? undefined : [String(v)];
  const fecha = (v: unknown): string | undefined => {
    if (v === undefined || v === null || v === '') return undefined;
    const s = v instanceof Date ? v.toISOString().slice(0, 10) : String(v);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new ErrorNota(`Fecha no válida: "${s}". Usa AAAA-MM-DD (ej. ${hoy()}).`);
    return s;
  };
  return {
    id: fm.id ? String(fm.id) : undefined,
    version: fm.version ? String(fm.version) : undefined,
    titulo: String(fm.titulo),
    tipo: String(fm.tipo) as Tipo,
    descripcion: String(fm.descripcion),
    contenido: m[2].trim(),
    tags: lista(fm.tags),
    estado: fm.estado ? (String(fm.estado) as Estado) : undefined,
    alias: lista(fm.alias),
    fuente: lista(fm.fuente),
    verificado: fecha(fm.verificado),
    validoDesde: fecha(fm.valido_desde),
    validoHasta: fecha(fm.valido_hasta),
    relaciones: relacionesDe(fm),
  };
}

function validarEntrada(entrada: EntradaNota): string {
  if (!TIPOS.includes(entrada.tipo)) throw new ErrorNota(`Tipo no válido: "${entrada.tipo}". Usa uno de: ${TIPOS.join(', ')}.`);
  if (entrada.estado && !ESTADOS.includes(entrada.estado)) {
    throw new ErrorNota(`Estado no válido: "${entrada.estado}". Usa uno de: ${ESTADOS.join(', ')}.`);
  }
  const descripcion = entrada.descripcion.trim().replace(/\s+/g, ' ');
  if (!descripcion) throw new ErrorNota('La descripción es obligatoria: es la única línea de la nota que se ve en el mapa.');
  if (descripcion.length > DESCRIPCION_MAXIMA) {
    throw new ErrorNota(
      `La descripción tiene ${descripcion.length} caracteres y el máximo es ${DESCRIPCION_MAXIMA}. ` +
        'Deja una sola frase que permita decidir si abrir la nota; el detalle va en el contenido.',
    );
  }
  if (entrada.contenido.trim().length < CONTENIDO_MINIMO) {
    throw new ErrorNota(`La nota casi no tiene contenido. Escribe qué es y por qué importa (mínimo ${CONTENIDO_MINIMO} caracteres).`);
  }
  rechazarSecretos(`${entrada.titulo}\n${descripcion}\n${entrada.contenido}`);
  return descripcion;
}

function rechazarSecretos(texto: string): void {
  const secretos = buscarSecretos(texto);
  if (!secretos.length) return;
  throw new ErrorNota(
    `No se guardó: la nota parece traer un secreto (${secretos.slice(0, 3).join('; ')}; la línea 1 es el título y la 2 la descripción). ` +
      'Un cerebro nunca guarda claves, tokens ni contraseñas: quítalo y escribe solo dónde vive (por ejemplo «en .env.local»).',
  );
}

function armarNota(id: string, entrada: EntradaNota, descripcion: string, previa: Nota | undefined, estado: Estado): Nota {
  return {
    id,
    titulo: entrada.titulo.trim(),
    tipo: entrada.tipo,
    descripcion,
    estado,
    tags: entrada.tags ?? previa?.tags ?? [],
    creado: previa?.creado || hoy(),
    actualizado: hoy(),
    contenido: entrada.contenido.trim(),
    enlaces: extraerEnlaces(entrada.contenido),
    alias: entrada.alias ?? previa?.alias,
    fuente: entrada.fuente ?? previa?.fuente,
    // quien la escribe hoy la da por cierta hoy
    verificado: entrada.verificado ?? hoy(),
    validoDesde: entrada.validoDesde ?? previa?.validoDesde,
    validoHasta: entrada.validoHasta ?? previa?.validoHasta,
    relaciones: entrada.relaciones ?? previa?.relaciones,
    origen: previa?.origen ?? entrada.origen ?? origenActual(),
    // una nota importada no pertenece al proyecto desde el que se corrió el importador
    proyecto: entrada.origen === 'importacion' ? undefined : (previa?.proyecto ?? proyectoActual()),
    sesion: sesionActual() ?? previa?.sesion,
  };
}

async function despuesDeEscribir(nombre: string): Promise<void> {
  await regenerarMapa(nombre);
  await rotarActividad(nombre);
  await respaldoDiario(nombre);
}

/** Guarda la nota, la deja en el historial y en el registro, y devuelve la que quedó */
async function guardarCambio(nombre: string, nota: Nota, mensaje: string): Promise<Nota> {
  const guardada = await guardarNota(nombre, nota);
  await commit(nombre, mensaje, [`notas/${nota.id}.md`]);
  await registrarActividad(nombre, 'escribir', [nota.id], { versiones: [guardada.version ?? ''] });
  await despuesDeEscribir(nombre);
  return guardada;
}

/** La versión de la nota que esta sesión vio por última vez, si la vio */
async function versionVista(nombre: string, id: string): Promise<string | undefined> {
  const sesion = sesionActual();
  if (!sesion) return undefined;
  const eventos = await leerEventos(nombre);
  for (let i = eventos.length - 1; i >= 0; i--) {
    const e = eventos[i];
    if (e.sesion !== sesion || !e.versiones || (e.accion !== 'leer' && e.accion !== 'escribir')) continue;
    const k = e.notas.indexOf(id);
    if (k >= 0 && e.versiones[k]) return e.versiones[k];
  }
  return undefined;
}

const iguales = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Otra sesión cambió la nota después de que esta la leyó. Se parte de lo que las dos leyeron: lo que cambió cada una
 * se conserva. Si tocaron los mismos renglones no se guarda nada y se devuelve lo que hay, para que decida quien escribe.
 */
async function unirConLaActual(nombre: string, actual: Nota, entrada: EntradaNota, version: string): Promise<EntradaNota> {
  const texto = await textoDeVersion(nombre, actual.id, version);
  let base: Nota | undefined;
  try {
    base = texto === undefined ? undefined : leerNota(actual.id, texto);
  } catch {
    // una versión que no se puede leer no sirve de base
  }
  const union = base && (await unirCambios(base.contenido, actual.contenido, entrada.contenido.trim()));
  if (!base || !union || union.choques) {
    throw new ErrorNota(
      `No se guardó: otra sesión cambió [${actual.id}] después de que la leíste${union?.choques ? ', en los mismos renglones' : ''}. Así está ahora ` +
        `(version: ${actual.version}); intégrala y vuelve a enviarla con esa \`version\`, o cambia solo tu parte con \`editar\`.\n\n${actual.contenido}`,
    );
  }
  const suyo = <K extends 'titulo' | 'descripcion' | 'tags' | 'alias' | 'fuente'>(campo: K): EntradaNota[K] =>
    (entrada[campo] === undefined || iguales(entrada[campo], base[campo]) ? actual[campo] : entrada[campo]) as EntradaNota[K];
  return { ...entrada, contenido: union.texto.trim(), titulo: suyo('titulo') as string, descripcion: suyo('descripcion') as string, tags: suyo('tags'), alias: suyo('alias'), fuente: suyo('fuente') };
}

/** `enLote`: detrás vienen más notas, y los enlaces que falten se dicen al final */
export async function escribir(nombre: string, entrada: EntradaNota, enLote = false): Promise<string> {
  await leerMeta(nombre);
  validarEntrada(entrada);

  return conBloqueo(nombre, async () => {
    const { grafo } = await abrir(nombre);
    const indice = indiceDeNotas(grafo.notas);
    let id = entrada.id ? (resolverEnlace(grafo.notas, indice, entrada.id) ?? slug(entrada.id)) : idDeTitulo(entrada.titulo);
    if (!id) throw new ErrorNota('No se pudo sacar un id del título: usa letras o números.');

    // sin `id` no se actualiza: un título repetido no debe sobrescribir en silencio lo que ya se sabía
    if (!entrada.id && !entrada.forzar) {
      const mismoTitulo = grafo.notas.get(indice.get(slug(entrada.titulo)) ?? '');
      const gemela =
        mismoTitulo ?? [...grafo.notas.values()].find((n) => n.estado !== 'obsoleta' && parecidoDeTitulo(n.titulo, entrada.titulo) >= 0.8);
      if (gemela) {
        throw new ErrorNota(
          `No se guardó: ya existe [${gemela.id}] «${gemela.titulo}»${mismoTitulo ? '' : ', con casi el mismo título'}. ` +
            `Si es la misma idea, agrégale lo nuevo con \`editar\` (id: ${gemela.id}). Si es otra, cambia el título.`,
        );
      }
    }
    // dos títulos distintos pueden dar el mismo id corto
    if (!entrada.id && grafo.notas.has(id)) {
      const largo = slug(entrada.titulo);
      for (let n = 2; grafo.notas.has(id); n++) id = n === 2 && !grafo.notas.has(largo) ? largo : `${idDeTitulo(entrada.titulo, 52)}-${n}`;
    }

    const previa = grafo.notas.get(id);
    let final = entrada;
    let unida = false;
    if (previa && !entrada.forzar) {
      const vista = entrada.version?.trim().slice(0, 10) || (await versionVista(nombre, id));
      if (vista && vista !== previa.version) {
        final = await unirConLaActual(nombre, previa, entrada, vista);
        unida = true;
      } else if (!vista && origenActual() === 'agente' && sesionActual()) {
        throw new ErrorNota(
          `No se guardó: esta sesión no ha leído [${id}], y escribirla la reemplaza entera. Así está ahora (version: ${previa.version}); ` +
            `para cambiar una parte usa \`editar\`, y para reemplazarla envíala completa con esa \`version\`.\n\n${previa.contenido}`,
        );
      }
    }
    const descripcion = validarEntrada(final);

    const nota = await guardarCambio(nombre, armarNota(id, final, descripcion, previa, final.estado ?? 'reciente'), `cerebro: ${previa ? 'actualiza' : 'agrega'} ${id}`);
    const nuevo = (await abrir(nombre)).grafo;
    const respuesta = [`${previa ? 'Actualizada' : 'Creada'} [${id}] en ${nombre} (version: ${nota.version}).`];
    if (unida) respuesta.push('Otra sesión la había cambiado entre tanto: quedaron los dos cambios.');
    respuesta.push(...(await avisosAlGuardar(nombre, nuevo, nota, !previa, enLote)));
    return respuesta.join('\n');
  });
}

/** Lo que quien acaba de guardar debe saber: enlaces que no llevan a nada, notas que quizá digan lo mismo, y la forma */
async function avisosAlGuardar(nombre: string, grafo: Grafo, nota: Nota, esNueva: boolean, enLote = false): Promise<string[]> {
  const avisos: string[] = [];
  const rotos = grafo.rotos.get(nota.id) ?? [];
  if (rotos.length && !enLote) avisos.push(`Enlaces que no llevan a ninguna nota: ${rotos.join(', ')}.`);
  for (const ext of grafo.externos.get(nota.id) ?? []) {
    const e = enlaceExterno(ext, nombresDeCerebros());
    if (e && !(await cargarNotas(e.cerebro)).notas.has(slug(e.id))) avisos.push(`[[${ext}]] apunta a una nota que no existe en ${e.cerebro}.`);
  }
  if (esNueva) {
    // lo que más se le parece: si dice lo mismo sobra una; si dice lo contrario hay que resolverlo
    const parecidas = buscarEnGrafo(grafo, `${nota.titulo} ${nota.descripcion}`, { estricta: true, sinonimos: false }, 5);
    const propio = parecidas.find((r) => r.id === nota.id)?.puntaje ?? 0;
    const dobles = parecidas.filter((r) => r.id !== nota.id && propio > 0 && r.puntaje >= 0.55 * propio).slice(0, 3);
    if (dobles.length) {
      avisos.push(
        `Se parece a ${dobles.map((r) => `[${r.id}] (${r.descripcion})`).join('; ')}. Si dicen lo mismo, basta una: pasa lo nuevo con \`editar\` y retira la otra con \`estado\`. ` +
          'Si dicen lo contrario, lo decide el usuario.',
      );
    }
  }
  avisos.push(...avisosDeForma(nota.descripcion, nota.contenido));
  return avisos;
}

/* ── Editar por partes ──────────────────────────────────────────────── */

export interface CambiosDeNota {
  /** reemplazos exactos: `de` debe estar una sola vez en la nota */
  cambios?: { de: string; a: string }[];
  /** texto que se suma al final de la nota, o al final de `seccion` */
  agregar?: string;
  seccion?: string;
  descripcion?: string;
  titulo?: string;
  tags?: string[];
  alias?: string[];
  fuente?: string[];
  validoHasta?: string;
}

function contar(texto: string, parte: string): number {
  let veces = 0;
  for (let i = texto.indexOf(parte); i >= 0; i = texto.indexOf(parte, i + parte.length)) veces++;
  return veces;
}

/**
 * Cambia solo una parte de la nota. No hay que haberla leído completa ni volver a escribirla: se aplica sobre lo que
 * haya en ese momento, así que dos sesiones que tocan partes distintas no se estorban.
 */
export async function editar(nombre: string, pedido: string, c: CambiosDeNota): Promise<string> {
  await leerMeta(nombre);
  return conBloqueo(nombre, async () => {
    const { grafo } = await abrir(nombre);
    const id = resolverEnlace(grafo.notas, indiceDeNotas(grafo.notas), pedido);
    const previa = id ? grafo.notas.get(id) : undefined;
    if (!previa) {
      const parecidas = buscarEnGrafo(grafo, pedido.replace(/-/g, ' '), {}, 3).map((r) => r.id);
      throw new ErrorNota(`[${pedido}] no existe en ${nombre}.${parecidas.length ? ` Quizás: ${parecidas.join(', ')}.` : ''}`);
    }
    let contenido = previa.contenido;
    for (const { de, a } of c.cambios ?? []) {
      if (!de) throw new ErrorNota('Cada cambio lleva en `de` el texto que se reemplaza. Para sumar texto usa `agregar`.');
      const veces = contar(contenido, de);
      if (veces !== 1) {
        throw new ErrorNota(
          veces === 0
            ? `No se guardó: «${de.slice(0, 80)}» no está tal cual en [${previa.id}]. Así está ahora:\n\n${recortarNota(contenido, 6000)}`
            : `No se guardó: «${de.slice(0, 80)}» está ${veces} veces en [${previa.id}]. Incluye más texto alrededor para que sea una sola.`,
        );
      }
      contenido = contenido.replace(de, () => a);
    }
    if (c.agregar?.trim()) {
      const nuevo = c.agregar.trim();
      if (c.seccion) {
        const buscada = slug(c.seccion);
        const partes = secciones(contenido);
        const parte = partes.find((p) => slug(p.titulo) === buscada) ?? partes.find((p) => p.titulo && slug(p.titulo).includes(buscada));
        if (!parte) throw new ErrorNota(`[${previa.id}] no tiene la sección "${c.seccion}". Secciones: ${partes.map((p) => p.titulo).filter(Boolean).join(' | ') || '(ninguna)'}.`);
        contenido = contenido.replace(parte.texto, () => `${parte.texto}\n${/^[-*\d]/.test(nuevo) ? '' : '\n'}${nuevo}`);
      } else contenido = `${contenido.trimEnd()}\n${/^[-*]/.test(nuevo) && /\n[-*] [^\n]*$/.test(`\n${contenido.trimEnd()}`) ? '' : '\n'}${nuevo}`;
    }
    const entrada: EntradaNota = {
      ...previa,
      relaciones: previa.relaciones,
      titulo: c.titulo?.trim() || previa.titulo,
      descripcion: c.descripcion ?? previa.descripcion,
      contenido,
      tags: c.tags ?? previa.tags,
      alias: c.alias ? [...new Set([...(previa.alias ?? []), ...c.alias])] : previa.alias,
      fuente: c.fuente ?? previa.fuente,
      validoHasta: c.validoHasta ?? previa.validoHasta,
      verificado: hoy(),
    };
    if (iguales([entrada.contenido, entrada.descripcion, entrada.titulo, entrada.tags, entrada.alias, entrada.fuente, entrada.validoHasta], [previa.contenido, previa.descripcion, previa.titulo, previa.tags, previa.alias, previa.fuente, previa.validoHasta])) {
      throw new ErrorNota('No hay nada que cambiar: envía `cambios`, `agregar` o un campo nuevo.');
    }
    // una nota vieja puede tener una descripción más larga que el tope de hoy: eso no impide corregirle otra parte
    const descripcion = c.descripcion === undefined ? (rechazarSecretos(`${entrada.titulo}\n${entrada.descripcion}\n${contenido}`), previa.descripcion) : validarEntrada(entrada);
    const nota = await guardarCambio(nombre, armarNota(previa.id, entrada, descripcion, previa, previa.estado === 'obsoleta' ? 'reciente' : previa.estado), `cerebro: edita ${previa.id}`);
    const nuevo = (await abrir(nombre)).grafo;
    return [`Editada [${previa.id}] en ${nombre} (version: ${nota.version}).`, ...(await avisosAlGuardar(nombre, nuevo, nota, false))].join('\n');
  });
}

/* ── Cerrar la sesión ───────────────────────────────────────────────── */

const SEPARADOR_NOTAS = /^={3,}\s*$/m;

/**
 * Antes de terminar una sesión. Sin texto dice qué vale la pena guardar y qué se guardó ya; con texto, guarda varias
 * notas de una vez (separadas por una línea ===).
 */
export async function cerrar(nombre: string, texto: string): Promise<string> {
  await leerMeta(nombre);
  if (!texto.trim()) {
    const sesion = sesionActual();
    const propias = (await leerEventos(nombre)).filter((e) => e.accion === 'escribir' && sesion && e.sesion === sesion).flatMap((e) => e.notas);
    return [
      propias.length ? `Esta sesión ya guardó en ${nombre}: ${[...new Set(propias)].join(', ')}.` : `Esta sesión no ha guardado nada en ${nombre}.`,
      '',
      'Sirve a una sesión futura lo que no se puede sacar del repositorio: una decisión con su porqué y lo que se descartó, algo que costó ' +
        'descubrir (una trampa, una causa, un límite), una preferencia o corrección del usuario, y en qué quedó un trabajo que se retomará. ' +
        'Lo que el código o el historial ya dicen no hace falta. Si no hay nada así, no se guarda nada.',
      '',
      'Si ya hay una nota del tema, se le agrega con `editar`. Las nuevas se pueden enviar juntas a `cerrar`, separadas por una línea ===:',
      '',
      FORMATO_NOTA,
      '===',
      '---',
      'titulo: …',
      '---',
      '…',
    ].join('\n');
  }
  const partes = texto.split(SEPARADOR_NOTAS).map((p) => p.trim()).filter(Boolean);
  const lineas: string[] = [];
  const ids: string[] = [];
  let guardadas = 0;
  for (const [i, parte] of partes.entries()) {
    try {
      const r = await escribir(nombre, { ...entradaDesdeTexto(parte), estado: 'reciente' }, true);
      lineas.push(r);
      ids.push(/\[([a-z0-9-]+)\]/.exec(r)?.[1] ?? '');
      guardadas++;
    } catch (e) {
      lineas.push(`Nota ${i + 1} no guardada: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  // unas se enlazan con otras del mismo lote: solo al final se sabe cuáles no llevan a nada
  const { rotos } = (await abrir(nombre)).grafo;
  const faltan = [...new Set(ids.flatMap((id) => rotos.get(id) ?? []))];
  if (faltan.length) lineas.push(`Enlaces que no llevan a ninguna nota: ${faltan.join(', ')}.`);
  lineas.push('', `${guardadas} de ${partes.length} notas guardadas en ${nombre}.`);
  return lineas.join('\n');
}

/* ── Etiquetas y estado ─────────────────────────────────────────────── */

/** etiquetas vagas que no separan temas: se quitan al poner el tema */
const ETIQUETAS_VAGAS = new Set(['feedback', 'preferencias', 'convenciones']);

/**
 * Pone a cada nota su tema como primera etiqueta y quita las vagas; las demás etiquetas se conservan. No toca el
 * contenido, el estado ni la fecha de actualización (ordenar etiquetas no es actualizar la nota) y no cuenta como
 * actividad de agentes. `mapaTemas`: id -> tema.
 */
export async function etiquetar(nombre: string, mapaTemas: Record<string, string>): Promise<string> {
  return conBloqueo(nombre, async () => {
    const { grafo } = await abrir(nombre);
    const cambiadas: string[] = [];
    const faltantes: string[] = [];
    for (const [id, tema] of Object.entries(mapaTemas)) {
      const nota = grafo.notas.get(id);
      if (!nota) {
        faltantes.push(id);
        continue;
      }
      const tags = [tema, ...nota.tags.filter((t) => t !== tema && !ETIQUETAS_VAGAS.has(t))];
      if (tags.join('|') === nota.tags.join('|')) continue;
      await guardarNota(nombre, { ...nota, tags });
      cambiadas.push(id);
    }
    if (cambiadas.length) {
      await commit(nombre, `cerebro: ordena etiquetas de ${cambiadas.length} notas`, cambiadas.map((id) => `notas/${id}.md`));
      await regenerarMapa(nombre);
    }
    return [`Etiquetas ordenadas en ${cambiadas.length} notas.`, faltantes.length ? `No existen: ${faltantes.join(', ')}` : '']
      .filter(Boolean)
      .join('\n');
  });
}

export async function cambiarEstado(nombre: string, ids: string[], estado: Estado, fusionadaEn?: string): Promise<string> {
  return conBloqueo(nombre, async () => {
    const { grafo } = await abrir(nombre);
    if (fusionadaEn && !grafo.notas.has(fusionadaEn)) {
      throw new ErrorNota(`No existe la nota destino [${fusionadaEn}]. Revisa el id con \`buscar\`.`);
    }
    const cambiadas: string[] = [];
    const faltantes: string[] = [];
    for (const id of ids) {
      const nota = grafo.notas.get(id);
      if (!nota) {
        faltantes.push(id);
        continue;
      }
      await guardarNota(nombre, {
        ...nota,
        estado,
        fusionadaEn: estado === 'obsoleta' ? fusionadaEn : undefined,
        actualizado: hoy(),
        // consolidar es confirmar: la nota vale desde hoy, y si había vencido deja de tener fecha
        verificado: estado === 'consolidada' ? hoy() : nota.verificado,
        validoHasta: estado === 'consolidada' && vencida(nota) ? undefined : nota.validoHasta,
      });
      cambiadas.push(id);
    }
    if (cambiadas.length) {
      await commit(nombre, `cerebro: marca ${estado} ${cambiadas.slice(0, 6).join(', ')}${cambiadas.length > 6 ? '…' : ''}`, cambiadas.map((id) => `notas/${id}.md`));
      await registrarActividad(nombre, 'estado', cambiadas);
      await despuesDeEscribir(nombre);
    }
    return [
      cambiadas.length ? `Marcadas ${estado}: ${cambiadas.join(', ')}` : 'Ninguna nota cambió.',
      faltantes.length ? `No existen: ${faltantes.join(', ')}. Revisa los ids con \`buscar\`.` : '',
    ]
      .filter(Boolean)
      .join('\n');
  });
}

/* ── Importar en lote ───────────────────────────────────────────────── */

/**
 * Siembra muchas notas de una vez: se validan todas, se escriben, y el mapa y el commit se hacen una sola vez.
 * Así los enlaces entre notas del mismo lote se resuelven sin importar el orden.
 */
export async function importarLote(nombre: string, entradas: EntradaNota[], estado: Estado = 'consolidada', origen = 'importacion'): Promise<string> {
  await leerMeta(nombre);
  const descripciones = entradas.map((e, i) => {
    try {
      return validarEntrada(e);
    } catch (err) {
      throw new ErrorNota(`Nota ${i + 1} («${e.titulo}»): ${err instanceof Error ? err.message : String(err)}`);
    }
  });
  const vistos = new Map<string, string>();
  for (const e of entradas) {
    const id = e.id ? slug(e.id) : slug(e.titulo);
    if (!id) throw new ErrorNota(`«${e.titulo}»: no se pudo sacar un id del título.`);
    if (vistos.has(id)) throw new ErrorNota(`Dos notas del lote dan el mismo id [${id}]: «${vistos.get(id)}» y «${e.titulo}».`);
    vistos.set(id, e.titulo);
  }
  return conBloqueo(nombre, async () => {
    const { grafo } = await abrir(nombre);
    const ids: string[] = [];
    for (const [i, e] of entradas.entries()) {
      const id = e.id ? slug(e.id) : slug(e.titulo);
      await guardarNota(nombre, armarNota(id, { origen, ...e }, descripciones[i], grafo.notas.get(id), e.estado ?? estado));
      ids.push(id);
    }
    await commit(nombre, `cerebro: siembra ${entradas.length} notas`);
    await registrarActividad(nombre, 'escribir', ids.slice(0, 50));
    await despuesDeEscribir(nombre);
    const nuevo = (await abrir(nombre)).grafo;
    const avisos: string[] = [];
    for (const id of ids) {
      const rotos = nuevo.rotos.get(id);
      if (rotos?.length) avisos.push(`[${id}] enlaza a notas que no existen: ${rotos.join(', ')}`);
    }
    const sueltas = nuevo.aristas.filter((a) => a.clase === 'hub' && ids.includes(a.origen)).map((a) => a.origen);
    if (sueltas.length) avisos.push(`Sin conexiones: ${sueltas.join(', ')}`);
    return [...avisos, `Importadas ${entradas.length} notas en ${nombre} (${estado}).`].join('\n');
  });
}
