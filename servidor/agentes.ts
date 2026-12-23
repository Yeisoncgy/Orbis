// La puerta de los agentes en el motor siempre encendido. Claude Code manda aquí sus avisos (hooks de tipo http), y los
// programas livianos de `scripts/` le pasan las órdenes y los mensajes MCP. Con las notas en memoria, contestar toma
// milésimas y no hay que arrancar un programa por cada archivo que se lee.
//
//   POST /agentes/gancho/<evento>   el JSON del evento de Claude Code
//   POST /agentes/orden             una orden de `cerebro` ({argv, entrada, sesion, cwd, origen}, o ?a=…&a=… y el texto)
//   POST /agentes/mcp?cwd=&sesion=  un mensaje JSON-RPC
//   POST o GET /agentes/salud       cómo está el motor
import { appendFile, stat, truncate } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ejecutar, FUERA_DEL_MOTOR } from '../cli/comandos.ts';
import { atenderHook, MANEJADORES, type EntradaHook } from '../cli/hooks.ts';
import { procesarMensaje } from '../cli/mcp.ts';
import { enLlamada, type Llamada } from '../core/src/llamada.ts';
import { ErrorNota } from '../core/src/nota.ts';

const CUERPO_MAXIMO = 64 * 1024 * 1024;
/** Un aviso que tarda más que esto ya no le sirve a nadie: Claude Code lo habrá cancelado */
const GANCHO_MAXIMO_MS = 2500;

/* ── Medidas ────────────────────────────────────────────────────────── */

interface Medida {
  veces: number;
  tiempos: number[];
  peor: number;
}

const medidas = new Map<string, Medida>();
const errores: { ts: string; donde: string; error: string }[] = [];
const encendido = Date.now();

function medir(que: string, ms: number): void {
  const m = medidas.get(que) ?? { veces: 0, tiempos: [], peor: 0 };
  m.veces++;
  m.tiempos.push(ms);
  if (m.tiempos.length > 500) m.tiempos.shift();
  m.peor = Math.max(m.peor, ms);
  medidas.set(que, m);
}

const ARCHIVO_ERRORES = process.env.CEREBRO_ERRORES ?? join(homedir(), 'Library', 'Logs', 'Orbis-errores.log');

/** Lo que falla queda escrito: un hook no puede mostrar errores en la sesión, y callarlos del todo esconde los daños */
export function anotarError(donde: string, e: unknown): void {
  const error = e instanceof Error ? (e.stack ?? e.message) : String(e);
  errores.push({ ts: new Date().toISOString(), donde, error: error.split('\n')[0] });
  if (errores.length > 20) errores.shift();
  void (async () => {
    if ((await stat(ARCHIVO_ERRORES).then((s) => s.size, () => 0)) > 512 * 1024) await truncate(ARCHIVO_ERRORES, 0);
    await appendFile(ARCHIVO_ERRORES, `${new Date().toISOString()} ${donde}: ${error}\n`);
  })().catch(() => undefined);
}

const percentil = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))] ?? 0;

export function saludDelMotor(): string {
  const min = Math.round((Date.now() - encendido) / 60000);
  const lleva = min < 60 ? `${min} min` : min < 2880 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} días`;
  const lineas = [`Motor de Orbis encendido hace ${lleva} · ${Math.round(process.memoryUsage().rss / 1048576)} MB · proceso ${process.pid}`];
  for (const [que, m] of [...medidas].sort((a, b) => b[1].veces - a[1].veces)) {
    lineas.push(`- ${que}: ${m.veces} veces · mitad en menos de ${percentil(m.tiempos, 0.5).toFixed(1)} ms · casi todas en menos de ${percentil(m.tiempos, 0.95).toFixed(1)} ms · la peor ${m.peor.toFixed(0)} ms`);
  }
  lineas.push(errores.length ? `Últimos errores (${ARCHIVO_ERRORES}):` : 'Sin errores.');
  for (const e of errores.slice(-5)) lineas.push(`- ${e.ts.slice(0, 19)} ${e.donde}: ${e.error}`);
  return lineas.join('\n');
}

/* ── Pedidos ────────────────────────────────────────────────────────── */

/**
 * Solo programas de este equipo. Un navegador siempre se delata: manda `Origin` o `Sec-Fetch-Site`, y no puede poner
 * una cabecera propia ni JSON hacia otro sitio sin pedir un permiso que aquí nunca se da.
 */
function esDeUnPrograma(req: IncomingMessage): boolean {
  if (req.headers.origin || req.headers['sec-fetch-site']) return false;
  return req.headers['x-orbis'] === '1' || String(req.headers['content-type'] ?? '').startsWith('application/json');
}

async function cuerpoDe(req: IncomingMessage): Promise<string> {
  const partes: Buffer[] = [];
  let total = 0;
  for await (const p of req) {
    total += (p as Buffer).length;
    // se sigue leyendo hasta el final aunque sobre: cortar a quien envía le daría un error
    if (total <= CUERPO_MAXIMO) partes.push(p as Buffer);
  }
  return Buffer.concat(partes).toString('utf8');
}

/** El evento sin lo que devolvió la herramienta: puede ser un archivo entero o una imagen, y no se usa */
export function leerEvento(texto: string): EntradaHook {
  const corte = texto.indexOf(',"tool_response":');
  if (corte > 0) {
    try {
      return JSON.parse(`${texto.slice(0, corte)}}`) as EntradaHook;
    } catch {
      // el orden de los campos cambió: se lee completo
    }
  }
  return JSON.parse(texto || '{}') as EntradaHook;
}

function responder(res: ServerResponse, codigo: number, texto: string, tipo = 'text/plain'): void {
  res.writeHead(codigo, { 'Content-Type': `${tipo}; charset=utf-8`, 'Cache-Control': 'no-store' });
  res.end(texto);
}

const aTiempo = (tarea: Promise<string>, ms: number): Promise<string> =>
  new Promise((resolve, reject) => {
    const reloj = setTimeout(() => resolve(''), ms);
    tarea.then(resolve, reject).finally(() => clearTimeout(reloj));
  });

export async function atenderAgentes(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  if (!esDeUnPrograma(req)) return responder(res, 403, 'Solo para programas de este equipo');
  const [, que, evento] = url.pathname.split('/').filter(Boolean);
  if (que === 'salud') {
    req.resume();
    return responder(res, 200, saludDelMotor());
  }
  if (req.method !== 'POST') return responder(res, 405, 'Método no permitido');
  const texto = await cuerpoDe(req);
  const inicio = performance.now();

  if (que === 'gancho') {
    // un gancho nunca falla hacia afuera: ante un error no dice nada, y el error queda anotado
    let salida = '';
    try {
      if (MANEJADORES[evento]) salida = await aTiempo(atenderHook(evento, leerEvento(texto)), GANCHO_MAXIMO_MS);
    } catch (e) {
      anotarError(`gancho ${evento}`, e);
    }
    medir(`gancho ${evento}`, performance.now() - inicio);
    return responder(res, 200, salida, evento === 'compactar' ? 'text/plain' : 'application/json');
  }

  if (que === 'mcp') {
    const quien: Llamada = { cwd: url.searchParams.get('cwd') || homedir(), sesion: url.searchParams.get('sesion') || undefined, origen: 'agente' };
    const respuesta = await enLlamada(quien, () => procesarMensaje(texto.trim()));
    medir('herramienta', performance.now() - inicio);
    return responder(res, 200, respuesta ?? '', 'application/json');
  }

  if (que === 'orden') {
    const argv = url.searchParams.getAll('a');
    // el programa de shell manda la orden en la dirección y la nota tal cual; el de node, todo en un JSON
    const p = argv.length
      ? { argv, entrada: texto, sesion: url.searchParams.get('sesion') ?? '', cwd: url.searchParams.get('cwd') ?? '', origen: url.searchParams.get('origen') ?? 'agente' }
      : (JSON.parse(texto) as { argv: string[]; entrada: string; sesion?: string; cwd: string; origen: string });
    if (FUERA_DEL_MOTOR.has(p.argv[0])) return responder(res, 409, 'Esta orden se corre aparte');
    const quien: Llamada = { cwd: p.cwd || homedir(), sesion: p.sesion || undefined, origen: p.origen === 'persona' ? 'persona' : 'agente' };
    try {
      const salida = await enLlamada(quien, () => ejecutar(p.argv, p.entrada));
      medir(`orden ${p.argv[0] ?? 'ayuda'}`, performance.now() - inicio);
      return responder(res, 200, salida);
    } catch (e) {
      if (!(e instanceof ErrorNota)) anotarError(`orden ${p.argv[0]}`, e);
      return responder(res, 422, e instanceof ErrorNota ? e.message : `Error interno: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return responder(res, 404, 'No existe');
}
