// Lo que la persona hace desde Orbis: escribir, capturar, llevar un diario, ver el historial de una nota y volver a
// una versión, y las vistas que ordenan el cerebro en el tiempo (bitácora, decisiones, resumen de la semana).
// Todo pasa por `escribir` y `cambiarEstado`: las mismas reglas que para los agentes (secretos, duplicados, avisos).
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { historialAlDia, leerEventos, leerMeta, rutaCerebro, type Evento } from './almacen.ts';
import { abrir, escribir, type EntradaNota } from './consultas.ts';
import { pendientesDe } from './mantenimiento.ts';
import { ErrorNota, hoy, leerNota, slug, vencida } from './nota.ts';
import type { Autor, Bitacora, Decision, FichaCorta, NotaDelDia, Resumen, Revision, SesionDelDia, Version } from './edicion-tipos.ts';
import { ESTADOS, RELACIONES, TIPOS, type Estado, type Nota, type Relacion, type Tipo } from './tipos.ts';

export type { Autor, Bitacora, Decision, FichaCorta, NotaDelDia, Resumen, Revision, SesionDelDia, Version };

/** Proyecto con el que quedan firmados los cambios hechos desde la app: así no se confunden con un agente. */
export const PROYECTO_PERSONA = 'persona';

/* ── Validar lo que llega de la app ─────────────────────────────────── */

function textoDe(v: unknown, campo: string, max = 20000): string {
  if (typeof v !== 'string') throw new ErrorNota(`Falta «${campo}».`);
  if (v.length > max) throw new ErrorNota(`«${campo}» es demasiado largo.`);
  return v;
}

// Un campo que llega (aunque vacío) reemplaza al anterior: así se puede borrar un alias o una relación. Si no
// llega, se conserva lo que tenía la nota.
function listaDe(v: unknown): string[] | undefined {
  if (v === undefined || v === null) return undefined;
  const crudo = Array.isArray(v) ? v.map(String) : String(v).split(',');
  return crudo.map((t) => t.trim()).filter(Boolean).slice(0, 40);
}

function fechaDe(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (v === '') return '';
  const s = String(v);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new ErrorNota(`Fecha no válida: «${s}». Usa AAAA-MM-DD.`);
  return s;
}

/** Arma una entrada de nota desde el formulario de la app (JSON), validando cada campo. */
export function entradaDesdeFormulario(datos: Record<string, unknown>): EntradaNota {
  const tipo = textoDe(datos.tipo, 'tipo', 40) as Tipo;
  if (!TIPOS.includes(tipo)) throw new ErrorNota(`Tipo no válido: «${tipo}».`);
  const estado = datos.estado === undefined ? undefined : (textoDe(datos.estado, 'estado', 40) as Estado);
  if (estado && !ESTADOS.includes(estado)) throw new ErrorNota(`Estado no válido: «${estado}».`);
  let relaciones: Partial<Record<Relacion, string[]>> | undefined;
  if (datos.relaciones && typeof datos.relaciones === 'object') {
    relaciones = {};
    const rel = datos.relaciones as Record<string, unknown>;
    for (const r of RELACIONES) {
      const ids = listaDe(rel[r])?.map(slug).filter(Boolean);
      if (ids?.length) relaciones[r] = ids;
    }
  }
  return {
    id: typeof datos.id === 'string' && datos.id ? slug(datos.id) : undefined,
    titulo: textoDe(datos.titulo, 'título', 200).trim(),
    tipo,
    descripcion: textoDe(datos.descripcion, 'descripción', 400),
    contenido: textoDe(datos.contenido, 'contenido', 200000),
    tags: listaDe(datos.tags)?.map(slug).filter(Boolean),
    estado,
    alias: listaDe(datos.alias),
    fuente: listaDe(datos.fuente),
    version: typeof datos.version === 'string' ? datos.version : undefined,
    validoHasta: fechaDe(datos.validoHasta),
    relaciones,
    forzar: datos.forzar === true,
  };
}

/** La primera línea de la respuesta de `escribir` dice el id: «Creada [id] en …». */
export function idDeRespuesta(respuesta: string): string | undefined {
  return /\[([a-z0-9-]+)\]/.exec(respuesta)?.[1];
}

/* ── Captura rápida y diario ────────────────────────────────────────── */

const horaLocal = (d = new Date()) => d.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', hour12: false });

/**
 * Una idea en segundos: la primera línea es el título, la primera frase la descripción, y queda como reciente
 * para ordenarla después. Si el título ya existe, se le agrega la hora en vez de pisar la otra nota.
 */
export async function capturar(nombre: string, texto: string): Promise<{ id: string; mensaje: string }> {
  const limpio = texto.replace(/\r/g, '').trim();
  if (limpio.length < 3) throw new ErrorNota('Escribe la idea antes de guardarla.');
  const [primera, ...lineas] = limpio.split('\n');
  const titulo = primera.trim().length > 80 ? `${primera.trim().slice(0, 77).replace(/\s+\S*$/, '')}…` : primera.trim();
  // la primera línea es el título; la primera frase de lo que sigue, la descripción
  const resto = lineas.join('\n').trim();
  const frase = resto ? (resto.match(/^[\s\S]*?[.!?](\s|$)/)?.[0] ?? resto).replace(/\s+/g, ' ').trim() : primera.trim();
  const descripcion = frase.length > 140 ? `${frase.slice(0, 137).replace(/\s+\S*$/, '')}…` : frase;
  // una idea corta no llega al mínimo de contenido: se completa con cuándo se capturó, que es verdad y sirve
  const cuerpo = resto || primera.trim();
  const contenido = cuerpo.length >= 30 ? cuerpo : `${cuerpo}\n\nCapturada desde Orbis el ${hoy()} a las ${horaLocal()}, sin ordenar todavía.`;
  const base: EntradaNota = { titulo, tipo: 'contexto', descripcion, contenido, tags: ['captura'], estado: 'reciente' };
  let mensaje: string;
  try {
    mensaje = await escribir(nombre, base);
  } catch (e) {
    if (!(e instanceof ErrorNota) || !/ya existe/.test(e.message)) throw e;
    mensaje = await escribir(nombre, { ...base, titulo: `${titulo} (${hoy()} ${horaLocal()})`, forzar: true });
  }
  return { id: idDeRespuesta(mensaje) ?? slug(titulo), mensaje };
}

export const idDiario = (fecha: string) => `diario-${fecha}`;

function fechaLarga(fecha: string): string {
  const [a, m, d] = fecha.split('-').map(Number);
  return new Date(a, m - 1, d).toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

/** El diario de un día: una nota por fecha, escrita por la persona, que queda consolidada. */
export async function escribirDiario(nombre: string, fecha: string, texto: string): Promise<string> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new ErrorNota('Fecha no válida.');
  const limpio = texto.replace(/\r/g, '').trim();
  if (!limpio) throw new ErrorNota('El diario está vacío.');
  const contenido = limpio.length >= 30 ? limpio : `${limpio}\n\n(Anotado en el diario del ${fecha}.)`;
  const resumen = limpio.split('\n').find((l) => l.trim())?.trim() ?? '';
  return escribir(nombre, {
    id: idDiario(fecha),
    titulo: `Diario del ${fechaLarga(fecha)}`,
    tipo: 'estado',
    descripcion: resumen.length > 140 ? `${resumen.slice(0, 137).replace(/\s+\S*$/, '')}…` : resumen || `Lo del ${fecha}`,
    contenido,
    tags: ['diario'],
    estado: 'consolidada',
    validoDesde: fecha,
    forzar: true,
  });
}

/* ── Historial de una nota ──────────────────────────────────────────── */

function git(dir: string, args: string[]): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile('git', ['-C', dir, '-c', 'core.quotepath=off', ...args], { maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (error, stdout) =>
      resolve(error ? undefined : stdout),
    );
  });
}



/** Quién hizo un cambio: el evento de actividad más cercano en el tiempo para esa nota lo dice. */
function autorDe(fecha: string, mensaje: string, eventos: Evento[]): Pick<Version, 'autor' | 'sesion' | 'proyecto'> {
  const t = new Date(fecha).getTime();
  let mejor: Evento | undefined;
  let distancia = 90_000;
  for (const e of eventos) {
    const d = Math.abs(new Date(e.ts).getTime() - t);
    if (d <= distancia) {
      mejor = e;
      distancia = d;
    }
  }
  if (mejor) {
    if (mejor.proyecto === PROYECTO_PERSONA) return { autor: 'persona', proyecto: mejor.proyecto };
    return mejor.sesion ? { autor: 'agente', sesion: mejor.sesion, proyecto: mejor.proyecto } : { autor: 'persona', proyecto: mejor.proyecto };
  }
  if (/import|siembra|sembr/i.test(mensaje)) return { autor: 'importacion' };
  return { autor: 'sistema' };
}

export async function versionesDeNota(nombre: string, id: string, cuantas = 40): Promise<Version[]> {
  await leerMeta(nombre);
  const dir = rutaCerebro(nombre);
  await historialAlDia(nombre);
  if (!existsSync(join(dir, '.git'))) return [];
  const salida = await git(dir, ['log', `-n${cuantas}`, '--format=%H%x1f%h%x1f%aI%x1f%s', '--', `notas/${slug(id)}.md`]);
  if (!salida) return [];
  const eventos = (await leerEventos(nombre)).filter((e) => (e.accion === 'escribir' || e.accion === 'estado') && e.notas.includes(slug(id)));
  return salida
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [hash, corto, fecha, mensaje] = l.split('\x1f');
      return { hash, corto, fecha, mensaje, ...autorDe(fecha, mensaje, eventos) };
    });
}

const HASH = /^[0-9a-f]{7,40}$/;

/** La nota tal como estaba en una versión. */
export async function notaEnVersion(nombre: string, id: string, hash: string): Promise<Nota> {
  if (!HASH.test(hash)) throw new ErrorNota('Versión no válida.');
  const ruta = `notas/${slug(id)}.md`;
  await historialAlDia(nombre);
  const crudo = await git(rutaCerebro(nombre), ['show', `${hash}:${ruta}`]);
  if (crudo === undefined) throw new ErrorNota(`La nota [${id}] no existía en esa versión.`);
  return leerNota(slug(id), crudo);
}

/** Vuelve a una versión escribiéndola de nuevo: el historial no se reescribe, se agrega un cambio. */
export async function restaurarVersion(nombre: string, id: string, hash: string): Promise<string> {
  const vieja = await notaEnVersion(nombre, id, hash);
  const { grafo } = await abrir(nombre);
  const actual = grafo.notas.get(vieja.id);
  return escribir(nombre, {
    id: vieja.id,
    titulo: vieja.titulo,
    tipo: vieja.tipo,
    descripcion: vieja.descripcion,
    contenido: vieja.contenido,
    tags: vieja.tags,
    alias: vieja.alias,
    fuente: vieja.fuente,
    validoDesde: vieja.validoDesde,
    validoHasta: vieja.validoHasta,
    relaciones: vieja.relaciones ?? {},
    // volver atrás el texto no cambia si ya estaba revisada o retirada
    estado: actual?.estado ?? vieja.estado,
    forzar: true,
  });
}

/* ── Bitácora de un día ─────────────────────────────────────────────── */

const diaLocal = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};




export async function bitacora(nombre: string, fecha = diaLocal(new Date().toISOString())): Promise<Bitacora> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new ErrorNota('Fecha no válida.');
  const { grafo } = await abrir(nombre);
  const eventos = await leerEventos(nombre);
  const porSesion = new Map<string, SesionDelDia>();
  const dias = new Set<string>();
  for (const e of eventos) {
    const dia = diaLocal(e.ts);
    dias.add(dia);
    if (dia !== fecha) continue;
    const persona = e.proyecto === PROYECTO_PERSONA;
    const clave = persona ? 'persona' : (e.sesion ?? `proceso-${e.pid}`);
    let s = porSesion.get(clave);
    if (!s) {
      s = { id: clave, proyecto: e.proyecto, persona, inicio: e.ts, fin: e.ts, leidas: [], escritas: [], cambiadas: [], sugeridas: [], mapas: 0, busquedas: [], tokens: 0 };
      porSesion.set(clave, s);
    }
    s.fin = e.ts;
    s.tokens += e.tokens ?? 0;
    const agregar = (lista: string[]) => e.notas.forEach((n) => !lista.includes(n) && lista.push(n));
    const accion = e.accion as string;
    if (accion === 'leer') agregar(s.leidas);
    else if (accion === 'escribir') agregar(s.escritas);
    else if (accion === 'estado') agregar(s.cambiadas);
    else if (accion === 'sugerir') agregar(s.sugeridas);
    else if (accion === 'mapa') s.mapas++;
    else if (accion === 'buscar' && e.consulta && !e.consulta.startsWith('vecinos ')) s.busquedas.push({ consulta: e.consulta, resultados: e.notas.length });
  }
  const notas: NotaDelDia[] = [];
  for (const n of grafo.notas.values()) {
    dias.add(n.actualizado);
    if (n.creado) dias.add(n.creado);
    if ((n.actualizado === fecha || n.creado === fecha) && n.id !== idDiario(fecha)) {
      notas.push({ id: n.id, titulo: n.titulo, tipo: n.tipo, descripcion: n.descripcion, estado: n.estado, origen: n.origen, nueva: n.creado === fecha });
    }
  }
  notas.sort((a, b) => Number(b.nueva) - Number(a.nueva) || a.titulo.localeCompare(b.titulo));
  const d = grafo.notas.get(idDiario(fecha));
  return {
    fecha,
    sesiones: [...porSesion.values()].sort((a, b) => a.inicio.localeCompare(b.inicio)),
    notas,
    diario: d ? { id: d.id, contenido: d.contenido, actualizado: d.actualizado } : undefined,
    dias: [...dias].filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)).sort().reverse().slice(0, 90),
  };
}

/* ── Línea de tiempo de decisiones ──────────────────────────────────── */


/**
 * Cuándo se tomó: la fecha de vigencia si la tiene; si no, una fecha escrita en el id o el título (muchas notas
 * importadas la llevan, como «dia-2026-10-27»); y si no, el día en que se creó la nota.
 */
function fechaDeDecision(n: Nota): string {
  if (n.validoDesde) return n.validoDesde;
  const escrita = /(20\d{2}-[01]\d-[0-3]\d)/.exec(`${n.id} ${n.titulo}`)?.[1];
  const creada = n.creado || n.actualizado;
  return escrita && escrita <= creada ? escrita : creada;
}

export async function decisiones(nombre: string): Promise<Decision[]> {
  const { grafo } = await abrir(nombre);
  const todas = [...grafo.notas.values()];
  const inversa = (rel: Relacion, id: string) => todas.filter((o) => o.relaciones?.[rel]?.includes(id)).map((o) => o.id);
  return todas
    .filter((n) => n.tipo === 'decision')
    .map((n) => ({
      id: n.id,
      titulo: n.titulo,
      descripcion: n.descripcion,
      estado: n.estado,
      fecha: fechaDeDecision(n),
      tema: n.tags[0],
      origen: n.origen,
      reemplaza: n.relaciones?.reemplaza ?? [],
      reemplazadaPor: [...new Set([...inversa('reemplaza', n.id), ...todas.filter((o) => o.id !== n.id && n.fusionadaEn === o.id).map((o) => o.id)])],
      contradice: n.relaciones?.contradice ?? [],
      contradichaPor: inversa('contradice', n.id),
      dependeDe: n.relaciones?.depende_de ?? [],
      fusionadaEn: n.fusionadaEn,
      vencida: vencida(n),
    }))
    .sort((a, b) => b.fecha.localeCompare(a.fecha) || a.titulo.localeCompare(b.titulo));
}

/* ── Resumen de la semana ───────────────────────────────────────────── */




function ficha(n: Nota, motivo?: string): FichaCorta {
  return { id: n.id, titulo: n.titulo, tipo: n.tipo, descripcion: n.descripcion, estado: n.estado, actualizado: n.actualizado, motivo };
}

async function leerRevision(nombre: string): Promise<Revision | undefined> {
  try {
    const crudo = JSON.parse(await readFile(join(rutaCerebro(nombre), '.revision.json'), 'utf8')) as Record<string, unknown>;
    const t = (v: unknown) => (typeof v === 'string' ? v : undefined);
    return {
      fecha: t(crudo.fecha),
      verificar: t(crudo.verificar),
      consolidar: t(crudo.consolidar),
      podar: t(crudo.podar),
      alias: Array.isArray(crudo.alias) ? crudo.alias.map(String).slice(0, 50) : undefined,
    };
  } catch {
    return undefined;
  }
}

export async function resumenSemanal(nombre: string, dias = 7): Promise<Resumen> {
  const { grafo } = await abrir(nombre);
  const desde = new Date(Date.now() - dias * 86400000).toISOString().slice(0, 10);
  const hasta = hoy();
  const vivas = [...grafo.notas.values()].filter((n) => n.estado !== 'obsoleta');
  const recientes = (a: Nota, b: Nota) => b.actualizado.localeCompare(a.actualizado);
  const enVentana = vivas.filter((n) => n.actualizado >= desde && !n.id.startsWith('diario-')).sort(recientes);
  const choques: Resumen['choques'] = [];
  for (const n of vivas) {
    for (const otro of n.relaciones?.contradice ?? []) {
      const o = grafo.notas.get(otro);
      if (o && o.estado !== 'obsoleta' && !choques.some((c) => c.a.id === o.id && c.b.id === n.id)) choques.push({ a: ficha(n), b: ficha(o) });
    }
  }
  const eventos = (await leerEventos(nombre)).filter((e) => e.ts.slice(0, 10) >= desde && e.proyecto !== PROYECTO_PERSONA);
  const lecturas = new Map<string, number>();
  const sinResultado = new Set<string>();
  let busquedas = 0;
  let sugeridas = 0;
  let tokens = 0;
  for (const e of eventos) {
    tokens += e.tokens ?? 0;
    const accion = e.accion as string;
    if (accion === 'leer') e.notas.forEach((id) => lecturas.set(id, (lecturas.get(id) ?? 0) + 1));
    if (accion === 'sugerir') sugeridas += e.notas.length;
    if (accion === 'buscar' && e.consulta && !e.consulta.startsWith('vecinos ')) {
      busquedas++;
      if (!e.notas.length) sinResultado.add(e.consulta);
    }
  }
  return {
    desde,
    hasta,
    aprendido: enVentana.filter((n) => n.origen === 'agente').map((n) => ficha(n)),
    tuyas: enVentana.filter((n) => n.origen === 'persona').map((n) => ficha(n)),
    porDecidir: pendientesDe(grafo)
      .filter((p) => p.motivo === 'repetida' || p.motivo === 'reemplazada')
      .flatMap((p) => {
        const n = grafo.notas.get(p.id);
        const otra = grafo.notas.get(p.otra ?? '');
        return n && otra ? [ficha(n, `${p.motivo === 'repetida' ? 'parece la misma que' : 'la reemplaza'} «${otra.titulo}»`)] : [];
      }),
    porComprobar: vivas
      .filter((n) => vencida(n))
      .sort(recientes)
      .map((n) => ficha(n, `vencida desde el ${n.validoHasta}`)),
    choques,
    uso: {
      sesiones: new Set(eventos.map((e) => e.sesion ?? `p${e.pid}`)).size,
      lecturas: [...lecturas.values()].reduce((s, v) => s + v, 0),
      busquedas,
      sugeridas,
      tokens,
      masLeidas: [...lecturas]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([id, veces]) => ({ id, titulo: grafo.notas.get(id)?.titulo ?? id, veces })),
      sinResultado: [...sinResultado].slice(0, 10),
    },
    revision: await leerRevision(nombre),
  };
}
