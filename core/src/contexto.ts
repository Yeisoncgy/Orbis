// Memoria que llega sola: qué notas tocan un archivo, marcar las que un cambio pudo dejar viejas, aprender alias
// de lo que los agentes buscaron y no encontraron, y medir si las sugerencias sirven.
import { resolve, sep } from 'node:path';
import { commit, conBloqueo, guardarNota, leerEventos, type Evento } from './almacen.ts';
import { abrir, regenerarMapa } from './consultas.ts';
import { rutasCitadas } from './mantenimiento.ts';
import { hoy, slug } from './nota.ts';
import type { Grafo, Nota } from './tipos.ts';

export const MOTIVO_EDICION = 'se editó un archivo que cita';

/** ¿La ruta citada por una nota es este archivo? Las notas citan rutas relativas a distintas subcarpetas. */
export function citaArchivo(ruta: string, archivo: string): boolean {
  if (!/\.[a-z0-9]{1,5}$/i.test(ruta)) return false; // las carpetas son demasiado amplias para avisar por archivo
  const abs = resolve(archivo).split(sep).join('/');
  const r = ruta.replace(/^\.?\//, '');
  return abs === r || abs.endsWith(`/${r}`);
}

/** Notas vivas que citan el archivo (en `fuente` o entre comillas invertidas), las más enlazadas primero. */
export function notasQueCitan(grafo: Grafo, archivo: string): Nota[] {
  const notas: Nota[] = [];
  for (const nota of grafo.notas.values()) {
    if (nota.estado === 'obsoleta') continue;
    if (rutasCitadas(nota).some((r) => citaArchivo(r, archivo))) notas.push(nota);
  }
  return notas.sort((a, b) => (grafo.entrantes.get(b.id)?.length ?? 0) - (grafo.entrantes.get(a.id)?.length ?? 0) || a.id.localeCompare(b.id));
}

/**
 * Un agente editó un archivo que estas notas citan: quedan marcadas para revisar (sale en el mapa y al leerlas)
 * hasta que alguien las corrija o las consolide. No se toca la que ya tenía una marca.
 */
export async function marcarPorEdicion(nombre: string, ids: string[], archivo: string): Promise<string[]> {
  if (!ids.length) return [];
  return conBloqueo(nombre, async () => {
    const { grafo } = await abrir(nombre);
    const marcadas: string[] = [];
    for (const id of ids) {
      const nota = grafo.notas.get(id);
      if (!nota || nota.revisar || nota.estado === 'obsoleta') continue;
      await guardarNota(nombre, { ...nota, revisar: `${MOTIVO_EDICION}: ${archivo} (${hoy()}); confirma que sigue siendo cierta` });
      marcadas.push(id);
    }
    if (marcadas.length) {
      await commit(nombre, `cerebro: marca para revisar ${marcadas.length} notas por un cambio en ${archivo}`);
      await regenerarMapa(nombre);
    }
    return marcadas;
  });
}

/* ── Alias aprendidos ───────────────────────────────────────────────── */

const VENTANA_ALIAS_MS = 15 * 60 * 1000;

export interface AliasAprendido {
  id: string;
  alias: string;
}

/**
 * Si en una sesión una búsqueda no encontró nada y, poco después, el agente leyó una nota a la que llegó por otro
 * camino, esas palabras eran otra forma de nombrarla: se le proponen como alias. Una sola nota leída en la ventana
 * (si leyó varias, no se sabe cuál era) y nunca palabras sueltas de una o dos letras.
 */
export function aliasDeEventos(eventos: Evento[], grafo: Grafo): AliasAprendido[] {
  const porSesion = new Map<string, Evento[]>();
  for (const e of eventos) if (e.sesion) porSesion.set(e.sesion, [...(porSesion.get(e.sesion) ?? []), e]);
  const propuestos = new Map<string, AliasAprendido>();
  for (const lista of porSesion.values()) {
    lista.sort((a, b) => a.ts.localeCompare(b.ts));
    lista.forEach((e, i) => {
      if (e.accion !== 'buscar' || e.notas.length || !e.consulta || e.consulta.startsWith('vecinos ')) return;
      const consulta = e.consulta.replace(/["']/g, '').trim().toLowerCase();
      if (consulta.length < 4 || consulta.length > 60) return;
      const limite = Date.parse(e.ts) + VENTANA_ALIAS_MS;
      const leidas = new Set<string>();
      for (const s of lista.slice(i + 1)) {
        if (Date.parse(s.ts) > limite) break;
        if (s.accion === 'buscar' && s.notas.length) break; // otra búsqueda que sí encontró: no se sabe de dónde salió
        if (s.accion === 'leer') s.notas.forEach((n) => leidas.add(n));
      }
      if (leidas.size !== 1) return;
      const [id] = leidas;
      const nota = grafo.notas.get(id);
      if (!nota || nota.estado === 'obsoleta') return;
      const ya = [nota.titulo, ...(nota.alias ?? [])].map((a) => slug(a));
      if (ya.includes(slug(consulta))) return;
      propuestos.set(`${id}|${slug(consulta)}`, { id, alias: consulta });
    });
  }
  return [...propuestos.values()];
}

/** Agrega a cada nota los alias aprendidos de la actividad (sin cambiar su estado ni su fecha). */
export async function aprenderAlias(nombre: string): Promise<AliasAprendido[]> {
  return conBloqueo(nombre, async () => {
    const { grafo } = await abrir(nombre);
    const aprendidos = aliasDeEventos(await leerEventos(nombre), grafo);
    const porNota = new Map<string, string[]>();
    for (const a of aprendidos) porNota.set(a.id, [...(porNota.get(a.id) ?? []), a.alias]);
    for (const [id, nuevos] of porNota) {
      const nota = grafo.notas.get(id) as Nota;
      await guardarNota(nombre, { ...nota, alias: [...new Set([...(nota.alias ?? []), ...nuevos])] });
    }
    if (porNota.size) {
      await commit(nombre, `cerebro: ${aprendidos.length} alias aprendidos de búsquedas sin resultado`);
      await regenerarMapa(nombre);
    }
    return aprendidos;
  });
}

/* ── ¿Sirven las sugerencias? ───────────────────────────────────────── */

export interface UsoSugerencias {
  sugeridas: number;
  leidas: number;
  sesiones: number;
}

/** De las notas que los hooks sugirieron, cuántas abrió el agente después en la misma sesión. */
export function usoDeSugerencias(eventos: Evento[]): UsoSugerencias {
  const sugeridas = new Map<string, Map<string, string>>(); // sesión -> nota -> cuándo
  let total = 0;
  let leidas = 0;
  for (const e of [...eventos].sort((a, b) => a.ts.localeCompare(b.ts))) {
    if (!e.sesion) continue;
    if (e.accion === 'sugerir') {
      const s = sugeridas.get(e.sesion) ?? new Map<string, string>();
      for (const n of e.notas) if (!s.has(n)) (s.set(n, e.ts), total++);
      sugeridas.set(e.sesion, s);
    } else if (e.accion === 'leer') {
      const s = sugeridas.get(e.sesion);
      for (const n of e.notas) {
        if (s?.has(n)) {
          leidas++;
          s.delete(n);
        }
      }
    }
  }
  return { sugeridas: total, leidas, sesiones: sugeridas.size };
}
