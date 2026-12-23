import { AsyncLocalStorage } from 'node:async_hooks';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, watch, type FSWatcher } from 'node:fs';
import { appendFile, copyFile, mkdir, open, readdir, readFile, rename, rm, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { bolsaDe, recordarBolsa, type Bolsa } from './busqueda.ts';
import { proyectoActual, sesionActual } from './llamada.ts';
import { ErrorNota, escribirNota, hoy, leerNota } from './nota.ts';
import type { Accion, MetaCerebro, Nota, Uso } from './tipos.ts';

export { origenActual, proyectoActual, sesionActual } from './llamada.ts';

const NOMBRE_VALIDO = /^[a-z0-9][a-z0-9-]{0,40}$/;
const ID_VALIDO = /^[a-z0-9][a-z0-9-]{0,79}$/;
const ARCHIVO_META = 'cerebro.json';
const ARCHIVO_ACTIVIDAD = '.actividad.jsonl';
const ARCHIVO_USO = '.uso.json';
const ARCHIVO_MAPA = 'MAPA.md';
// El nombre lleva la versión: un programa viejo que siga abierto usa el suyo, y no se borran el índice el uno al otro
const ARCHIVO_INDICE = '.indice-3.json';
const ARCHIVO_BLOQUEO = '.bloqueo';
const ARCHIVO_RESPALDO = '.ultimo-respaldo';
export const ARCHIVO_PREGUNTAS = 'preguntas.json';
const VERSION_INDICE = 3;
// Lo que no se versiona: telemetría local y archivos que se regeneran
const IGNORADOS = [ARCHIVO_ACTIVIDAD, ARCHIVO_USO, ARCHIVO_MAPA, ARCHIVO_INDICE, '.indice.json', ARCHIVO_BLOQUEO, ARCHIVO_RESPALDO, '.revision.json', '*.tmp'];
const ACTIVIDAD_MAXIMA = 512 * 1024;
const ACTIVIDAD_CONSERVA = 1500;
const RESPALDOS_QUE_SE_GUARDAN = 7;

export interface Configuracion {
  /** carpeta de los cerebros; la fija el instalador */
  raiz?: string;
  /** carpeta de los respaldos diarios; lo ideal es otro disco */
  respaldo?: string;
  /** puerto del motor siempre encendido, si está instalado */
  motor?: number;
}

/** Ajustes del equipo: los escribe `npm run instalar` en ~/.claude/cerebro/config.json */
export function rutaConfiguracion(): string {
  return join(homedir(), '.claude', 'cerebro', 'config.json');
}

let configuracion: Configuracion | undefined;

export function leerConfiguracion(): Configuracion {
  if (configuracion) return configuracion;
  try {
    configuracion = JSON.parse(readFileSync(rutaConfiguracion(), 'utf8')) as Configuracion;
  } catch {
    configuracion = {};
  }
  return configuracion;
}

// Orden: variable de entorno, ajuste del equipo, y por último la carpeta de siempre
export function raiz(): string {
  return process.env.CEREBRO_RAIZ ?? leerConfiguracion().raiz ?? join(homedir(), 'Documents', 'Cerebros');
}

export function raizRespaldos(): string {
  return process.env.CEREBRO_RESPALDO ?? leerConfiguracion().respaldo ?? join(dirname(raiz()), 'Cerebros-respaldo');
}

export function rutaCerebro(nombre: string): string {
  if (!NOMBRE_VALIDO.test(nombre)) {
    throw new ErrorNota(`Nombre de cerebro no válido: "${nombre}". Usa minúsculas, números y guiones (ej. mi-proyecto).`);
  }
  return join(raiz(), nombre);
}

function rutaNota(nombre: string, id: string): string {
  if (!ID_VALIDO.test(id)) throw new ErrorNota(`Id de nota no válido: "${id}". Usa minúsculas, números y guiones, hasta 80 caracteres.`);
  return join(rutaCerebro(nombre), 'notas', `${id}.md`);
}

let temporales = 0;

async function escribirAtomico(ruta: string, texto: string): Promise<void> {
  // el número evita que dos escrituras del mismo proceso compartan el archivo a medias
  const tmp = `${ruta}.${process.pid}-${++temporales}.tmp`;
  await writeFile(tmp, texto, 'utf8');
  await rename(tmp, ruta);
}

export async function leerMeta(nombre: string): Promise<MetaCerebro> {
  const ruta = join(rutaCerebro(nombre), ARCHIVO_META);
  if (!existsSync(ruta)) {
    const otros = (await listarCerebros().catch(() => [])).map((c) => c.nombre);
    throw new ErrorNota(
      `No existe el cerebro "${nombre}" en ${raiz()}.` +
        (otros.length ? ` Los que hay: ${otros.join(', ')}.` : ' Aún no hay ninguno: créalo con `crear <nombre> "<descripción>"`.'),
    );
  }
  const meta = JSON.parse(await readFile(ruta, 'utf8')) as Partial<MetaCerebro> & { presupuesto_mapa?: number };
  return {
    nombre,
    descripcion: meta.descripcion ?? '',
    personal: meta.personal === true,
    creado: meta.creado ?? '',
    presupuestoMapa: meta.presupuestoMapa ?? meta.presupuesto_mapa,
    repo: meta.repo,
  };
}

export async function guardarMeta(meta: MetaCerebro): Promise<void> {
  const { nombre, ...resto } = meta;
  const limpio = Object.fromEntries(Object.entries({ nombre, ...resto }).filter(([, v]) => v !== undefined));
  await escribirAtomico(join(rutaCerebro(nombre), ARCHIVO_META), `${JSON.stringify(limpio, null, 2)}\n`);
}

let nombresVistos: { hasta: number; nombres: Set<string> } | undefined;

/** Síncrono y barato: lo usa el grafo para reconocer enlaces [[cerebro:id]] */
export function nombresDeCerebros(): Set<string> {
  if (vivos && nombresVistos && Date.now() < nombresVistos.hasta) return nombresVistos.nombres;
  let nombres = new Set<string>();
  try {
    nombres = new Set(readdirSync(raiz()).filter((n) => NOMBRE_VALIDO.test(n) && existsSync(join(raiz(), n, ARCHIVO_META))));
  } catch {
    // la carpeta todavía no existe
  }
  nombresVistos = { hasta: Date.now() + 5000, nombres };
  return nombres;
}

export async function listarCerebros(): Promise<MetaCerebro[]> {
  if (!existsSync(raiz())) return [];
  const entradas = await readdir(raiz(), { withFileTypes: true });
  const metas: MetaCerebro[] = [];
  for (const e of entradas) {
    if (!e.isDirectory() || !NOMBRE_VALIDO.test(e.name)) continue;
    if (!existsSync(join(raiz(), e.name, ARCHIVO_META))) continue;
    metas.push(await leerMeta(e.name));
  }
  return metas.sort((a, b) => Number(b.personal) - Number(a.personal) || a.nombre.localeCompare(b.nombre));
}

export async function crearCerebro(nombre: string, descripcion: string, personal = false, repo?: string): Promise<MetaCerebro> {
  const dir = rutaCerebro(nombre);
  if (existsSync(join(dir, ARCHIVO_META))) throw new ErrorNota(`El cerebro "${nombre}" ya existe. Úsalo tal cual o elige otro nombre.`);
  await mkdir(join(dir, 'notas'), { recursive: true });
  const meta: MetaCerebro = { nombre, descripcion, personal, creado: hoy(), repo };
  await guardarMeta(meta);
  nombresVistos = undefined;
  await asegurarGitignore(dir);
  await commit(nombre, `cerebro: crea ${nombre}`);
  return meta;
}

/* ── Notas e índice en caché ────────────────────────────────────────── */

interface EntradaIndice {
  mtimeMs: number;
  size: number;
  nota: Nota;
  bolsa: Bolsa;
}

interface Indice {
  version: number;
  notas: Record<string, EntradaIndice>;
}

/**
 * Lo que el motor encendido guarda en memoria de cada cerebro. Un programa suelto lee el índice del disco en cada
 * orden; el motor lo lee una vez y después solo lo que cambia.
 */
interface CerebroVivo {
  /** no se modifica: cada cambio pone un mapa nuevo, y así lo que se calcula a partir de él sabe si sigue vigente */
  notas: Map<string, Nota>;
  errores: Map<string, string>;
  archivos: Map<string, { mtimeMs: number; size: number }>;
  /** cuándo se comparó con el disco por última vez */
  revisado: number;
  sucio: boolean;
  /** ya se leyó el índice del disco */
  listo: boolean;
  poniendoAlDia?: Promise<void>;
  vigilante?: FSWatcher;
}

let vivos: Map<string, CerebroVivo> | undefined;
/** Aunque el vigilante no avise, cada tanto se compara con el disco */
const COMPARAR_CADA_MS = 4000;
const GUARDAR_INDICE_MS = 20000;

/** Lo llama el motor al arrancar: desde ahí las notas viven en memoria y lo que puede esperar se hace aparte */
export function encenderMemoriaViva(): void {
  vivos ??= new Map();
}

export function memoriaViva(): boolean {
  return !!vivos;
}

/** Huella del archivo tal cual está en el disco. Es la misma que usa git, y por eso su historial la encuentra. */
export function versionDe(texto: string): string {
  const bytes = Buffer.from(texto, 'utf8');
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex').slice(0, 10);
}

function analizar(id: string, crudo: string): Nota {
  return { ...leerNota(id, crudo), version: versionDe(crudo) };
}

async function leerIndice(raizCerebro: string): Promise<Indice> {
  try {
    const leido = JSON.parse(await readFile(join(raizCerebro, ARCHIVO_INDICE), 'utf8')) as Indice;
    if (leido.version === VERSION_INDICE) return leido;
  } catch {
    // sin índice o ilegible: se rehace
  }
  return { version: VERSION_INDICE, notas: {} };
}

/**
 * Lee las notas. Cada una se analiza una sola vez: mientras el archivo no cambie (fecha y tamaño), sale del
 * índice en caché junto con sus términos de búsqueda. El índice se puede borrar sin perder nada.
 */
export async function cargarNotas(nombre: string): Promise<{ notas: Map<string, Nota>; errores: string[] }> {
  if (vivos) return cargarVivo(nombre, vivos);
  const raizCerebro = rutaCerebro(nombre);
  const dir = join(raizCerebro, 'notas');
  const notas = new Map<string, Nota>();
  const errores: string[] = [];
  if (!existsSync(dir)) return { notas, errores };

  const indice = await leerIndice(raizCerebro);
  const archivos = (await readdir(dir)).filter((a) => a.endsWith('.md'));
  const nuevo: Indice = { version: VERSION_INDICE, notas: {} };
  let cambio = archivos.length !== Object.keys(indice.notas).length;
  await Promise.all(
    archivos.map(async (archivo) => {
      const id = archivo.slice(0, -3);
      try {
        const ruta = join(dir, archivo);
        const { mtimeMs, size } = await stat(ruta);
        const previa = indice.notas[id];
        if (previa && previa.mtimeMs === mtimeMs && previa.size === size) {
          nuevo.notas[id] = previa;
          return;
        }
        const nota = analizar(id, await readFile(ruta, 'utf8'));
        nuevo.notas[id] = { mtimeMs, size, nota, bolsa: bolsaDe(nota) };
        cambio = true;
      } catch (e) {
        errores.push(e instanceof Error ? e.message : String(e));
      }
    }),
  );
  for (const id of Object.keys(nuevo.notas).sort()) {
    const { nota, bolsa } = nuevo.notas[id];
    recordarBolsa(nota, bolsa);
    notas.set(id, nota);
  }
  if (cambio) {
    try {
      await asegurarGitignore(raizCerebro);
      await escribirAtomico(join(raizCerebro, ARCHIVO_INDICE), JSON.stringify(nuevo));
    } catch {
      // el índice es solo una caché
    }
  }
  return { notas, errores: errores.sort() };
}

async function cargarVivo(nombre: string, todos: Map<string, CerebroVivo>): Promise<{ notas: Map<string, Nota>; errores: string[] }> {
  const dir = join(rutaCerebro(nombre), 'notas');
  let v = todos.get(nombre);
  if (!v) {
    v = { notas: new Map(), errores: new Map(), archivos: new Map(), revisado: 0, sucio: true, listo: false };
    todos.set(nombre, v);
  }
  if (!existsSync(dir)) {
    todos.delete(nombre);
    v.vigilante?.close();
    return { notas: new Map(), errores: [] };
  }
  if (v.sucio || Date.now() - v.revisado > COMPARAR_CADA_MS) {
    const este = v;
    este.poniendoAlDia ??= ponerAlDia(nombre, dir, este).finally(() => {
      este.poniendoAlDia = undefined;
    });
    await este.poniendoAlDia;
  }
  return { notas: v.notas, errores: [...v.errores.values()].sort() };
}

async function ponerAlDia(nombre: string, dir: string, v: CerebroVivo): Promise<void> {
  const delDisco = v.listo ? undefined : await leerIndice(rutaCerebro(nombre));
  if (!v.vigilante) {
    try {
      v.vigilante = watch(dir, { persistent: false }, () => {
        v.sucio = true;
      });
      v.vigilante.on('error', () => undefined);
    } catch {
      // sin vigilante queda la comparación de cada tanto
    }
  }
  v.sucio = false;
  const nombres = (await readdir(dir)).filter((a) => a.endsWith('.md'));
  const siguiente = new Map<string, Nota>();
  let cambio = !v.listo;
  const leidas = await Promise.all(
    nombres.map(async (archivo): Promise<[string, Nota] | undefined> => {
      const id = archivo.slice(0, -3);
      const ruta = join(dir, archivo);
      try {
        const { mtimeMs, size } = await stat(ruta);
        const antes = v.archivos.get(id);
        const conocida = v.notas.get(id);
        if (antes && antes.mtimeMs === mtimeMs && antes.size === size && (conocida || v.errores.has(id))) return conocida && [id, conocida];
        cambio = true;
        v.archivos.set(id, { mtimeMs, size });
        const guardada = delDisco?.notas[id];
        if (guardada && guardada.mtimeMs === mtimeMs && guardada.size === size) {
          recordarBolsa(guardada.nota, guardada.bolsa);
          return [id, guardada.nota];
        }
        const nota = analizar(id, await readFile(ruta, 'utf8'));
        v.errores.delete(id);
        return [id, nota];
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
          v.errores.set(id, e instanceof Error ? e.message : String(e));
          cambio = true;
        }
        return undefined;
      }
    }),
  );
  for (const par of leidas) if (par) siguiente.set(par[0], par[1]);
  const presentes = new Set(nombres.map((a) => a.slice(0, -3)));
  for (const id of [...v.archivos.keys()]) {
    if (presentes.has(id)) continue;
    v.archivos.delete(id);
    v.errores.delete(id);
    cambio = true;
  }
  if (cambio) {
    v.notas = new Map([...siguiente].sort(([a], [b]) => (a < b ? -1 : 1)));
    if (v.listo) guardarIndiceDespues(nombre);
  }
  v.listo = true;
  v.revisado = Date.now();
}

/** Una nota que acaba de escribir (o borrar) este mismo motor: no hay que volver a leerla del disco */
async function anotarEnVivo(nombre: string, id: string, nota: Nota | undefined): Promise<void> {
  const v = vivos?.get(nombre);
  if (!v?.listo) return;
  const siguiente = new Map(v.notas);
  if (nota) {
    const { mtimeMs, size } = await stat(rutaNota(nombre, id));
    v.archivos.set(id, { mtimeMs, size });
    v.errores.delete(id);
    siguiente.set(id, nota);
  } else {
    v.archivos.delete(id);
    siguiente.delete(id);
  }
  v.notas = siguiente;
  guardarIndiceDespues(nombre);
}

const despues = new Map<string, { reloj: NodeJS.Timeout; tarea: () => Promise<unknown> }>();

/** Junta varias peticiones de lo mismo y la hace una vez, un rato después. Solo la usa el motor. */
export function hacerDespues(clave: string, ms: number, tarea: () => Promise<unknown>): void {
  if (despues.has(clave)) return;
  const reloj = setTimeout(() => {
    despues.delete(clave);
    void tarea().catch(() => undefined);
  }, ms);
  reloj.unref();
  despues.set(clave, { reloj, tarea });
}

/** El índice del disco es para el próximo arranque y para quien corra Orbis sin el motor: puede esperar */
function guardarIndiceDespues(nombre: string): void {
  hacerDespues(`indice:${nombre}`, GUARDAR_INDICE_MS, async () => {
    const v = vivos?.get(nombre);
    if (!v?.listo) return;
    const indice: Indice = { version: VERSION_INDICE, notas: {} };
    for (const [id, nota] of v.notas) {
      const a = v.archivos.get(id);
      if (a) indice.notas[id] = { ...a, nota, bolsa: bolsaDe(nota) };
    }
    await asegurarGitignore(rutaCerebro(nombre));
    await escribirAtomico(join(rutaCerebro(nombre), ARCHIVO_INDICE), JSON.stringify(indice));
  });
}

/** Al apagar el motor: termina lo que había dejado para después */
export async function terminarPendientes(): Promise<void> {
  const tareas = [...despues.values()];
  despues.clear();
  for (const { reloj, tarea } of tareas) {
    clearTimeout(reloj);
    await tarea().catch(() => undefined);
  }
  await Promise.all([...colasGit.values()]);
  for (const v of vivos?.values() ?? []) v.vigilante?.close();
}

export async function guardarNota(nombre: string, nota: Nota): Promise<Nota> {
  await mkdir(join(rutaCerebro(nombre), 'notas'), { recursive: true });
  const texto = escribirNota(nota);
  const guardada = { ...nota, version: versionDe(texto) };
  await escribirAtomico(rutaNota(nombre, nota.id), texto);
  recordarVersion(guardada.version, texto);
  await anotarEnVivo(nombre, nota.id, guardada);
  return guardada;
}

export async function borrarArchivoDeNota(nombre: string, id: string): Promise<void> {
  await unlink(rutaNota(nombre, id));
  await anotarEnVivo(nombre, id, undefined);
}

/* ── Versiones ──────────────────────────────────────────────────────── */

// Las últimas versiones escritas, por si su commit todavía no se hace
const versiones = new Map<string, string>();
const VERSIONES_EN_MEMORIA = 400;

function recordarVersion(version: string, texto: string): void {
  versiones.delete(version);
  versiones.set(version, texto);
  if (versiones.size > VERSIONES_EN_MEMORIA) versiones.delete(versiones.keys().next().value as string);
}

/** La nota tal como estaba en una versión, de la memoria o del historial de git */
export async function textoDeVersion(nombre: string, id: string, version: string): Promise<string | undefined> {
  if (!/^[0-9a-f]{7,40}$/.test(version)) return undefined;
  const enMemoria = versiones.get(version.slice(0, 10));
  if (enMemoria !== undefined) return enMemoria;
  const actual = await readFile(rutaNota(nombre, id), 'utf8').catch(() => undefined);
  if (actual !== undefined && versionDe(actual) === version.slice(0, 10)) return actual;
  const dir = rutaCerebro(nombre);
  if (!existsSync(join(dir, '.git'))) return undefined;
  const r = await enCola(nombre, () => git(dir, ['cat-file', 'blob', version], false));
  return r.ok ? r.salida : undefined;
}

/** Une dos cambios hechos sobre el mismo texto. `choques` dice cuántas partes tocaron los dos. */
export async function unirCambios(base: string, actual: string, nuevo: string): Promise<{ texto: string; choques: number } | undefined> {
  const dir = join(raiz(), '.union');
  const clave = `${process.pid}-${++temporales}`;
  const rutas = ['actual', 'base', 'nuevo'].map((n) => join(dir, `${clave}-${n}`));
  try {
    await mkdir(dir, { recursive: true });
    const conFin = (t: string) => (t.endsWith('\n') ? t : `${t}\n`);
    await Promise.all([writeFile(rutas[0], conFin(actual)), writeFile(rutas[1], conFin(base)), writeFile(rutas[2], conFin(nuevo))]);
    return await new Promise((resolve) => {
      execFile('git', ['merge-file', '-p', '-q', ...rutas], { timeout: 10000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => {
        const codigo = error ? (error as { code?: unknown }).code : 0;
        // git devuelve cuántos choques hubo (hasta 127); otro código es que no pudo
        if (typeof codigo !== 'number' || codigo < 0 || codigo > 127) resolve(undefined);
        else resolve({ texto: stdout, choques: codigo });
      });
    });
  } catch {
    return undefined;
  } finally {
    await Promise.all(rutas.map((r) => rm(r, { force: true }))).catch(() => undefined);
  }
}

// Idempotente: repara el .gitignore de cerebros creados con versiones anteriores
async function asegurarGitignore(dir: string): Promise<void> {
  const ruta = join(dir, '.gitignore');
  const actual = existsSync(ruta) ? await readFile(ruta, 'utf8') : '';
  const faltan = IGNORADOS.filter((p) => !actual.split(/\r?\n/).includes(p));
  if (faltan.length) await writeFile(ruta, `${actual}${actual && !actual.endsWith('\n') ? '\n' : ''}${faltan.join('\n')}\n`, 'utf8');
}

const mapasPropios = new Map<string, string>();
const mapaEnDisco = (nombre: string): Promise<string> => readFile(join(rutaCerebro(nombre), ARCHIVO_MAPA), 'utf8').catch(() => '');

export async function guardarMapa(nombre: string, texto: string): Promise<void> {
  const dir = rutaCerebro(nombre);
  mapasPropios.set(nombre, texto);
  if ((await mapaEnDisco(nombre)) === texto) return;
  await asegurarGitignore(dir);
  await escribirAtomico(join(dir, ARCHIVO_MAPA), texto);
}

/** ¿El mapa que hay lo escribió otro programa? Una sesión abierta desde antes de actualizar Orbis lo deja a su manera */
export async function mapaAjeno(nombre: string): Promise<boolean> {
  return (await mapaEnDisco(nombre)) !== mapasPropios.get(nombre);
}

/* ── Bloqueo entre sesiones ─────────────────────────────────────────── */

const BLOQUEO_VIEJO_MS = 12000;
const BLOQUEO_LATIDO_MS = 3000;
const BLOQUEO_ESPERA_MS = 20000;
/** Cerebros que ya tiene bloqueados la tarea en curso: volver a pedirlos no espera (sería esperarse a sí misma) */
const bloqueados = new AsyncLocalStorage<ReadonlySet<string>>();
const filas = new Map<string, Promise<unknown>>();

function procesoVivo(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function tomarBloqueo(nombre: string, ruta: string): Promise<void> {
  const inicio = Date.now();
  for (;;) {
    try {
      const fh = await open(ruta, 'wx');
      await fh.writeFile(`${process.pid} ${new Date().toISOString()}\n`);
      await fh.close();
      return;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      const dueno = await readFile(ruta, 'utf8').catch(() => '');
      const edad = Date.now() - (await stat(ruta).then((s) => s.mtimeMs, () => Date.now()));
      const pid = Number(dueno.split(' ')[0]);
      // un proceso que murió a mitad deja el bloqueo puesto: si ya no existe, o pasa un rato sin renovarlo, se quita
      const abandonado = edad > BLOQUEO_VIEJO_MS || (Number.isInteger(pid) && pid > 0 && edad > 500 && !procesoVivo(pid));
      if (abandonado) {
        // se vuelve a mirar justo antes: otro pudo quitarlo y poner el suyo
        if ((await readFile(ruta, 'utf8').catch(() => '')) === dueno) await rm(ruta, { force: true });
      } else if (Date.now() - inicio > BLOQUEO_ESPERA_MS) {
        throw new ErrorNota(
          `Otra sesión está escribiendo en "${nombre}" hace más de ${BLOQUEO_ESPERA_MS / 1000} s. Vuelve a intentarlo en unos segundos; ` +
            `si nadie más lo usa, borra ${ruta}.`,
        );
      } else await new Promise((r) => setTimeout(r, 40 + Math.random() * 80));
    }
  }
}

/**
 * Una sola escritura a la vez por cerebro, aunque haya varias sesiones de Claude Code abiertas: sin esto dos
 * agentes pueden pisar el mapa o dejar un commit a medias. Dentro de un mismo proceso se hace fila; el archivo de
 * bloqueo es para los demás procesos.
 */
export async function conBloqueo<T>(nombre: string, tarea: () => Promise<T>): Promise<T> {
  const mios = bloqueados.getStore();
  if (mios?.has(nombre)) return tarea();
  const ruta = join(rutaCerebro(nombre), ARCHIVO_BLOQUEO);
  const turno = async (): Promise<T> => {
    await tomarBloqueo(nombre, ruta);
    // mientras trabaja, renueva la fecha del bloqueo: así una tarea larga no se confunde con una abandonada
    const latido = setInterval(() => void utimes(ruta, new Date(), new Date()).catch(() => undefined), BLOQUEO_LATIDO_MS);
    latido.unref();
    try {
      return await bloqueados.run(new Set([...(mios ?? []), nombre]), tarea);
    } finally {
      clearInterval(latido);
      await rm(ruta, { force: true });
    }
  };
  const anterior = filas.get(nombre) ?? Promise.resolve();
  const este = anterior.then(turno, turno);
  const cola = este.catch(() => undefined);
  filas.set(nombre, cola);
  try {
    return await este;
  } finally {
    if (filas.get(nombre) === cola) filas.delete(nombre);
  }
}

/* ── Actividad y uso ────────────────────────────────────────────────── */

export type { Accion };

export interface Evento {
  ts: string;
  accion: Accion;
  notas: string[];
  pid: number;
  /** sesión de Claude Code y proyecto desde donde se llamó */
  sesion?: string;
  proyecto?: string;
  /** lo que se buscó y cuánto se devolvió, para medir si la memoria ayuda */
  consulta?: string;
  tokens?: number;
  /** en una lectura o una escritura, la versión de cada nota (en el orden de `notas`) */
  versiones?: string[];
}

// La app visual vigila este archivo para encender las neuronas en vivo
export async function registrarActividad(
  nombre: string,
  accion: Accion,
  notas: string[],
  extra: { consulta?: string; tokens?: number; versiones?: string[] } = {},
): Promise<void> {
  const evento: Evento = {
    ts: new Date().toISOString(),
    accion,
    notas,
    pid: process.pid,
    sesion: sesionActual(),
    proyecto: proyectoActual(),
    ...extra,
  };
  try {
    await appendFile(join(rutaCerebro(nombre), ARCHIVO_ACTIVIDAD), `${JSON.stringify(evento)}\n`, 'utf8');
  } catch {
    // la actividad es telemetría local; nunca debe tumbar una lectura
  }
}

function analizarEventos(texto: string): Evento[] {
  const eventos: Evento[] = [];
  for (const linea of texto.split('\n')) {
    if (!linea) continue;
    try {
      eventos.push(JSON.parse(linea) as Evento);
    } catch {
      // línea truncada por una escritura concurrente
    }
  }
  return eventos;
}

const eventosVivos = new Map<string, { leido: number; eventos: Evento[] }>();

/** Quien lo recibe no lo modifica: en el motor es el mismo arreglo para todos */
export async function leerEventos(nombre: string): Promise<Evento[]> {
  const ruta = join(rutaCerebro(nombre), ARCHIVO_ACTIVIDAD);
  const tamano = await stat(ruta).then((x) => x.size, () => 0);
  if (!tamano) return [];
  const previo = vivos ? eventosVivos.get(nombre) : undefined;
  if (previo && previo.leido === tamano) return previo.eventos;
  // si solo creció, se lee lo nuevo; si se acortó es que se resumió lo viejo y se lee todo
  const desde = previo && previo.leido < tamano ? previo.leido : 0;
  const fh = await open(ruta, 'r');
  let texto: string;
  try {
    const bytes = Buffer.alloc(tamano - desde);
    const { bytesRead } = await fh.read(bytes, 0, bytes.length, desde);
    // solo líneas completas: la última puede estar a medio escribir
    const corte = bytes.lastIndexOf(10, bytesRead - 1) + 1;
    texto = bytes.toString('utf8', 0, corte);
    const eventos = desde ? [...(previo as { eventos: Evento[] }).eventos, ...analizarEventos(texto)] : analizarEventos(texto);
    if (vivos) eventosVivos.set(nombre, { leido: desde + corte, eventos });
    return eventos;
  } finally {
    await fh.close();
  }
}

async function leerUsoGuardado(nombre: string): Promise<Record<string, Uso>> {
  try {
    return JSON.parse(await readFile(join(rutaCerebro(nombre), ARCHIVO_USO), 'utf8')) as Record<string, Uso>;
  } catch {
    return {};
  }
}

const MEDIA_VIDA_DIAS = 21;
const usosVivos = new WeakMap<Evento[], Map<string, Uso>>();

/**
 * Cuánto se usa cada nota. `interes` es lo mismo pero perdiendo peso con los días: una nota que se abrió mucho hace
 * dos meses no dice lo que importa hoy.
 */
export async function leerUso(nombre: string): Promise<Map<string, Uso>> {
  const eventos = await leerEventos(nombre);
  const listo = vivos ? usosVivos.get(eventos) : undefined;
  if (listo) return listo;
  const ahora = Date.now();
  const peso = (ts: string | undefined) => (ts ? 0.5 ** (Math.max(0, ahora - Date.parse(ts)) / 86400000 / MEDIA_VIDA_DIAS) : 0);
  const uso = new Map<string, Uso>();
  for (const [id, u] of Object.entries(await leerUsoGuardado(nombre))) {
    uso.set(id, { lecturas: u.lecturas, ultimaLectura: u.ultimaLectura, interes: u.lecturas * peso(u.ultimaLectura) * 0.5 });
  }
  for (const e of eventos) {
    if (e.accion !== 'leer') continue;
    for (const id of e.notas) {
      const u = uso.get(id);
      uso.set(id, { lecturas: (u?.lecturas ?? 0) + 1, ultimaLectura: e.ts, interes: (u?.interes ?? 0) + peso(e.ts) });
    }
  }
  if (vivos) usosVivos.set(eventos, uso);
  return uso;
}

/**
 * El registro de actividad no crece sin límite: al pasar el tope, lo viejo se resume en .uso.json (cuántas veces
 * se leyó cada nota) y quedan solo los eventos recientes. Se llama dentro del bloqueo de escritura.
 */
export async function rotarActividad(nombre: string): Promise<boolean> {
  const ruta = join(rutaCerebro(nombre), ARCHIVO_ACTIVIDAD);
  const tamano = await stat(ruta).then((s) => s.size, () => 0);
  if (tamano < ACTIVIDAD_MAXIMA) return false;
  const lineas = (await readFile(ruta, 'utf8')).split('\n').filter(Boolean);
  const viejas = lineas.slice(0, -ACTIVIDAD_CONSERVA);
  const guardado = await leerUsoGuardado(nombre);
  for (const linea of viejas) {
    try {
      const e = JSON.parse(linea) as Evento;
      if (e.accion !== 'leer') continue;
      for (const id of e.notas) guardado[id] = { lecturas: (guardado[id]?.lecturas ?? 0) + 1, ultimaLectura: e.ts };
    } catch {
      // ignorada
    }
  }
  await escribirAtomico(join(rutaCerebro(nombre), ARCHIVO_USO), JSON.stringify(guardado));
  await escribirAtomico(ruta, `${lineas.slice(-ACTIVIDAD_CONSERVA).join('\n')}\n`);
  eventosVivos.delete(nombre);
  return true;
}

/* ── Respaldo ───────────────────────────────────────────────────────── */

/**
 * Copia las notas y los ajustes del cerebro a la carpeta de respaldos, una carpeta por día, y conserva las últimas.
 * Protege de borrar o dañar notas; para sobrevivir a un daño del disco la carpeta debe estar en otro disco.
 */
export async function respaldar(nombre: string): Promise<{ destino: string; archivos: number }> {
  const origen = rutaCerebro(nombre);
  const base = join(raizRespaldos(), nombre);
  const destino = join(base, hoy());
  await mkdir(join(destino, 'notas'), { recursive: true });
  let archivos = 0;
  for (const archivo of [ARCHIVO_META, ARCHIVO_PREGUNTAS]) {
    if (!existsSync(join(origen, archivo))) continue;
    await copyFile(join(origen, archivo), join(destino, archivo));
    archivos++;
  }
  for (const archivo of await readdir(join(origen, 'notas')).catch(() => [] as string[])) {
    if (!archivo.endsWith('.md')) continue;
    await copyFile(join(origen, 'notas', archivo), join(destino, 'notas', archivo));
    archivos++;
  }
  const dias = (await readdir(base)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  for (const viejo of dias.slice(0, -RESPALDOS_QUE_SE_GUARDAN)) await rm(join(base, viejo), { recursive: true, force: true });
  await writeFile(join(origen, ARCHIVO_RESPALDO), hoy(), 'utf8');
  return { destino, archivos };
}

/** Un respaldo al día, la primera vez que se escribe. El motor lo hace aparte: nadie tiene que esperarlo. */
export async function respaldoDiario(nombre: string): Promise<void> {
  if (vivos) return hacerDespues(`respaldo:${nombre}`, 3000, () => respaldarSiFalta(nombre));
  await respaldarSiFalta(nombre);
}

async function respaldarSiFalta(nombre: string): Promise<void> {
  try {
    const ultimo = await readFile(join(rutaCerebro(nombre), ARCHIVO_RESPALDO), 'utf8').catch(() => '');
    if (ultimo.trim() !== hoy()) await respaldar(nombre);
  } catch {
    // un respaldo que falla no debe impedir guardar la nota
  }
}

/* ── Git ────────────────────────────────────────────────────────────── */

function git(cwd: string, args: string[], recortar = true): Promise<{ ok: boolean; salida: string }> {
  return new Promise((resolve) => {
    execFile('git', args, { cwd, timeout: 15000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      const salida = `${stdout}${error ? stderr : ''}`;
      resolve({ ok: !error, salida: recortar ? salida.trim() : salida });
    });
  });
}

// Una operación (add + commit) a la vez en cada cerebro: intercaladas, los mensajes no corresponden a su contenido
const colasGit = new Map<string, Promise<unknown>>();

function enCola<T>(nombre: string, tarea: () => Promise<T>): Promise<T> {
  const siguiente = (colasGit.get(nombre) ?? Promise.resolve()).then(tarea, tarea);
  colasGit.set(nombre, siguiente.catch(() => undefined));
  return siguiente;
}

const ocupado = (salida: string) => /index\.lock|another git process/i.test(salida);

/**
 * Historial para deshacer lo que escriba un agente. Si git no está, el cerebro funciona igual. En el motor no se
 * espera: la nota ya está en el disco y el agente puede seguir.
 */
export function commit(nombre: string, mensaje: string, rutas: string[] = ['-A']): Promise<boolean> {
  const dir = rutaCerebro(nombre);
  const hecho = enCola(nombre, async () => {
    if (!existsSync(join(dir, '.git')) && !(await git(dir, ['init', '-q'])).ok) return false;
    for (let intento = 0; intento < 5; intento++) {
      const agregado = await git(dir, ['add', ...rutas]);
      const r = agregado.ok ? await git(dir, ['commit', '-q', '-m', mensaje]) : agregado;
      if (r.ok || !ocupado(r.salida)) return r.ok;
      await new Promise((x) => setTimeout(x, 250 * (intento + 1)));
    }
    return false;
  });
  if (!vivos) return hecho;
  void hecho.catch(() => undefined);
  return Promise.resolve(true);
}

/** Espera los commits que se dejaron para después: quien va a leer el historial los necesita */
export function historialAlDia(nombre: string): Promise<void> {
  return enCola(nombre, async () => undefined);
}

/** Guarda en el historial lo que haya quedado suelto (un commit que falló, una nota corregida a mano) */
export async function guardarSueltos(nombre: string): Promise<number> {
  const dir = rutaCerebro(nombre);
  return enCola(nombre, async () => {
    if (!existsSync(join(dir, '.git'))) return 0;
    // la revisión diaria es un informe que se rehace: no va en el historial
    if ((await git(dir, ['ls-files', '.revision.json'])).salida) await git(dir, ['rm', '--cached', '-q', '.revision.json']);
    const sueltos = (await git(dir, ['status', '--porcelain', '--', 'notas', ARCHIVO_PREGUNTAS, ARCHIVO_META, '.gitignore'])).salida.split('\n').filter(Boolean);
    const preparados = (await git(dir, ['diff', '--cached', '--name-only'])).salida;
    if (!sueltos.length && !preparados) return 0;
    for (const ruta of ['notas', ARCHIVO_PREGUNTAS, ARCHIVO_META, '.gitignore']) if (existsSync(join(dir, ruta))) await git(dir, ['add', '-A', '--', ruta]);
    return (await git(dir, ['commit', '-q', '-m', `cerebro: guarda ${sueltos.length} cambios sueltos`])).ok ? sueltos.length : 0;
  });
}

export function historialGit(nombre: string, id?: string, cuantos = 15): Promise<string> {
  const dir = rutaCerebro(nombre);
  return enCola(nombre, async () => {
    if (!existsSync(join(dir, '.git'))) return '';
    const args = ['log', `-n${cuantos}`, '--date=format:%Y-%m-%d %H:%M', '--pretty=format:%h  %ad  %s'];
    if (id) args.push('--', `notas/${id}.md`);
    return (await git(dir, args)).salida;
  });
}

/** Revierte un cambio con un commit nuevo: nunca reescribe el historial */
export function revertirGit(nombre: string, referencia = 'HEAD'): Promise<{ ok: boolean; salida: string }> {
  const dir = rutaCerebro(nombre);
  return enCola(nombre, async () => {
    if (!existsSync(join(dir, '.git'))) return { ok: false, salida: 'Este cerebro no tiene historial de git.' };
    if (!/^[0-9a-f]{4,40}$|^HEAD(~\d+)?$/.test(referencia)) return { ok: false, salida: `Referencia no válida: ${referencia}` };
    const r = await git(dir, ['revert', '--no-edit', referencia]);
    if (!r.ok) await git(dir, ['revert', '--abort']);
    const v = vivos?.get(nombre);
    if (v) v.sucio = true;
    return r;
  });
}
