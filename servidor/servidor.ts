// El motor de Orbis: un solo proceso, solo en 127.0.0.1, que tiene los cerebros en memoria. Atiende a los agentes de
// todas las sesiones (servidor/agentes.ts) y sirve la ventana. La ventana lee con GET y escribe solo con POST desde la
// propia app (mismo origen, token de este proceso y JSON), siempre a través del núcleo y con commit en el git del cerebro.
//   node servidor/servidor.ts [--abrir]
// El único proceso que lanza es el navegador predeterminado (explorer.exe o xdg-open <url>) con --abrir.
import { execFile } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, watch, type FSWatcher } from 'node:fs';
import { open, readFile, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encenderMemoriaViva, guardarSueltos, leerEventos, leerUso, listarCerebros, leerMeta, mapaAjeno, raiz, rutaCerebro, terminarPendientes } from '../core/src/almacen.ts';
import { limpiarEstados } from '../cli/hooks.ts';
import { enLlamada } from '../core/src/llamada.ts';
import { PRESUPUESTO_MAPA, textoMapa } from '../core/src/mapa.ts';
import { abrir, cambiarEstado, escribir, puntuar, regenerarMapa } from '../core/src/consultas.ts';
import { bitacora, capturar, decisiones, entradaDesdeFormulario, escribirDiario, idDeRespuesta, notaEnVersion, PROYECTO_PERSONA, restaurarVersion, resumenSemanal, versionesDeNota } from '../core/src/edicion.ts';
import { indiceDeNotas, resolverEnlace, salientesDe } from '../core/src/grafo.ts';
import { dudas } from '../core/src/confianza.ts';
import { parecidasA, pendientesDe } from '../core/src/mantenimiento.ts';
import { ErrorNota, slug, tokensDe, vencida } from '../core/src/nota.ts';
import { ESTADOS, type Estado, type Nota } from '../core/src/tipos.ts';
import { anotarError, atenderAgentes } from './agentes.ts';
import type { CerebroApi, EventoApi, GrafoApi, NodoApi, NotaApi, ResultadoApi, RevisionApi, SaludApi, VecinoApi } from './api-tipos.ts';

const PUERTO = Number(process.env.CEREBRO_PUERTO ?? 4810);
const HOST = '127.0.0.1';
const URL_APP = `http://${HOST}:${PUERTO}`;
const AQUI = dirname(fileURLToPath(import.meta.url));
// Instalado, la ventana va junto al motor (~/.claude/cerebro/app); en el repositorio, donde la deja `npm run build:app`
const ESTATICOS = [join(AQUI, 'app'), resolve(AQUI, '..', 'dist', 'app')].find((d) => existsSync(join(d, 'index.html'))) ?? resolve(AQUI, '..', 'dist', 'app');
const ARCHIVO_ACTIVIDAD = '.actividad.jsonl';
const FIRMA = 'cerebro-app';
// Con el lanzador sin ventana (scripts/abrir-oculto.js) nadie puede cerrar la consola: el servidor se apaga
// solo tras este tiempo sin ninguna pestana conectada a /api/eventos. Sin la variable no se apaga nunca.
const APAGAR_SIN_PESTANAS_MS = Number(process.env.CEREBRO_APAGAR_SIN_PESTANAS_MS) || 0;
// Lo que se escribe desde la app lo escribe la persona, sin sesión de agente y con su propio proyecto. Lo de los agentes
// trae los datos de su sesión en cada pedido.
const PERSONA = { origen: 'persona', proyecto: PROYECTO_PERSONA } as const;
encenderMemoriaViva();
// Token de este proceso: va dentro del index.html que sirve el servidor y toda escritura lo exige. Otra página no
// puede leerlo (otro origen) y una petición con cabeceras propias desde otro origen exige un permiso CORS que aquí
// nunca se da.
// (CEREBRO_TOKEN solo lo fijan las pruebas, para no tener que compilar la app)
const TOKEN = process.env.CEREBRO_TOKEN || randomBytes(24).toString('hex');
const ORIGENES = new Set([`http://${HOST}:${PUERTO}`, `http://localhost:${PUERTO}`]);
const CUERPO_MAXIMO = 512 * 1024;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
};

function json(res: ServerResponse, codigo: number, cuerpo: unknown): void {
  res.writeHead(codigo, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(cuerpo));
}

function nodoDe(nota: Nota, lecturas = 0, ultimaLectura?: string): NodoApi {
  return {
    id: nota.id,
    titulo: nota.titulo,
    tipo: nota.tipo,
    descripcion: nota.descripcion,
    estado: nota.estado,
    tags: nota.tags,
    creado: nota.creado,
    actualizado: nota.actualizado,
    fusionadaEn: nota.fusionadaEn,
    lecturas,
    ultimaLectura,
    tema: slug(nota.tags[0] ?? '') || undefined,
    vencida: vencida(nota) || undefined,
  };
}

async function cerebros(): Promise<CerebroApi[]> {
  const metas = await listarCerebros();
  return Promise.all(
    metas.map(async (m) => {
      const { grafo } = await abrir(m.nombre);
      const vivas = [...grafo.notas.values()].filter((n) => n.estado !== 'obsoleta');
      return { ...m, notas: vivas.length, porDecidir: pendientesDe(grafo).length };
    }),
  );
}

async function grafoDe(nombre: string): Promise<GrafoApi> {
  const meta = await leerMeta(nombre);
  const { grafo, errores } = await abrir(nombre);
  const uso = await leerUso(nombre);
  return {
    meta,
    nodos: [...grafo.notas.values()].map((n) => nodoDe(n, uso.get(n.id)?.lecturas, uso.get(n.id)?.ultimaLectura)),
    aristas: grafo.aristas,
    rotos: [...grafo.rotos.values()].reduce((s, r) => s + r.length, 0),
    errores,
  };
}

async function notaDe(nombre: string, id: string): Promise<NotaApi> {
  const { grafo } = await abrir(nombre);
  const nota = grafo.notas.get(id);
  if (!nota) throw new ErrorNota(`No existe la nota [${id}]`);
  const uso = (await leerUso(nombre)).get(id);
  const indice = indiceDeNotas(grafo.notas);
  const vecino = (v: string): VecinoApi[] => {
    const n = grafo.notas.get(v);
    return n ? [{ id: n.id, titulo: n.titulo, tipo: n.tipo }] : [];
  };
  const enlaces: Record<string, string> = {};
  for (const e of nota.enlaces) {
    const destino = resolverEnlace(grafo.notas, indice, e);
    if (destino) enlaces[e] = destino;
  }
  return {
    ...nodoDe(nota, uso?.lecturas, uso?.ultimaLectura),
    contenido: nota.contenido,
    salientes: [...new Set(salientesDe(grafo, id))].flatMap(vecino),
    entrantes: [...new Set(grafo.entrantes.get(id) ?? [])].flatMap(vecino),
    enlaces,
    alias: nota.alias,
    fuente: nota.fuente,
    verificado: nota.verificado,
    validoHasta: nota.validoHasta,
    origen: nota.origen,
    relaciones: nota.relaciones,
    proyecto: nota.proyecto,
    version: nota.version,
    dudas: await dudas(nombre, grafo, nota),
  };
}

// Lo que pide una decisión: primero lo que se contradice. Si es entre dos notas, van juntas.
const ORDEN_MOTIVOS = ['choque', 'repetida', 'reemplazada', 'vencida'];
async function revisarDe(nombre: string): Promise<RevisionApi[]> {
  const { grafo } = await abrir(nombre);
  return pendientesDe(grafo)
    .sort((a, b) => ORDEN_MOTIVOS.indexOf(a.motivo) - ORDEN_MOTIVOS.indexOf(b.motivo))
    .slice(0, 100)
    .flatMap((p) => {
      const n = grafo.notas.get(p.id);
      if (!n) return [];
      const otra = p.otra ? grafo.notas.get(p.otra) : undefined;
      const cuanto = otra ? (parecidasA(grafo, n).find((x) => x.id === otra.id)?.cuanto ?? 0.5) : 0;
      return [{ id: n.id, titulo: n.titulo, tipo: n.tipo, motivo: p.motivo, descripcion: n.descripcion, origen: n.origen, actualizado: n.actualizado, parecidas: otra ? [{ id: otra.id, titulo: otra.titulo, tipo: otra.tipo, cuanto }] : [] }];
    });
}

async function saludDe(nombre: string): Promise<SaludApi> {
  const meta = await leerMeta(nombre);
  const { grafo, errores } = await abrir(nombre);
  const uso = await leerUso(nombre);
  const todas = [...grafo.notas.values()];
  const vivas = todas.filter((n) => n.estado !== 'obsoleta');
  const vacias = (await leerEventos(nombre))
    .filter((e) => e.accion === 'buscar' && e.consulta && e.notas.length === 0 && !e.consulta.startsWith('vecinos '))
    .map((e) => ({ consulta: e.consulta as string, ts: e.ts }))
    .reverse();
  const vistas = new Set<string>();
  return {
    mapaTokens: tokensDe(textoMapa(meta, grafo, errores, uso)),
    presupuesto: meta.presupuestoMapa ?? PRESUPUESTO_MAPA,
    vivas: vivas.length,
    porDecidir: pendientesDe(grafo).length,
    leidas: vivas.filter((n) => uso.get(n.id)?.lecturas).length,
    retiradas: todas.length - vivas.length,
    sinResultado: vacias.filter((v) => !vistas.has(v.consulta) && vistas.add(v.consulta)).slice(0, 6),
  };
}

async function buscarEn(nombre: string, q: string): Promise<ResultadoApi[]> {
  const { grafo } = await abrir(nombre);
  // La app no registra actividad: el refuerzo mide lo que leen los agentes, no lo que mira la persona
  return puntuar(grafo, q, undefined, 12).map(({ puntaje: _, ...r }) => r);
}

async function actividadDe(nombre: string, limite: number): Promise<EventoApi[]> {
  const ruta = join(rutaCerebro(nombre), ARCHIVO_ACTIVIDAD);
  if (!existsSync(ruta)) return [];
  const lineas = (await readFile(ruta, 'utf8')).split('\n').filter(Boolean).slice(-limite);
  const eventos: EventoApi[] = [];
  for (const l of lineas) {
    try {
      eventos.push({ cerebro: nombre, ...(JSON.parse(l) as Omit<EventoApi, 'cerebro'>) });
    } catch {
      // línea truncada
    }
  }
  return eventos.reverse();
}

/* ── Actividad en vivo (Server-Sent Events) ─────────────────────────── */

const clientes = new Set<ServerResponse>();
const vigilados = new Map<string, { watcher: FSWatcher; desde: number; leyendo: boolean; pendiente: boolean }>();

function emitir(evento: EventoApi): void {
  const datos = `data: ${JSON.stringify(evento)}\n\n`;
  for (const c of clientes) c.write(datos);
}

async function leerNuevo(nombre: string): Promise<void> {
  const v = vigilados.get(nombre);
  if (!v) return;
  if (v.leyendo) {
    v.pendiente = true;
    return;
  }
  v.leyendo = true;
  try {
    const ruta = join(rutaCerebro(nombre), ARCHIVO_ACTIVIDAD);
    const { size } = await stat(ruta);
    // el archivo se acortó: es la rotación de la actividad, no eventos nuevos
    if (size < v.desde) v.desde = size;
    if (size > v.desde) {
      const fh = await open(ruta, 'r');
      const buffer = Buffer.alloc(size - v.desde);
      await fh.read(buffer, 0, buffer.length, v.desde);
      await fh.close();
      const texto = buffer.toString('utf8');
      // solo líneas completas: la última puede estar a medio escribir
      const corte = texto.lastIndexOf('\n') + 1;
      v.desde += Buffer.byteLength(texto.slice(0, corte));
      for (const l of texto.slice(0, corte).split('\n').filter(Boolean)) {
        try {
          emitir({ cerebro: nombre, ...(JSON.parse(l) as Omit<EventoApi, 'cerebro'>) });
        } catch {
          // ignorada
        }
      }
    }
  } catch {
    // el archivo aún no existe
  } finally {
    v.leyendo = false;
    if (v.pendiente) {
      v.pendiente = false;
      void leerNuevo(nombre);
    }
  }
}

async function vigilarCerebros(): Promise<void> {
  for (const { nombre } of await listarCerebros()) {
    if (vigilados.has(nombre)) continue;
    const dir = rutaCerebro(nombre);
    const ruta = join(dir, ARCHIVO_ACTIVIDAD);
    const desde = existsSync(ruta) ? (await stat(ruta)).size : 0;
    const watcher = watch(dir, (_, archivo) => {
      if (archivo === ARCHIVO_ACTIVIDAD) void leerNuevo(nombre);
      else if (archivo === 'MAPA.md') void mapaAjeno(nombre).then((ajeno) => (ajeno ? regenerarMapa(nombre) : undefined));
    });
    vigilados.set(nombre, { watcher, desde, leyendo: false, pendiente: false });
  }
}

/* ── HTTP ───────────────────────────────────────────────────────────── */

// Evita que una página web cualquiera lea los cerebros vía DNS rebinding
function hostPermitido(req: IncomingMessage): boolean {
  const host = (req.headers.host ?? '').replace(/:\d+$/, '');
  return host === HOST || host === 'localhost';
}

async function estatico(res: ServerResponse, ruta: string): Promise<void> {
  let archivo = normalize(join(ESTATICOS, decodeURIComponent(ruta)));
  if (!archivo.startsWith(ESTATICOS + sep) && archivo !== ESTATICOS) return json(res, 403, { error: 'Prohibido' });
  if (!existsSync(archivo) || (await stat(archivo)).isDirectory()) archivo = join(ESTATICOS, 'index.html');
  if (!existsSync(archivo)) {
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('La app no está compilada. Corre: npm run app');
    return;
  }
  const inmutable = archivo.includes(`${sep}assets${sep}`);
  res.writeHead(200, {
    'Content-Type': MIME[extname(archivo)] ?? 'application/octet-stream',
    'Cache-Control': inmutable ? 'public, max-age=31536000, immutable' : 'no-store',
  });
  if (archivo.endsWith('index.html')) {
    res.end((await readFile(archivo, 'utf8')).replace('</head>', `<meta name="orbis-token" content="${TOKEN}"></head>`));
    return;
  }
  res.end(await readFile(archivo));
}

async function api(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  const partes = url.pathname.split('/').filter(Boolean).slice(1).map(decodeURIComponent);
  if (partes[0] === 'salud') return json(res, 200, { app: FIRMA });
  if (partes[0] === 'eventos') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write(': conectado\n\n');
    clientes.add(res);
    const latido = setInterval(() => res.write(': latido\n\n'), 25000);
    req.on('close', () => {
      clearInterval(latido);
      clientes.delete(res);
    });
    void vigilarCerebros();
    return;
  }
  if (partes[0] !== 'cerebros') return json(res, 404, { error: 'No existe' });
  const [, nombre, recurso, id] = partes;
  if (!nombre) return json(res, 200, await cerebros());
  if (recurso === 'grafo') return json(res, 200, await grafoDe(nombre));
  if (recurso === 'revisar') return json(res, 200, await revisarDe(nombre));
  if (recurso === 'salud') return json(res, 200, await saludDe(nombre));
  if (recurso === 'buscar') return json(res, 200, await buscarEn(nombre, url.searchParams.get('q') ?? ''));
  if (recurso === 'actividad') return json(res, 200, await actividadDe(nombre, Math.min(Number(url.searchParams.get('limite') ?? 30), 800)));
  if (recurso === 'notas' && id && partes[4] === 'historial') return json(res, 200, await versionesDeNota(nombre, id));
  if (recurso === 'notas' && id && partes[4] === 'version' && partes[5]) {
    const n = await notaEnVersion(nombre, id, partes[5]);
    return json(res, 200, { titulo: n.titulo, tipo: n.tipo, descripcion: n.descripcion, estado: n.estado, contenido: n.contenido, tags: n.tags, actualizado: n.actualizado });
  }
  if (recurso === 'notas' && id && !partes[4]) return json(res, 200, await notaDe(nombre, id));
  if (recurso === 'bitacora') return json(res, 200, await bitacora(nombre, url.searchParams.get('fecha') ?? undefined));
  if (recurso === 'decisiones') return json(res, 200, await decisiones(nombre));
  if (recurso === 'resumen') return json(res, 200, await resumenSemanal(nombre, Math.min(Math.max(Number(url.searchParams.get('dias') ?? 7) || 7, 1), 90)));
  return json(res, 404, { error: 'No existe' });
}

/* ── Escrituras desde la app ────────────────────────────────────────── */

function tokenValido(req: IncomingMessage): boolean {
  const dado = Buffer.from(String(req.headers['x-orbis-token'] ?? ''));
  const esperado = Buffer.from(TOKEN);
  return dado.length === esperado.length && timingSafeEqual(dado, esperado);
}

/** Solo la propia app: mismo origen, sin navegación cruzada, JSON y el token de este proceso. */
function escrituraPermitida(req: IncomingMessage): string | undefined {
  if (!ORIGENES.has(String(req.headers.origin ?? ''))) return 'Origen no permitido';
  const sitio = req.headers['sec-fetch-site'];
  if (sitio && sitio !== 'same-origin') return 'Origen no permitido';
  if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) return 'Se espera JSON';
  if (!tokenValido(req)) return 'Token no válido: recarga Orbis';
  return undefined;
}

async function cuerpoDe(req: IncomingMessage): Promise<Record<string, unknown>> {
  let total = 0;
  const partes: Buffer[] = [];
  for await (const parte of req) {
    total += (parte as Buffer).length;
    if (total > CUERPO_MAXIMO) throw new ErrorNota('El cambio es demasiado grande.');
    partes.push(parte as Buffer);
  }
  const datos = JSON.parse(Buffer.concat(partes).toString('utf8') || '{}') as unknown;
  if (!datos || typeof datos !== 'object' || Array.isArray(datos)) throw new ErrorNota('Cuerpo no válido.');
  return datos as Record<string, unknown>;
}

async function cerebroExistente(nombre: string | undefined): Promise<string> {
  if (!nombre || !(await listarCerebros()).some((c) => c.nombre === nombre)) throw new ErrorNota(`No existe el cerebro «${nombre ?? ''}».`);
  return nombre;
}

/** Los avisos de `escribir` vienen en líneas después de la primera («Creada [id]…»). */
const respuesta = (mensaje: string, id?: string) => ({ ok: true, id: id ?? idDeRespuesta(mensaje), mensaje: mensaje.split('\n')[0], avisos: mensaje.split('\n').slice(1).filter(Boolean) });

async function escribirDesdeApp(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  const negado = escrituraPermitida(req);
  if (negado) return json(res, 403, { error: negado });
  const [, nombreCrudo, recurso, id, accion] = url.pathname.split('/').filter(Boolean).slice(1).map(decodeURIComponent);
  if (url.pathname.split('/')[2] !== 'cerebros') return json(res, 404, { error: 'No existe' });
  const nombre = await cerebroExistente(nombreCrudo);
  const datos = await cuerpoDe(req);
  if (recurso === 'notas' && !id) return json(res, 200, respuesta(await escribir(nombre, entradaDesdeFormulario(datos))));
  if (recurso === 'notas' && id && accion === 'restaurar') return json(res, 200, respuesta(await restaurarVersion(nombre, id, String(datos.hash ?? '')), id));
  if (recurso === 'estado') {
    const estado = String(datos.estado) as Estado;
    if (!ESTADOS.includes(estado)) throw new ErrorNota(`Estado no válido: «${estado}».`);
    const ids = Array.isArray(datos.ids) ? datos.ids.map(String).slice(0, 200) : [];
    if (!ids.length) throw new ErrorNota('Faltan las notas.');
    const fusionadaEn = typeof datos.fusionadaEn === 'string' && datos.fusionadaEn ? datos.fusionadaEn : undefined;
    return json(res, 200, { ok: true, mensaje: await cambiarEstado(nombre, ids, estado, fusionadaEn), avisos: [] });
  }
  if (recurso === 'capturar') {
    const r = await capturar(nombre, String(datos.texto ?? ''));
    return json(res, 200, respuesta(r.mensaje, r.id));
  }
  if (recurso === 'diario') return json(res, 200, respuesta(await escribirDiario(nombre, String(datos.fecha ?? ''), String(datos.texto ?? ''))));
  return json(res, 404, { error: 'No existe' });
}

const servidor = createServer(async (req, res) => {
  try {
    if (!hostPermitido(req)) return json(res, 403, { error: 'Host no permitido' });
    const url = new URL(req.url ?? '/', URL_APP);
    if (url.pathname.startsWith('/agentes/')) return await atenderAgentes(req, res, url);
    if (req.method === 'POST' && url.pathname.startsWith('/api/')) return await enLlamada(PERSONA, () => escribirDesdeApp(req, res, url));
    if (req.method !== 'GET') return json(res, 405, { error: 'Método no permitido' });
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    return await estatico(res, url.pathname);
  } catch (e) {
    // los errores de las reglas (secretos, duplicados, validación) vuelven tal cual para que la persona los corrija
    const codigo = e instanceof ErrorNota ? (req.method === 'POST' ? 422 : 404) : e instanceof SyntaxError ? 400 : 500;
    if (codigo === 500) anotarError(`${req.method} ${req.url?.split('?')[0]}`, e);
    if (!res.headersSent) json(res, codigo, { error: e instanceof Error ? e.message : String(e) });
    else res.end();
  }
});

function abrirNavegador(): void {
  if (!process.argv.includes('--abrir')) return;
  // En Linux el lanzador del dock abre su propia ventana; aquí basta con el navegador predeterminado
  const [programa, args] =
    process.platform === 'win32' ? ['explorer.exe', [URL_APP]] : process.platform === 'darwin' ? ['open', [URL_APP]] : ['xdg-open', [URL_APP]];
  execFile(programa, args, { windowsHide: true }, () => undefined);
}

servidor.on('error', async (e: NodeJS.ErrnoException) => {
  if (e.code !== 'EADDRINUSE') throw e;
  // Si el puerto lo tiene otra instancia de Cerebro, basta con abrir el navegador
  try {
    const r = await fetch(`${URL_APP}/api/salud`);
    if (((await r.json()) as { app?: string }).app === FIRMA) {
      console.log(`Orbis ya está abierto en ${URL_APP}`);
      abrirNavegador();
      return;
    }
  } catch {
    // no responde
  }
  console.error(`El puerto ${PUERTO} está ocupado por otra aplicación. Usa otro: set CEREBRO_PUERTO=4811`);
  process.exitCode = 1;
});

function apagarSinPestanas(): void {
  if (APAGAR_SIN_PESTANAS_MS <= 0) return;
  let ultimaPestana = Date.now();
  setInterval(() => {
    if (clientes.size > 0) ultimaPestana = Date.now();
    else if (Date.now() - ultimaPestana >= APAGAR_SIN_PESTANAS_MS) {
      for (const v of vigilados.values()) v.watcher.close();
      void apagar();
    }
  }, Math.min(15000, APAGAR_SIN_PESTANAS_MS / 4)).unref();
}

/** Deja todo guardado antes de salir: índices, mapas y lo que falte por entrar al historial */
let saliendo = false;
async function apagar(): Promise<void> {
  if (saliendo) return;
  saliendo = true;
  servidor.close();
  setTimeout(() => process.exit(0), 15000).unref();
  await terminarPendientes().catch((e) => anotarError('al apagar', e));
  process.exit(0);
}
process.on('SIGTERM', () => void apagar());
process.on('SIGINT', () => void apagar());
// un error suelto en una tarea aparte no puede tumbar la memoria de todas las sesiones
process.on('unhandledRejection', (e) => anotarError('tarea aparte', e));
process.on('uncaughtException', (e) => {
  anotarError('motor', e);
  if ((e as NodeJS.ErrnoException).code === 'EADDRINUSE') process.exit(1);
});

/** Lo primero que pida cualquier sesión ya encuentra las notas en memoria */
async function calentar(): Promise<void> {
  for (const c of await listarCerebros()) {
    await abrir(c.nombre).then(({ grafo }) => puntuar(grafo, 'calentar'));
    await leerUso(c.nombre);
    // leer los índices deja mucha basura: con `--expose-gc` se recoge ya, y el proceso no se queda grande
    (globalThis as { gc?: () => void }).gc?.();
  }
}

async function cuidar(): Promise<void> {
  limpiarEstados();
  await vigilarCerebros();
  for (const c of await listarCerebros()) {
    await guardarSueltos(c.nombre);
    // lo que importa ahora cambia con los días y con lo que se lee, aunque nadie escriba
    await regenerarMapa(c.nombre);
  }
}

// una sesión deja varios avisos por segundo: mantener la conexión abierta ahorra abrir una por cada uno
servidor.keepAliveTimeout = 60000;
servidor.listen(PUERTO, HOST, async () => {
  console.log(`Orbis encendido en ${URL_APP}  (cerebros en ${raiz()})`);
  abrirNavegador();
  apagarSinPestanas();
  await calentar().catch((e) => anotarError('al encender', e));
  await vigilarCerebros();
  setTimeout(() => void cuidar().catch((e) => anotarError('cuidado', e)), 60000).unref();
  setInterval(() => void cuidar().catch((e) => anotarError('cuidado', e)), 3600 * 1000).unref();
});
