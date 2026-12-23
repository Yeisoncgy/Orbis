// Revisión diaria (la corre launchd o systemd): aprende alias, comprueba las rutas contra el repositorio, verifica, dice
// qué juntar y qué podar, y deja el resultado en `.revision.json` para que Orbis lo muestre. Además guarda en el
// historial lo que haya quedado suelto y copia los cerebros a cualquier memoria USB o disco externo conectado que tenga
// una carpeta `Orbis-respaldo`.
import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { guardarSueltos, leerMeta, listarCerebros, raiz, respaldoDiario, rutaCerebro } from './almacen.ts';
import { aprenderAlias } from './contexto.ts';
import { comprobar, consolidar, podar, verificar } from './mantenimiento.ts';
import { hoy } from './nota.ts';

export const ARCHIVO_REVISION = '.revision.json';
export const CARPETA_RESPALDO_EXTERNO = 'Orbis-respaldo';
const RESPALDOS_EXTERNOS = 14;

export interface Revision {
  fecha: string;
  verificar: string;
  consolidar: string;
  podar: string;
  comprobar?: string;
  alias: string[];
  respaldoExterno?: string;
}

async function seguro(tarea: () => Promise<string>): Promise<string> {
  try {
    return await tarea();
  } catch (e) {
    return `No se pudo: ${e instanceof Error ? e.message : String(e)}`;
  }
}

export async function revisar(nombre: string, respaldoExterno?: string): Promise<Revision> {
  const meta = await leerMeta(nombre);
  await respaldoDiario(nombre);
  await guardarSueltos(nombre).catch(() => 0);
  const alias = await aprenderAlias(nombre).catch(() => []);
  const r: Revision = {
    fecha: new Date().toISOString(),
    alias: alias.map((a) => `${a.id} ← "${a.alias}"`),
    comprobar: meta.repo && existsSync(meta.repo) ? await seguro(() => comprobar(nombre)) : undefined,
    verificar: await seguro(() => verificar(nombre)),
    consolidar: await seguro(() => consolidar(nombre)),
    podar: await seguro(() => podar(nombre)),
    respaldoExterno,
  };
  await writeFile(join(rutaCerebro(nombre), ARCHIVO_REVISION), `${JSON.stringify(r, null, 1)}\n`, 'utf8');
  return r;
}

/* ── Respaldo en otro disco ─────────────────────────────────────────── */

/** Discos externos montados (memorias USB, discos) que tienen la carpeta Orbis-respaldo. */
export async function destinosExternos(): Promise<string[]> {
  const usuario = userInfo().username;
  // el Mac monta los discos en /Volumes; Linux, en una de las otras dos
  const bases = process.env.CEREBRO_DISCOS ? process.env.CEREBRO_DISCOS.split(':') : ['/Volumes', join('/media', usuario), join('/run/media', usuario)];
  const destinos: string[] = [];
  for (const base of bases) {
    for (const disco of await readdir(base).catch(() => [] as string[])) {
      const carpeta = join(base, disco, CARPETA_RESPALDO_EXTERNO);
      if ((await stat(carpeta).catch(() => undefined))?.isDirectory()) destinos.push(carpeta);
    }
  }
  return destinos;
}

/** Copia cada cerebro entero (con su git, para poder restaurar el historial) a <disco>/Orbis-respaldo/<fecha>/. */
export async function respaldarEnDiscos(): Promise<string> {
  const destinos = await destinosExternos();
  if (!destinos.length) {
    return `Sin disco externo: conecta una memoria USB o un disco con una carpeta «${CARPETA_RESPALDO_EXTERNO}» y Orbis copiará ahí los cerebros cada día.`;
  }
  const cerebros = await listarCerebros();
  for (const destino of destinos) {
    const dia = join(destino, hoy());
    await mkdir(dia, { recursive: true });
    for (const c of cerebros) {
      await cp(rutaCerebro(c.nombre), join(dia, c.nombre), {
        recursive: true,
        force: true,
        filter: (origen) => !/[\\/](\.bloqueo|\.indice(-\d+)?\.json)$/.test(origen),
      });
    }
    const dias = (await readdir(destino)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
    for (const viejo of dias.slice(0, -RESPALDOS_EXTERNOS)) await rm(join(destino, viejo), { recursive: true, force: true });
  }
  await writeFile(rutaUltimoExterno(), hoy(), 'utf8');
  return `${cerebros.length} cerebros copiados a ${destinos.join(', ')}.`;
}

function rutaUltimoExterno(): string {
  return join(raiz(), '.ultimo-respaldo-externo');
}

export async function ultimoRespaldoExterno(): Promise<string | undefined> {
  return (await readFile(rutaUltimoExterno(), 'utf8').catch(() => '')).trim() || undefined;
}

/** La revisión de todos los cerebros, más el respaldo externo. Devuelve un resumen corto. */
export async function revisarTodo(): Promise<string> {
  const externo = await seguro(respaldarEnDiscos);
  const ultimo = await ultimoRespaldoExterno();
  const aviso = ultimo ? `${externo} Último respaldo externo: ${ultimo}.` : `${externo} Nunca se ha hecho un respaldo externo.`;
  const lineas = [`Revisión del ${hoy()} · ${aviso}`];
  for (const c of await listarCerebros()) {
    const r = await revisar(c.nombre, aviso);
    const primera = (t: string) => t.split('\n')[0];
    lineas.push(`- ${c.nombre}: ${primera(r.verificar)}${r.alias.length ? ` · ${r.alias.length} alias aprendidos` : ''}`);
  }
  return lineas.join('\n');
}

