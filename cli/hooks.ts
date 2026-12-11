// Hooks de Claude Code para Cerebro: la memoria llega sola al agente, en el momento en que le sirve.
//   node cerebro-hooks.mjs inicio      SessionStart: el mapa (compacto) del cerebro del proyecto
//   node cerebro-hooks.mjs mensaje     UserPromptSubmit: notas del proyecto y del cerebro personal que tocan tu mensaje
//   node cerebro-hooks.mjs herramienta PostToolUse: al leer un archivo, las notas que lo citan; al editarlo, las marca
//                                      para revisar; tras varios fallos que se arreglan, pide anotar la causa
//   node cerebro-hooks.mjs fallo       PostToolUseFailure: si el error ya pasó antes, la nota que lo explica
//   node cerebro-hooks.mjs subagente   SubagentStart: el subagente también sabe que hay cerebro y cómo usarlo
//   node cerebro-hooks.mjs cierre      Stop: si la sesión editó código y no guardó nada, pide repasar antes de terminar
//   node cerebro-hooks.mjs compactar   PreCompact: pide que el resumen conserve lo que falta guardar en el cerebro
// Lee el JSON del evento por la entrada estándar. Nunca falla hacia afuera: ante cualquier error no dice nada y sale
// con 0, porque un hook roto no puede trabar una sesión de Claude Code.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { leerEventos, leerUso, listarCerebros, nombresDeCerebros, raiz, registrarActividad } from '../core/src/almacen.ts';
import { marcarPorEdicion, notasQueCitan } from '../core/src/contexto.ts';
import { buscarEnGrafo, type Resultado } from '../core/src/busqueda.ts';
import { abrir, mapa } from '../core/src/consultas.ts';

export interface EntradaHook {
  session_id?: string;
  cwd?: string;
  transcript_path?: string;
  prompt?: string;
  source?: string;
  stop_hook_active?: boolean;
  trigger?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  tool_response?: unknown;
  error?: string;
  agent_type?: string;
}

/**
 * Puntaje mínimo para sugerir una nota, medido en «palabras raras que coinciden»: el puntaje de la búsqueda crece con
 * el tamaño del cerebro (idf), así que se divide por el idf de una palabra que sale en una sola nota. Calibrado con el
 * banco de 49 preguntas de un cerebro de 357 notas, donde equivale a un puntaje de 8.
 */
export const COINCIDENCIAS_MINIMAS = 1.45;
export function puntajeMinimo(notas: number): number {
  return COINCIDENCIAS_MINIMAS * Math.log(1 + (Math.max(notas, 1) - 0.5) / 1.5);
}
const SUGERENCIAS_MAXIMAS = 3;
/** Del cerebro personal se sugiere menos y con más exigencia: es de todos los proyectos. */
const SUGERENCIAS_PERSONALES = 2;
const EXIGENCIA_PERSONAL = 1.3;
/** Un error se compara con las notas más exigente que un mensaje: su texto trae mucho ruido. */
const EXIGENCIA_ERROR = 1.4;
/** Fallos seguidos que, si luego se arreglan, valen una nota con la causa. */
export const FALLOS_PARA_ANOTAR = 2;
const NOTAS_POR_ARCHIVO = 4;
/** Tope del mapa que se da al iniciar: el índice compacto basta porque las notas llegan con cada mensaje. */
export const PRESUPUESTO_MAPA_HOOKS = 1200;
/** Ediciones de archivos a partir de las cuales una sesión probablemente aprendió algo que vale guardar. */
export const EDICIONES_PARA_RECORDAR = 3;
/** Claude Code manda a un archivo lo que pase de 10.000 caracteres: el contexto se queda por debajo. */
export const CONTEXTO_MAXIMO = 9500;
const HERRAMIENTAS_QUE_EDITAN = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

// El CLI vive junto a este archivo una vez instalado (~/.claude/cerebro/); en el repo, se llama desde cli/
const AQUI = dirname(fileURLToPath(import.meta.url));
const CLI = existsSync(join(AQUI, 'cerebro.mjs')) ? join(AQUI, 'cerebro.mjs') : join(AQUI, 'cerebro.ts');
const comando = `node "${CLI.replace(/\\/g, '/')}"`;

/* ── Estado por sesión ──────────────────────────────────────────────── */

interface EstadoSesion {
  sugeridas: string[];
  recordado: boolean;
  compactada: boolean;
  /** archivos de los que ya se le dijo al agente qué notas los citan */
  archivos: string[];
  /** fallos de comandos desde el último éxito */
  fallos: number;
}

function dirEstado(): string {
  return process.env.CEREBRO_HOOKS_ESTADO ?? join(homedir(), '.claude', 'cerebro', 'sesiones');
}

function rutaEstado(sesion: string): string {
  return join(dirEstado(), `${sesion.replace(/[^\w-]/g, '')}.json`);
}

function leerEstado(sesion?: string): EstadoSesion {
  const vacio: EstadoSesion = { sugeridas: [], recordado: false, compactada: false, archivos: [], fallos: 0 };
  if (!sesion) return vacio;
  try {
    return { ...vacio, ...(JSON.parse(readFileSync(rutaEstado(sesion), 'utf8')) as Partial<EstadoSesion>) };
  } catch {
    return vacio;
  }
}

function guardarEstado(sesion: string | undefined, estado: EstadoSesion): void {
  if (!sesion) return;
  mkdirSync(dirEstado(), { recursive: true });
  writeFileSync(rutaEstado(sesion), JSON.stringify(estado), 'utf8');
}

/** Los estados de sesiones de hace más de una semana sobran. */
function limpiarEstados(): void {
  try {
    const limite = Date.now() - 7 * 24 * 3600 * 1000;
    for (const f of readdirSync(dirEstado())) {
      const ruta = join(dirEstado(), f);
      if (statSync(ruta).mtimeMs < limite) rmSync(ruta, { force: true });
    }
  } catch {
    // sin carpeta todavía
  }
}

/* ── ¿Qué cerebro tiene este proyecto? ─────────────────────────────── */

/** La línea `Cerebro: <nombre>` del CLAUDE.md más cercano hacia arriba; si no hay, el cerebro cuyo repo contiene cwd. */
export async function cerebroDelProyecto(cwd: string): Promise<{ nombre: string; mapaImportado: boolean } | undefined> {
  const existentes = nombresDeCerebros();
  let dir = resolve(cwd);
  for (;;) {
    for (const archivo of [join(dir, 'CLAUDE.md'), join(dir, '.claude', 'CLAUDE.md'), join(dir, 'CLAUDE.local.md')]) {
      if (!existsSync(archivo)) continue;
      const texto = readFileSync(archivo, 'utf8');
      const m = /^\s*Cerebro:\s*`?([\w.-]+)`?\s*$/im.exec(texto);
      if (m && existentes.has(m[1])) return { nombre: m[1], mapaImportado: new RegExp(`@\\S*${m[1]}[\\\\/]MAPA\\.md`).test(texto) };
    }
    const arriba = dirname(dir);
    if (arriba === dir) break;
    dir = arriba;
  }
  const dentro = (repo: string) => resolve(cwd) === resolve(repo) || resolve(cwd).startsWith(resolve(repo) + sep);
  const porRepo = (await listarCerebros()).find((c) => !c.personal && c.repo && dentro(c.repo));
  return porRepo ? { nombre: porRepo.nombre, mapaImportado: false } : undefined;
}

/* ── Eventos ────────────────────────────────────────────────────────── */

function contexto(evento: string, texto: string): string {
  return JSON.stringify({ hookSpecificOutput: { hookEventName: evento, additionalContext: texto } });
}

function instrucciones(nombre: string): string[] {
  return [
    `Este proyecto tiene cerebro: **${nombre}** (memoria de Orbis entre sesiones). Úsalo con las herramientas MCP \`mcp__orbis__*\` (buscar, leer, escribir, cerrar) o con la skill \`/cerebro\` (\`${comando} <comando> ${nombre}\`):`,
    `- Antes de explorar el repositorio para una tarea: \`buscar\` con las palabras de la tarea y \`leer\` lo que sirva.`,
    `- Si se decide o se descubre algo que una sesión futura necesite: guárdalo con \`escribir\` o \`cerrar\` (quedan como recientes y el usuario las revisa en Orbis).`,
  ];
}

function cerebroPersonal(): Promise<string | undefined> {
  return listarCerebros().then((cs) => cs.find((c) => c.personal)?.nombre);
}

/** Notas de un cerebro que pasan el umbral y no se han sugerido en la sesión. */
async function sugerencias(nombre: string, texto: string, ya: Set<string>, exigencia: number, maximo: number): Promise<Resultado[]> {
  const { grafo } = await abrir(nombre);
  const resultados = buscarEnGrafo(grafo, texto.slice(0, 2000), {}, 8, await leerUso(nombre));
  const mejor = resultados[0]?.puntaje ?? 0;
  const minimo = exigencia * puntajeMinimo([...grafo.notas.values()].filter((n) => n.estado !== 'obsoleta').length);
  return resultados.filter((r) => r.puntaje >= Math.max(minimo, 0.5 * mejor) && !ya.has(`${nombre}:${r.id}`)).slice(0, maximo);
}

/** Lo sugerido queda en la actividad (sin el texto del mensaje), para medir si el agente lo abre. */
async function anotarSugeridas(nombre: string, ids: string[]): Promise<void> {
  if (ids.length) await registrarActividad(nombre, 'sugerir', ids);
}

const lineaNota = (r: { id: string; titulo: string; descripcion: string }) => `- [${r.id}] ${r.titulo}: ${r.descripcion}`;

/** Recorta en un salto de línea para no pasar del tope, y dice cómo ver el resto. */
export function recortar(texto: string, maximo: number, aviso: string): string {
  if (texto.length <= maximo) return texto;
  const corte = texto.lastIndexOf('\n', maximo - aviso.length - 1);
  return `${texto.slice(0, corte > 0 ? corte : maximo - aviso.length - 1)}\n${aviso}`;
}

export async function alIniciar(e: EntradaHook): Promise<string> {
  limpiarEstados();
  const cerebro = await cerebroDelProyecto(e.cwd ?? process.cwd());
  if (!cerebro) return '';
  const { nombre } = cerebro;
  const lineas = [
    ...instrucciones(nombre),
    '- Te llegarán solas: notas sugeridas con cada mensaje, las notas que citan un archivo al leerlo, y la nota de un error que ya pasó. Ábrelas solo si aplican.',
    '- Al editar un archivo, las notas que lo citan quedan marcadas para revisar: si tu cambio las deja falsas, corrígelas en ese momento.',
  ];
  const estado = leerEstado(e.session_id);
  if (e.source === 'compact' || estado.compactada) {
    lineas.push(
      '',
      `La conversación se acaba de compactar. Si el resumen trae una sección «Pendiente de guardar en el cerebro ${nombre}», guarda esas notas ahora (\`cerrar ${nombre}\`), antes de seguir: el resumen pierde detalle con cada compactación.`,
    );
    estado.compactada = false;
    estado.sugeridas = [];
    guardarEstado(e.session_id, estado);
  }
  if (!cerebro.mapaImportado) lineas.push('', await mapa(nombre, undefined, PRESUPUESTO_MAPA_HOOKS));
  const texto = recortar(lineas.join('\n'), CONTEXTO_MAXIMO, `… (mapa recortado: \`${comando} mapa ${nombre}\` lo da completo)`);
  return contexto('SessionStart', texto);
}

export async function alEnviarMensaje(e: EntradaHook): Promise<string> {
  const prompt = (e.prompt ?? '').trim();
  // comandos, mensajes de una palabra y respuestas tipo «sí» no dicen de qué trata la tarea
  if (prompt.length < 12 || /^[/!#]/.test(prompt)) return '';
  const cerebro = await cerebroDelProyecto(e.cwd ?? process.cwd());
  const personal = await cerebroPersonal();
  const estado = leerEstado(e.session_id);
  const ya = new Set(estado.sugeridas);
  const partes: string[] = [];
  if (cerebro) {
    const utiles = await sugerencias(cerebro.nombre, prompt, ya, 1, SUGERENCIAS_MAXIMAS);
    if (utiles.length) {
      partes.push(`Notas del cerebro ${cerebro.nombre} que pueden servir para este mensaje (ábrelas con \`leer\` solo si aplican):`, ...utiles.map(lineaNota));
      estado.sugeridas.push(...utiles.map((r) => `${cerebro.nombre}:${r.id}`));
      await anotarSugeridas(cerebro.nombre, utiles.map((r) => r.id));
    }
  }
  // el cerebro personal (cómo trabaja el usuario) vale en cualquier proyecto
  if (personal && personal !== cerebro?.nombre) {
    const utiles = await sugerencias(personal, prompt, ya, EXIGENCIA_PERSONAL, SUGERENCIAS_PERSONALES);
    if (utiles.length) {
      partes.push(`Del cerebro personal ${personal} (cómo trabaja el usuario; ábrelas con \`leer ${personal} <id>\` si aplican):`, ...utiles.map(lineaNota));
      estado.sugeridas.push(...utiles.map((r) => `${personal}:${r.id}`));
      await anotarSugeridas(personal, utiles.map((r) => r.id));
    }
  }
  if (!partes.length) return '';
  guardarEstado(e.session_id, estado);
  return contexto('UserPromptSubmit', partes.join('\n'));
}

/* ── Herramientas: archivos, fallos y subagentes ────────────────────── */

const LEER = new Set(['Read']);

function archivoDe(e: EntradaHook): string | undefined {
  const i = e.tool_input ?? {};
  const f = i.file_path ?? i.notebook_path;
  return typeof f === 'string' && f ? resolve(e.cwd ?? process.cwd(), f) : undefined;
}

/** Un Bash que terminó mal pero llegó como PostToolUse (según la versión, el código de salida viene en la respuesta). */
function bashFallo(r: unknown): boolean {
  if (!r || typeof r !== 'object') return false;
  const o = r as Record<string, unknown>;
  const codigo = o.exitCode ?? o.exit_code ?? o.code;
  return (typeof codigo === 'number' && codigo !== 0) || o.interrupted === true;
}

export async function alUsarHerramienta(e: EntradaHook): Promise<string> {
  const herramienta = e.tool_name ?? '';
  const estado = leerEstado(e.session_id);
  if (herramienta === 'Bash') {
    if (bashFallo(e.tool_response)) return alFallar({ ...e, error: JSON.stringify(e.tool_response).slice(0, 1500) });
    if (estado.fallos < FALLOS_PARA_ANOTAR) {
      if (estado.fallos) guardarEstado(e.session_id, { ...estado, fallos: 0 });
      return '';
    }
    const cerebro = await cerebroDelProyecto(e.cwd ?? process.cwd());
    guardarEstado(e.session_id, { ...estado, fallos: 0 });
    if (!cerebro) return '';
    return contexto(
      'PostToolUse',
      `Esto falló ${estado.fallos} veces antes de funcionar. Si descubriste una causa que no era obvia (una trampa, un límite, un orden necesario), anótala ahora en el cerebro ${cerebro.nombre} como nota corta con el síntoma, la causa y la solución: la próxima sesión se ahorra el mismo camino. Si fue un error trivial, sigue sin comentarlo.`,
    );
  }
  const archivo = archivoDe(e);
  if (!archivo) return '';
  const cerebro = await cerebroDelProyecto(e.cwd ?? process.cwd());
  if (!cerebro) return '';
  const { grafo } = await abrir(cerebro.nombre);
  const notas = notasQueCitan(grafo, archivo);
  if (!notas.length) return '';
  const rel = archivo.startsWith(resolve(e.cwd ?? process.cwd()) + sep) ? archivo.slice(resolve(e.cwd ?? process.cwd()).length + 1) : archivo;
  if (LEER.has(herramienta)) {
    if (estado.archivos.includes(archivo)) return '';
    estado.archivos.push(archivo);
    guardarEstado(e.session_id, estado);
    const vistas = notas.slice(0, NOTAS_POR_ARCHIVO);
    await anotarSugeridas(cerebro.nombre, vistas.map((n) => n.id));
    return contexto(
      'PostToolUse',
      [
        `Notas del cerebro ${cerebro.nombre} que citan ${rel} (léelas antes de cambiar algo que contradiga una decisión):`,
        ...vistas.map((n) => `${lineaNota(n)}${n.revisar ? ' (marcada para revisar)' : ''}`),
        notas.length > vistas.length ? `… y ${notas.length - vistas.length} más.` : '',
      ]
        .filter(Boolean)
        .join('\n'),
    );
  }
  if (!HERRAMIENTAS_QUE_EDITAN.has(herramienta)) return '';
  const marcadas = await marcarPorEdicion(cerebro.nombre, notas.map((n) => n.id), rel);
  if (!marcadas.length) return '';
  return contexto(
    'PostToolUse',
    `Editaste ${rel}, que citan estas notas del cerebro ${cerebro.nombre}; quedaron marcadas para revisar: ${marcadas.join(', ')}. ` +
      'Si tu cambio vuelve falsa alguna, corrígela ahora (reescríbela con su `id`: la marca se quita sola). Si siguen siendo ciertas, no hace falta nada: el usuario las revisa en Orbis.',
  );
}

export async function alFallar(e: EntradaHook): Promise<string> {
  const estado = leerEstado(e.session_id);
  estado.fallos++;
  guardarEstado(e.session_id, estado);
  const error = (e.error ?? '').trim();
  if (error.length < 12) return '';
  const cerebro = await cerebroDelProyecto(e.cwd ?? process.cwd());
  if (!cerebro) return '';
  const comandoFallido = typeof e.tool_input?.command === 'string' ? e.tool_input.command : '';
  const utiles = await sugerencias(cerebro.nombre, `${comandoFallido.slice(0, 300)} ${error.slice(0, 1200)}`, new Set(estado.sugeridas), EXIGENCIA_ERROR, 2);
  if (!utiles.length) return '';
  estado.sugeridas.push(...utiles.map((r) => `${cerebro.nombre}:${r.id}`));
  guardarEstado(e.session_id, estado);
  await anotarSugeridas(cerebro.nombre, utiles.map((r) => r.id));
  return contexto(
    'PostToolUseFailure',
    [`Este error se parece a algo que ya está en el cerebro ${cerebro.nombre} (léelo antes de seguir probando):`, ...utiles.map(lineaNota)].join('\n'),
  );
}

export async function alAbrirSubagente(e: EntradaHook): Promise<string> {
  const cerebro = await cerebroDelProyecto(e.cwd ?? process.cwd());
  if (!cerebro) return '';
  return contexto(
    'SubagentStart',
    [...instrucciones(cerebro.nombre), 'Busca en el cerebro antes de recorrer el repositorio: suele tener la respuesta, o al menos dónde mirar.'].join('\n'),
  );
}

interface Transcripcion {
  ediciones: number;
  guardoEnCerebro: boolean;
}

/** Cuenta ediciones de archivos del proyecto y si el agente escribió en el cerebro, leyendo la transcripción. */
export function leerTranscripcion(ruta: string | undefined): Transcripcion {
  const r = { ediciones: 0, guardoEnCerebro: false };
  if (!ruta || !existsSync(ruta)) return r;
  const raizCerebros = resolve(raiz());
  const claude = resolve(homedir(), '.claude');
  for (const linea of readFileSync(ruta, 'utf8').split('\n')) {
    if (!linea.includes('"tool_use"')) continue;
    let fila: { message?: { content?: unknown } };
    try {
      fila = JSON.parse(linea);
    } catch {
      continue;
    }
    const bloques = Array.isArray(fila.message?.content) ? (fila.message.content as Record<string, unknown>[]) : [];
    for (const b of bloques) {
      if (b.type !== 'tool_use') continue;
      const entrada = (b.input ?? {}) as Record<string, unknown>;
      if (HERRAMIENTAS_QUE_EDITAN.has(String(b.name))) {
        const archivo = resolve(String(entrada.file_path ?? entrada.notebook_path ?? ''));
        if (!archivo.startsWith(raizCerebros) && !archivo.startsWith(claude)) r.ediciones++;
      } else if (b.name === 'mcp__orbis__escribir' || (b.name === 'mcp__orbis__cerrar' && String(entrada.notas ?? '').trim())) {
        r.guardoEnCerebro = true;
      } else if (b.name === 'Bash' && /cerebro\.(m?js|ts)"?\s+(escribir|cerrar)\s+\S+[\s\S]*<</.test(String(entrada.command ?? ''))) {
        r.guardoEnCerebro = true;
      }
    }
  }
  return r;
}

export async function alTerminar(e: EntradaHook): Promise<string> {
  // ya se le pidió una vez en esta vuelta: no se insiste (evita un ciclo sin fin)
  if (e.stop_hook_active) return '';
  const estado = leerEstado(e.session_id);
  if (estado.recordado || !e.session_id) return '';
  const cerebro = await cerebroDelProyecto(e.cwd ?? process.cwd());
  if (!cerebro) return '';
  const t = leerTranscripcion(e.transcript_path);
  if (t.ediciones < EDICIONES_PARA_RECORDAR || t.guardoEnCerebro) return '';
  const corta = e.session_id.slice(0, 8);
  const escribio = (await leerEventos(cerebro.nombre)).some((ev) => ev.accion === 'escribir' && ev.sesion === corta);
  if (escribio) return '';
  estado.recordado = true;
  guardarEstado(e.session_id, estado);
  return JSON.stringify({
    decision: 'block',
    reason:
      `Antes de terminar: esta sesión editó ${t.ediciones} archivos y no guardó nada en el cerebro ${cerebro.nombre}. ` +
      `Repasa si se decidió o se descubrió algo que una sesión futura necesite y no esté en el código (una decisión con su porqué, una trampa, una causa raíz, una preferencia del usuario, en qué quedó el trabajo). ` +
      `Si lo hay, guárdalo con \`${comando} cerrar ${cerebro.nombre}\` (sin texto te dice cómo). Si no hay nada que valga la pena, termina sin guardar y sin comentarlo. Este aviso no se repite en la sesión.`,
  });
}

export async function alCompactar(e: EntradaHook): Promise<string> {
  const cerebro = await cerebroDelProyecto(e.cwd ?? process.cwd());
  if (!cerebro) return '';
  const estado = leerEstado(e.session_id);
  estado.compactada = true;
  guardarEstado(e.session_id, estado);
  // Claude Code usa esta salida como instrucciones para el resumen de la compactación
  return (
    `Al resumir, agrega al final una sección «Pendiente de guardar en el cerebro ${cerebro.nombre}» con las decisiones (y su porqué), ` +
    'causas raíz, trampas y preferencias del usuario de esta conversación que no se hayan guardado ya en el cerebro, con el detalle ' +
    'suficiente para escribir cada nota después. Si no hay nada así, omite la sección.'
  );
}

const MANEJADORES: Record<string, (e: EntradaHook) => Promise<string>> = {
  inicio: alIniciar,
  mensaje: alEnviarMensaje,
  herramienta: alUsarHerramienta,
  fallo: alFallar,
  subagente: alAbrirSubagente,
  cierre: alTerminar,
  compactar: alCompactar,
};

async function principal(): Promise<void> {
  const manejador = MANEJADORES[process.argv[2] ?? ''];
  if (!manejador) return;
  let texto = '';
  for await (const parte of process.stdin) texto += parte;
  const e = JSON.parse(texto || '{}') as EntradaHook;
  // la actividad que registre el núcleo (el mapa al iniciar) queda a nombre de esta sesión y de un agente
  if (e.session_id) process.env.CLAUDE_CODE_SESSION_ID = e.session_id;
  process.env.CLAUDECODE ??= '1';
  if (e.cwd) process.env.CLAUDE_PROJECT_DIR ??= e.cwd;
  const salida = await manejador(e);
  if (salida) process.stdout.write(`${salida}\n`);
}

// solo como programa (hooks.ts o cerebro-hooks.mjs): el servidor MCP importa este módulo y no debe arrancarlo
if (process.argv[1] && /(hooks\.ts|cerebro-hooks\.mjs)$/.test(process.argv[1])) {
  principal().catch((err) => {
    if (process.env.CEREBRO_HOOKS_DEPURAR) console.error(err);
  });
}

