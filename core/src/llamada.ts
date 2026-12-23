// De quién es cada pedido. Cuando Orbis corre como un programa por orden, lo dicen las variables de entorno de Claude
// Code; cuando corre como motor encendido atiende a todas las sesiones a la vez, y cada pedido trae sus propios datos.
import { AsyncLocalStorage } from 'node:async_hooks';
import { basename } from 'node:path';

export interface Llamada {
  /** id de la sesión de Claude Code */
  sesion?: string;
  /** carpeta desde donde se pide */
  cwd?: string;
  /** agente si lo pide Claude Code, persona si alguien lo corre a mano o desde la ventana */
  origen?: 'agente' | 'persona';
  /** nombre del proyecto con el que se firma; si falta, sale de `cwd` */
  proyecto?: string;
}

const actual = new AsyncLocalStorage<Llamada>();

export function enLlamada<T>(llamada: Llamada, tarea: () => T): T {
  return actual.run(llamada, tarea);
}

export function sesionActual(): string | undefined {
  const ll = actual.getStore();
  const id = ll ? ll.sesion : process.env.CLAUDE_CODE_SESSION_ID;
  return id?.slice(0, 8) || undefined;
}

export function proyectoActual(): string {
  const ll = actual.getStore();
  if (ll) return ll.proyecto ?? basename(ll.cwd ?? '');
  return basename(process.env.CLAUDE_PROJECT_DIR ?? process.cwd());
}

export function origenActual(): string {
  const ll = actual.getStore();
  if (ll) return ll.origen ?? 'agente';
  return process.env.CLAUDECODE ? 'agente' : 'persona';
}

/** Carpeta desde donde se pide: sirve para saber cuál es el cerebro del proyecto */
export function carpetaActual(): string {
  return actual.getStore()?.cwd ?? process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
}
