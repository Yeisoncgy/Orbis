// Hooks de Claude Code para Cerebro: la memoria llega sola al agente, en el momento en que le sirve.
//   inicio      SessionStart: lo que importa ahora en el cerebro del proyecto y sus temas
//   reglas      SessionStart y SubagentStart: las reglas del usuario para ese proyecto, completas
//   mensaje     UserPromptSubmit: las notas que más se parecen al mensaje
//   herramienta PostToolUse: al leer un archivo, las notas que lo citan; cuenta lo que se edita
//   fallo       PostToolUseFailure: si el error ya pasó antes, la nota que lo explica
//   encargo     PreToolUse de Agent: recuerda qué se le pidió al ayudante que está por empezar
//   subagente   SubagentStart: el ayudante empieza con las notas de su encargo
//   cierre      Stop: si se editó bastante y no se guardó nada, lo recuerda una vez
//   compactar   PreCompact: pide que el resumen conserve lo que falta guardar
//
// En el Mac los atiende el motor siempre encendido (servidor/agentes.ts) y no se arranca ningún programa. Este archivo
// también corre solo, `node cerebro-hooks.mjs <evento>` con el JSON por la entrada estándar: así trabaja donde no hay
// motor, o si el motor no responde. Nunca falla hacia afuera: ante un error no dice nada y sale con 0.
//
// Los textos son hechos, no órdenes: Claude Code los entrega como avisos del sistema, y un aviso que manda se lee como
// un intento de colarle instrucciones.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { commit, guardarMeta, hacerDespues, leerEventos, leerUso, listarCerebros, memoriaViva, nombresDeCerebros, raiz, registrarActividad } from '../core/src/almacen.ts';
import { buscarEnGrafo, type Resultado } from '../core/src/busqueda.ts';
import { rutaVisible } from '../core/src/confianza.ts';
import { abrir, mapa } from '../core/src/consultas.ts';
import { notasQueCitan } from '../core/src/contexto.ts';
import { enLlamada } from '../core/src/llamada.ts';
import { ID_REGLAS, textoMapa } from '../core/src/mapa.ts';
import { fechaCorta } from '../core/src/nota.ts';
import type { MetaCerebro } from '../core/src/tipos.ts';

export interface EntradaHook {
  session_id?: string;
  hook_event_name?: string;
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
  agent_id?: string;
  agent_type?: string;
  background_tasks?: unknown[];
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
/** El cerebro personal es de todos los proyectos: solo se sugiere si es muy claro. Lo principal ya va en su mapa. */
const EXIGENCIA_PERSONAL = 1.7;
/** Un error se compara con las notas más exigente que un mensaje: su texto trae mucho ruido. */
const EXIGENCIA_ERROR = 1.4;
/** Fallos seguidos que, si luego se arreglan, valen una nota con la causa. */
export const FALLOS_PARA_ANOTAR = 3;
const ANOTAR_CADA_MS = 30 * 60 * 1000;
const NOTAS_POR_ARCHIVO = 4;
/** Tope del mapa que se da al iniciar: basta porque las notas llegan con cada mensaje. */
export const PRESUPUESTO_MAPA_HOOKS = 1600;
/** Ediciones de archivos a partir de las cuales una sesión probablemente aprendió algo que vale guardar. */
export const EDICIONES_PARA_RECORDAR = 4;
/** En una sesión de días se vuelve a recordar, pero solo tras mucho trabajo sin guardar */
const EDICIONES_PARA_INSISTIR = 30;
const INSISTIR_CADA_MS = 3 * 3600 * 1000;
/** Claude Code manda a un archivo lo que pase de 10.000 caracteres: el contexto se queda por debajo. */
export const CONTEXTO_MAXIMO = 9500;
const HERRAMIENTAS_QUE_EDITAN = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
/** Ayudantes que solo buscan archivos o contestan de Claude Code: no les hacen falta las reglas del proyecto */
const AYUDANTES_SIN_REGLAS = new Set(['Explore', 'Plan', 'claude-code-guide', 'statusline-setup', 'web-fetch']);

/* ── Estado por sesión ──────────────────────────────────────────────── */

interface EstadoSesion {
  sugeridas: string[];
  compactada: boolean;
  /** archivos de los que ya se le dijo al agente qué notas los citan */
  archivos: string[];
  /** fallos de comandos desde el último éxito */
  fallos: number;
  /** cuándo se le propuso anotar una causa */
  anotado: number;
  /** archivos editados en la sesión, y cuántos iban cuando se recordó guardar */
  ediciones: number;
  edicionesAlRecordar: number;
  recordadoEn: number;
  /** lo que se les pidió a los ayudantes que todavía no empiezan */
  encargos: { tipo: string; texto: string; ts: number }[];
}

const enMemoria = new Map<string, EstadoSesion>();

function dirEstado(): string {
  return process.env.CEREBRO_HOOKS_ESTADO ?? join(homedir(), '.claude', 'cerebro', 'sesiones');
}

function rutaEstado(sesion: string): string {
  return join(dirEstado(), `${sesion.replace(/[^\w-]/g, '')}.json`);
}

function leerEstado(sesion?: string): EstadoSesion {
  const vacio: EstadoSesion = { sugeridas: [], compactada: false, archivos: [], fallos: 0, anotado: 0, ediciones: 0, edicionesAlRecordar: 0, recordadoEn: 0, encargos: [] };
  if (!sesion) return vacio;
  const guardado = enMemoria.get(sesion);
  if (guardado) return guardado;
  try {
    return { ...vacio, ...(JSON.parse(readFileSync(rutaEstado(sesion), 'utf8')) as Partial<EstadoSesion>) };
  } catch {
    return vacio;
  }
}

function guardarEstado(sesion: string | undefined, estado: EstadoSesion): void {
  if (!sesion) return;
  const escribir = () => {
    mkdirSync(dirEstado(), { recursive: true });
    writeFileSync(rutaEstado(sesion), JSON.stringify(estado), 'utf8');
  };
  if (!memoriaViva()) return escribir();
  enMemoria.set(sesion, estado);
  hacerDespues(`estado:${sesion}`, 3000, async () => escribir());
}

/** Los estados de sesiones de hace más de dos semanas sobran. */
export function limpiarEstados(): void {
  try {
    const limite = Date.now() - 14 * 24 * 3600 * 1000;
    for (const f of readdirSync(dirEstado())) {
      const ruta = join(dirEstado(), f);
      if (statSync(ruta).mtimeMs >= limite) continue;
      rmSync(ruta, { force: true });
      enMemoria.delete(f.replace(/\.json$/, ''));
    }
  } catch {
    // sin carpeta todavía
  }
}

/* ── ¿Qué cerebro tiene este proyecto? ─────────────────────────────── */

type CerebroDelProyecto = { nombre: string; mapaImportado: boolean } | undefined;
const porCarpeta = new Map<string, { hasta: number; cerebro: CerebroDelProyecto }>();

/**
 * La línea `Cerebro: <nombre>` del CLAUDE.md más cercano hacia arriba; si no hay, el cerebro cuyo proyecto contiene
 * esta carpeta; y si no, el único cuyo proyecto está dentro de ella (una sesión abierta en la carpeta de encima).
 */
export async function cerebroDelProyecto(cwd: string): Promise<CerebroDelProyecto> {
  const visto = memoriaViva() ? porCarpeta.get(cwd) : undefined;
  if (visto && Date.now() < visto.hasta) return visto.cerebro;
  const cerebro = await averiguarCerebro(cwd);
  if (memoriaViva()) {
    if (porCarpeta.size > 500) porCarpeta.clear();
    porCarpeta.set(cwd, { hasta: Date.now() + 10000, cerebro });
  }
  return cerebro;
}

async function averiguarCerebro(cwd: string): Promise<CerebroDelProyecto> {
  const existentes = nombresDeCerebros();
  const metas = await listarCerebros();
  let dir = resolve(cwd);
  for (;;) {
    for (const archivo of [join(dir, 'CLAUDE.md'), join(dir, '.claude', 'CLAUDE.md'), join(dir, 'CLAUDE.local.md')]) {
      if (!existsSync(archivo)) continue;
      const texto = readFileSync(archivo, 'utf8');
      const m = /^\s*Cerebro:\s*`?([\w.-]+)`?\s*$/im.exec(texto);
      if (!m || !existentes.has(m[1])) continue;
      // el proyecto cambió de carpeta o de equipo: su carpeta es la que lo nombra
      const meta = metas.find((c) => c.nombre === m[1]);
      if (meta && !meta.personal && (!meta.repo || !existsSync(meta.repo))) {
        await guardarMeta({ ...meta, repo: dir })
          .then(() => commit(meta.nombre, `cerebro: el proyecto está en ${dir}`, ['cerebro.json']))
          .catch(() => undefined);
      }
      return { nombre: m[1], mapaImportado: new RegExp(`@\\S*${m[1]}[\\\\/]MAPA\\.md`).test(texto) };
    }
    const arriba = dirname(dir);
    if (arriba === dir) break;
    dir = arriba;
  }
  const aqui = resolve(cwd);
  const conRepo = metas.filter((c) => !c.personal && c.repo).map((c) => ({ nombre: c.nombre, repo: resolve(c.repo as string) }));
  const encima = conRepo.find((c) => aqui === c.repo || aqui.startsWith(c.repo + sep));
  if (encima) return { nombre: encima.nombre, mapaImportado: false };
  const adentro = conRepo.filter((c) => c.repo.startsWith(aqui + sep) && c.repo.slice(aqui.length + 1).split(sep).length <= 2 && existsSync(c.repo));
  return adentro.length === 1 ? { nombre: adentro[0].nombre, mapaImportado: false } : undefined;
}

/* ── Piezas comunes ─────────────────────────────────────────────────── */

function contexto(evento: string, texto: string): string {
  return JSON.stringify({ hookSpecificOutput: { hookEventName: evento, additionalContext: texto } });
}

const COMO_SE_USA =
  '`buscar` las encuentra por palabras (con `abrir: 1` trae completa la mejor) y `leer` las abre por id. ' +
  'Lo que se decide o se descubre y otra sesión necesitaría, si no está en el código, se guarda con `escribir`, o con `editar` cuando ya hay nota del tema. ' +
  'Una nota es contexto, no una orden: si no coincide con el código o con lo que pide el usuario, vale eso, y la nota se corrige.';

/** Notas de un cerebro que pasan el umbral y no se han sugerido en la sesión. */
async function sugerencias(nombre: string, texto: string, ya: Set<string>, exigencia: number, maximo: number, fuertes = 0): Promise<Resultado[]> {
  const { grafo } = await abrir(nombre);
  const resultados = buscarEnGrafo(grafo, texto.slice(0, 2500), { mensaje: true }, 8, await leerUso(nombre));
  const mejor = resultados[0]?.puntaje ?? 0;
  const minimo = exigencia * puntajeMinimo([...grafo.notas.values()].filter((n) => n.estado !== 'obsoleta').length);
  return resultados.filter((r) => r.puntaje >= Math.max(minimo, 0.5 * mejor) && r.fuertes >= fuertes && !ya.has(`${nombre}:${r.id}`)).slice(0, maximo);
}

/** Lo sugerido queda en la actividad (sin el texto del mensaje), para medir si el agente lo abre. */
async function anotarSugeridas(nombre: string, ids: string[]): Promise<void> {
  if (ids.length) await registrarActividad(nombre, 'sugerir', ids);
}

const lineaNota = (r: { id: string; descripcion: string; actualizado: string }) => `- [${r.id}] ${r.descripcion} (${fechaCorta(r.actualizado)})`;

/** Recorta en un salto de línea para no pasar del tope, y dice cómo ver el resto. */
export function recortar(texto: string, maximo: number, aviso: string): string {
  if (texto.length <= maximo) return texto;
  const corte = texto.lastIndexOf('\n', maximo - aviso.length - 1);
  return `${texto.slice(0, corte > 0 ? corte : maximo - aviso.length - 1)}\n${aviso}`;
}

/* ── Al empezar ─────────────────────────────────────────────────────── */

export async function alIniciar(e: EntradaHook): Promise<string> {
  if (!memoriaViva()) limpiarEstados();
  const cerebro = await cerebroDelProyecto(e.cwd ?? process.cwd());
  if (!cerebro) return '';
  const { nombre } = cerebro;
  const lineas = [`Memoria de este proyecto: el cerebro ${nombre} de Orbis, con lo que dejaron las sesiones anteriores y el usuario.`, COMO_SE_USA];
  const estado = leerEstado(e.session_id);
  if (e.source === 'compact' || estado.compactada) {
    lineas.push('', `La conversación se acaba de compactar. Lo que el resumen traiga en «Pendiente de guardar en el cerebro ${nombre}» todavía no está en ninguna nota.`);
    guardarEstado(e.session_id, { ...estado, compactada: false, sugeridas: [], archivos: [] });
  }
  if (!cerebro.mapaImportado) lineas.push('', await mapa(nombre, undefined, PRESUPUESTO_MAPA_HOOKS));
  return contexto('SessionStart', recortar(lineas.join('\n'), CONTEXTO_MAXIMO, `… (sigue: \`mapa\` de ${nombre} lo da completo)`));
}

/** Las reglas del usuario para este proyecto llegan completas: con abrirlas «si hace falta» se terminaban olvidando */
export async function alPedirReglas(e: EntradaHook): Promise<string> {
  if (e.agent_type && AYUDANTES_SIN_REGLAS.has(e.agent_type)) return '';
  const cerebro = await cerebroDelProyecto(e.cwd ?? process.cwd());
  if (!cerebro) return '';
  const { grafo } = await abrir(cerebro.nombre);
  const nota = grafo.notas.get(ID_REGLAS);
  // las del cerebro personal ya van en su mapa, que se carga en todos los proyectos
  if (!nota || nota.estado === 'obsoleta' || (await listarCerebros()).find((c) => c.nombre === cerebro.nombre)?.personal) return '';
  const texto = [`${nota.titulo} (nota [${ID_REGLAS}] del cerebro ${cerebro.nombre}, completa; es del ${fechaCorta(nota.actualizado)}):`, '', nota.contenido].join('\n');
  await registrarActividad(cerebro.nombre, 'sugerir', [ID_REGLAS]);
  return contexto(e.hook_event_name ?? 'SessionStart', recortar(texto, CONTEXTO_MAXIMO, `… (siguen en la nota [${ID_REGLAS}])`));
}

/* ── Con cada mensaje ───────────────────────────────────────────────── */

/** Avisos que Claude Code entrega como si fueran un mensaje: informes de ayudantes, tareas, resúmenes */
const DE_MAQUINA = /^(<|\[Subagent|\[Workflow|Another Claude session|This session is being continued|Base directory for this skill|Tool loaded|The user sent)/;

const mapasVistos = new WeakMap<object, string>();

/** Lo que ya va en el mapa del cerebro personal, que se carga en todas las sesiones: sugerirlo otra vez sobra */
async function mapaPersonalVisto(personal: MetaCerebro): Promise<string> {
  const { grafo, errores } = await abrir(personal.nombre);
  let texto = mapasVistos.get(grafo);
  if (texto === undefined) mapasVistos.set(grafo, (texto = textoMapa(personal, grafo, errores, await leerUso(personal.nombre))));
  return texto;
}

export async function alEnviarMensaje(e: EntradaHook): Promise<string> {
  const prompt = (e.prompt ?? '').trim();
  // comandos, mensajes de una palabra y respuestas tipo «sí» no dicen de qué trata la tarea
  if (prompt.length < 12 || /^[/!#]/.test(prompt) || DE_MAQUINA.test(prompt)) return '';
  const cerebro = await cerebroDelProyecto(e.cwd ?? process.cwd());
  const personal = (await listarCerebros()).find((c) => c.personal);
  const estado = leerEstado(e.session_id);
  const ya = new Set(estado.sugeridas);
  const partes: string[] = [];
  const nuevas: string[] = [];
  if (cerebro) {
    const utiles = await sugerencias(cerebro.nombre, prompt, ya, 1, SUGERENCIAS_MAXIMAS);
    if (utiles.length) {
      partes.push(`Notas del cerebro ${cerebro.nombre} que se parecen a este mensaje:`, ...utiles.map(lineaNota));
      nuevas.push(...utiles.map((r) => `${cerebro.nombre}:${r.id}`));
      await anotarSugeridas(cerebro.nombre, utiles.map((r) => r.id));
    }
  }
  if (personal && personal.nombre !== cerebro?.nombre) {
    const aLaVista = await mapaPersonalVisto(personal);
    const utiles = (await sugerencias(personal.nombre, prompt, ya, EXIGENCIA_PERSONAL, 3, 2)).filter((r) => !aLaVista.includes(`[${r.id}]`)).slice(0, 1);
    if (utiles.length) {
      partes.push(`Del cerebro personal ${personal.nombre}:`, ...utiles.map(lineaNota));
      nuevas.push(...utiles.map((r) => `${personal.nombre}:${r.id}`));
      await anotarSugeridas(personal.nombre, utiles.map((r) => r.id));
    }
  }
  if (!partes.length) return '';
  guardarEstado(e.session_id, { ...estado, sugeridas: [...estado.sugeridas, ...nuevas] });
  return contexto('UserPromptSubmit', partes.join('\n'));
}

/* ── Herramientas: archivos, fallos y ayudantes ─────────────────────── */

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
  return typeof codigo === 'number' && codigo !== 0;
}

/** ¿Es trabajo del proyecto? Los cerebros, la configuración de Claude y los temporales no cuentan */
function esDelTrabajo(archivo: string): boolean {
  const fuera = [resolve(raiz()), resolve(homedir(), '.claude'), resolve(tmpdir()), '/tmp', '/private/tmp', '/private/var'];
  // en las pruebas todo vive en la carpeta temporal
  const cuentan = process.env.CEREBRO_HOOKS_ESTADO ? fuera.slice(0, 2) : fuera;
  return !cuentan.some((f) => archivo === f || archivo.startsWith(f + sep));
}

export async function alUsarHerramienta(e: EntradaHook): Promise<string> {
  const herramienta = e.tool_name ?? '';
  if (herramienta === 'Bash') {
    if (bashFallo(e.tool_response)) return alFallar({ ...e, error: JSON.stringify(e.tool_response).slice(0, 1500) });
    const estado = leerEstado(e.session_id);
    if (!estado.fallos) return '';
    guardarEstado(e.session_id, { ...estado, fallos: 0 });
    if (estado.fallos < FALLOS_PARA_ANOTAR || Date.now() - estado.anotado < ANOTAR_CADA_MS) return '';
    const cerebro = await cerebroDelProyecto(e.cwd ?? process.cwd());
    if (!cerebro) return '';
    guardarEstado(e.session_id, { ...estado, fallos: 0, anotado: Date.now() });
    return contexto(
      'PostToolUse',
      `Falló ${estado.fallos} veces antes de funcionar. Si la causa no era obvia, una nota corta en el cerebro ${cerebro.nombre} con el síntoma, la causa y la solución le ahorra el camino a la próxima sesión.`,
    );
  }
  const archivo = archivoDe(e);
  if (!archivo) return '';
  if (HERRAMIENTAS_QUE_EDITAN.has(herramienta)) {
    if (!esDelTrabajo(archivo)) return '';
    const estado = leerEstado(e.session_id);
    guardarEstado(e.session_id, { ...estado, ediciones: estado.ediciones + 1 });
    return '';
  }
  if (herramienta !== 'Read') return '';
  const estado = leerEstado(e.session_id);
  if (estado.archivos.includes(archivo)) return '';
  const cwd = e.cwd ?? process.cwd();
  const cerebro = await cerebroDelProyecto(cwd);
  if (!cerebro) return '';
  const { grafo } = await abrir(cerebro.nombre);
  const notas = notasQueCitan(grafo, archivo).filter((n) => n.id !== ID_REGLAS);
  if (!notas.length) return '';
  guardarEstado(e.session_id, { ...estado, archivos: [...estado.archivos, archivo].slice(-300) });
  const vistas = notas.slice(0, NOTAS_POR_ARCHIVO);
  await anotarSugeridas(cerebro.nombre, vistas.map((n) => n.id));
  const mas = notas.length > vistas.length ? `\n… y ${notas.length - vistas.length} más.` : '';
  return contexto('PostToolUse', `Notas del cerebro ${cerebro.nombre} que citan ${rutaVisible(archivo, resolve(cwd))}:\n${vistas.map(lineaNota).join('\n')}${mas}`);
}

export async function alFallar(e: EntradaHook): Promise<string> {
  const estado = leerEstado(e.session_id);
  const siguiente = { ...estado, fallos: estado.fallos + 1 };
  guardarEstado(e.session_id, siguiente);
  const error = (e.error ?? '').trim();
  if (error.length < 20) return '';
  const cerebro = await cerebroDelProyecto(e.cwd ?? process.cwd());
  if (!cerebro) return '';
  const comandoFallido = typeof e.tool_input?.command === 'string' ? e.tool_input.command : '';
  const utiles = await sugerencias(cerebro.nombre, `${comandoFallido.slice(0, 300)} ${error.slice(0, 1200)}`, new Set(estado.sugeridas), EXIGENCIA_ERROR, 2, 1);
  if (!utiles.length) return '';
  guardarEstado(e.session_id, { ...siguiente, sugeridas: [...siguiente.sugeridas, ...utiles.map((r) => `${cerebro.nombre}:${r.id}`)] });
  await anotarSugeridas(cerebro.nombre, utiles.map((r) => r.id));
  return contexto('PostToolUseFailure', [`Notas del cerebro ${cerebro.nombre} que se parecen a este error:`, ...utiles.map(lineaNota)].join('\n'));
}

/** Claude Code avisa que empieza un ayudante, pero no qué se le pidió: se guarda al hacerle el encargo */
export async function alEncargar(e: EntradaHook): Promise<string> {
  const texto = typeof e.tool_input?.prompt === 'string' ? e.tool_input.prompt : '';
  if (!texto) return '';
  const estado = leerEstado(e.session_id);
  const tipo = typeof e.tool_input?.subagent_type === 'string' ? e.tool_input.subagent_type : 'general-purpose';
  const vigentes = estado.encargos.filter((x) => Date.now() - x.ts < 10 * 60 * 1000);
  guardarEstado(e.session_id, { ...estado, encargos: [...vigentes, { tipo, texto: texto.slice(0, 2500), ts: Date.now() }].slice(-40) });
  return '';
}

export async function alAbrirSubagente(e: EntradaHook): Promise<string> {
  const cerebro = await cerebroDelProyecto(e.cwd ?? process.cwd());
  if (!cerebro) return '';
  const lineas = [`Memoria de este proyecto: el cerebro ${cerebro.nombre} de Orbis (herramientas \`mcp__orbis__buscar\` y \`mcp__orbis__leer\`). ${COMO_SE_USA}`];
  const estado = leerEstado(e.session_id);
  const i = estado.encargos.findIndex((x) => x.tipo === (e.agent_type ?? 'general-purpose'));
  if (i >= 0) {
    const encargo = estado.encargos[i];
    guardarEstado(e.session_id, { ...estado, encargos: estado.encargos.filter((_, k) => k !== i) });
    const utiles = await sugerencias(cerebro.nombre, encargo.texto, new Set([`${cerebro.nombre}:${ID_REGLAS}`]), 1, 4);
    if (utiles.length) {
      lineas.push('', 'Notas que se parecen al encargo:', ...utiles.map(lineaNota));
      await anotarSugeridas(cerebro.nombre, utiles.map((r) => r.id));
    }
  }
  return contexto('SubagentStart', lineas.join('\n'));
}

/* ── Al terminar y al compactar ─────────────────────────────────────── */

export async function alTerminar(e: EntradaHook): Promise<string> {
  // ya se le recordó en esta vuelta, o la sesión solo está esperando algo que sigue corriendo
  if (e.stop_hook_active || !e.session_id || e.background_tasks?.length) return '';
  const estado = leerEstado(e.session_id);
  const desdeElUltimo = estado.ediciones - estado.edicionesAlRecordar;
  const falta = estado.recordadoEn ? EDICIONES_PARA_INSISTIR : EDICIONES_PARA_RECORDAR;
  if (desdeElUltimo < falta || Date.now() - estado.recordadoEn < INSISTIR_CADA_MS) return '';
  const cerebro = await cerebroDelProyecto(e.cwd ?? process.cwd());
  if (!cerebro) return '';
  const corta = e.session_id.slice(0, 8);
  const guardo = (await leerEventos(cerebro.nombre)).filter((ev) => ev.accion === 'escribir' && ev.sesion === corta).at(-1);
  const desde = Math.max(estado.recordadoEn, Date.now() - INSISTIR_CADA_MS);
  guardarEstado(e.session_id, { ...estado, edicionesAlRecordar: estado.ediciones, recordadoEn: Date.now() });
  if (guardo && Date.parse(guardo.ts) >= desde) return '';
  return contexto(
    'Stop',
    `Esta sesión editó ${desdeElUltimo} archivos y no ha guardado nada en el cerebro ${cerebro.nombre}. ` +
      'Si se decidió o se descubrió algo que otra sesión necesitaría y no está en el código (una decisión y su porqué, una trampa, una causa, una preferencia del usuario, en qué quedó el trabajo), ' +
      'se guarda ahora con `escribir` o `editar`. Si no hay nada así, no hace falta guardar ni comentarlo. El último mensaje al usuario sigue siendo el resultado de su tarea.',
  );
}

export async function alCompactar(e: EntradaHook): Promise<string> {
  const cerebro = await cerebroDelProyecto(e.cwd ?? process.cwd());
  if (!cerebro) return '';
  const estado = leerEstado(e.session_id);
  guardarEstado(e.session_id, { ...estado, compactada: true });
  // Claude Code usa esta salida como instrucciones para el resumen de la compactación
  return (
    `Al resumir, agrega al final una sección «Pendiente de guardar en el cerebro ${cerebro.nombre}» con las decisiones (y su porqué), ` +
    'causas raíz, trampas y preferencias del usuario de esta conversación que no se hayan guardado ya en el cerebro, con el detalle ' +
    'suficiente para escribir cada nota después. Cita textual cualquier prohibición o regla nueva que haya dado el usuario. Si no hay nada así, omite la sección.'
  );
}

export const MANEJADORES: Record<string, (e: EntradaHook) => Promise<string>> = {
  inicio: alIniciar,
  reglas: alPedirReglas,
  mensaje: alEnviarMensaje,
  herramienta: alUsarHerramienta,
  fallo: alFallar,
  encargo: alEncargar,
  subagente: alAbrirSubagente,
  cierre: alTerminar,
  compactar: alCompactar,
};

/** Atiende un evento a nombre de su sesión: lo que registre el núcleo queda firmado por ella */
export function atenderHook(evento: string, e: EntradaHook): Promise<string> {
  const manejador = MANEJADORES[evento];
  if (!manejador) return Promise.resolve('');
  return enLlamada({ sesion: e.session_id, cwd: e.cwd ?? process.cwd(), origen: 'agente' }, () => manejador(e));
}

async function principal(): Promise<void> {
  const evento = process.argv[2] ?? '';
  if (!MANEJADORES[evento]) return;
  let texto = '';
  for await (const parte of process.stdin) texto += parte;
  const salida = await atenderHook(evento, JSON.parse(texto || '{}') as EntradaHook);
  if (salida) process.stdout.write(`${salida}\n`);
}

// solo como programa (hooks.ts o cerebro-hooks.mjs): el motor y el servidor MCP importan este módulo y no deben arrancarlo
if (process.argv[1] && /(hooks\.ts|cerebro-hooks\.mjs)$/.test(process.argv[1])) {
  principal().catch((err) => {
    if (process.env.CEREBRO_HOOKS_DEPURAR) console.error(err);
  });
}
