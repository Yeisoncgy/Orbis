// Cuánto fiarse de una nota. Una nota vale mientras no haya un motivo concreto para dudar, y el motivo se busca al
// leerla: si un archivo que cita cambió después, si ya no está, si venció, si otra la reemplaza o la contradice.
// Antes toda nota escrita por un agente decía «sin revisar, contrástala»: con miles de notas nadie las revisaba, y el
// aviso ponía a cada agente a comprobar lo que ya estaba bien.
import { existsSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, relative } from 'node:path';
import { leerMeta, memoriaViva, rutaCerebro } from './almacen.ts';
import { fechaCorta, hoy, vencida } from './nota.ts';
import type { Grafo, Nota } from './tipos.ts';

const SALTAR = new Set(['node_modules', '.git', 'dist', 'build', '.next', '.vercel', '.turbo', 'coverage', '__pycache__', '.venv']);
const TOPE_ARCHIVOS = 60000;
const LISTA_VALE_MS = 30 * 60 * 1000;
const CITAS_QUE_SE_MIRAN = 12;
/** Solo el código: un documento, un registro o una página generada cambian a cada rato sin que la nota deje de valer */
const DE_CODIGO = /\.(?:tsx?|jsx?|mjs|cjs|py|sql|s?css|vue|svelte|rs|go|swift|kt|java|rb|php|sh)$/i;
/** Una nota de estado es una foto: pasado este tiempo se dice de cuándo es */
const DIAS_DE_UN_ESTADO = 14;

/** Rutas de archivo que una nota cita: su `fuente` y lo que escribe entre comillas invertidas con forma de ruta */
export function rutasCitadas(nota: Nota): string[] {
  const citadas = new Set<string>();
  // parecen rutas pero no lo son: tipos MIME, direcciones web sin https, paquetes de npm, eventos con puntos
  const esRuta = (t: string) => {
    if (!/^[\w.-]+(\/[\w@.()[\] -]+)+$/.test(t) || /[*<>{}$]|\.\.\.|node_modules/.test(t)) return false;
    const primero = t.split('/')[0];
    if (/^(image|application|text|audio|video|font|multipart)$/.test(primero)) return false;
    if (primero === '.' || primero === '..' || (primero.includes('.') && !primero.startsWith('.'))) return false;
    if (primero === '.git' || t.endsWith('/.git')) return false;
    // sin extensión solo cuenta si tiene pinta de carpeta: tres tramos o más y ninguno de una o dos letras (`v/vt/vn`)
    return /\.[a-z0-9]{1,5}$/i.test(t) || (t.split('/').length >= 3 && t.split('/').every((tramo) => tramo.length > 2));
  };
  for (const f of nota.fuente ?? []) if (esRuta(f.trim())) citadas.add(f.trim().replace(/\/$/, ''));
  for (const m of nota.contenido.matchAll(/`([^`\n]+)`/g)) {
    const t = m[1].trim().replace(/[:#].*$/, '').replace(/\/$/, '');
    if (esRuta(t)) citadas.add(t);
  }
  return [...citadas];
}

export async function rutasDelRepo(raizRepo: string): Promise<Set<string>> {
  const rutas = new Set<string>();
  const pila = [''];
  while (pila.length && rutas.size < TOPE_ARCHIVOS) {
    const rel = pila.pop() as string;
    let entradas;
    try {
      entradas = await readdir(join(raizRepo, rel), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entradas) {
      if (SALTAR.has(e.name)) continue;
      const hija = rel ? `${rel}/${e.name}` : e.name;
      rutas.add(hija);
      if (e.isDirectory()) pila.push(hija);
    }
  }
  return rutas;
}

const listas = new Map<string, { hecha: number; rutas?: Set<string>; haciendo?: Promise<void> }>();

/** La lista de archivos del proyecto, si ya está hecha. Se arma aparte: recorrer un proyecto grande tarda segundos. */
function listaDe(repo: string): Set<string> | undefined {
  if (!memoriaViva()) return undefined;
  const l = listas.get(repo) ?? { hecha: 0 };
  listas.set(repo, l);
  if (Date.now() - l.hecha > LISTA_VALE_MS) {
    l.haciendo ??= rutasDelRepo(repo)
      .then((rutas) => {
        l.rutas = rutas;
        l.hecha = Date.now();
      })
      .catch(() => undefined)
      .finally(() => {
        l.haciendo = undefined;
      });
  }
  return l.rutas;
}

/** Hasta cuándo sabe la nota: la hora en que se guardó, o el final del día en que se confirmó */
async function sabeHasta(nombre: string, nota: Nota): Promise<number> {
  const dia = [nota.verificado, nota.actualizado].filter(Boolean).sort().at(-1) ?? nota.creado;
  if (!dia) return Infinity;
  const finDelDia = new Date(`${dia}T23:59:59`).getTime();
  const guardada = await stat(join(rutaCerebro(nombre), 'notas', `${nota.id}.md`)).then((s) => s.mtimeMs, () => 0);
  const inicio = new Date(`${dia}T00:00:00`).getTime();
  return guardada >= inicio && guardada <= finDelDia ? guardada : finDelDia;
}

async function dudasPorArchivos(nombre: string, nota: Nota): Promise<string[]> {
  const citadas = rutasCitadas(nota).filter((r) => /\.[a-z0-9]{1,5}$/i.test(r)).slice(0, CITAS_QUE_SE_MIRAN);
  if (!citadas.length) return [];
  const repo = (await leerMeta(nombre)).repo;
  if (!repo || !existsSync(repo)) return [];
  const hasta = await sabeHasta(nombre, nota);
  const lista = listaDe(repo);
  const cambiaron: string[] = [];
  const faltan: string[] = [];
  await Promise.all(
    citadas.map(async (r) => {
      const directa = isAbsolute(r) ? r : join(repo, r);
      let s = await stat(directa).catch(() => undefined);
      if (!s && lista) {
        // las notas citan rutas relativas a distintas subcarpetas
        const real = [...lista].find((x) => x.endsWith(`/${r}`));
        if (real) s = await stat(join(repo, real)).catch(() => undefined);
        else {
          const nombreArchivo = basename(r);
          const otra = [...lista].filter((x) => basename(x) === nombreArchivo);
          faltan.push(otra.length === 1 ? `\`${r}\` ahora está en \`${otra[0]}\`` : `\`${r}\` ya no está`);
        }
      }
      if (s && DE_CODIGO.test(r) && s.mtimeMs > hasta + 60000) cambiaron.push(`\`${r}\` (${fechaCorta(new Date(s.mtimeMs - new Date().getTimezoneOffset() * 60000).toISOString())})`);
    }),
  );
  const avisos: string[] = [];
  if (cambiaron.length) avisos.push(`Cambió después de esta nota: ${cambiaron.sort().slice(0, 4).join(', ')}${cambiaron.length > 4 ? ` y ${cambiaron.length - 4} más` : ''}. Para lo que diga de ahí, vale el archivo.`);
  if (faltan.length) avisos.push(`De lo que cita: ${faltan.sort().slice(0, 3).join('; ')}${faltan.length > 3 ? ` y ${faltan.length - 3} más` : ''}.`);
  return avisos;
}

/** Motivos concretos para dudar de una nota. Sin motivos no dice nada. */
export async function dudas(nombre: string, grafo: Grafo, nota: Nota): Promise<string[]> {
  if (nota.fusionadaEn) return [`Se unió con [${nota.fusionadaEn}]: lo vigente está allá.`];
  const reemplazos = grafo.aristas.filter((a) => a.relacion === 'reemplaza' && a.destino === nota.id).map((a) => a.origen);
  if (reemplazos.length) return [`La reemplaza ${reemplazos.map((r) => `[${r}]`).join(', ')}: lo vigente está allá.`];
  if (nota.estado === 'obsoleta') return ['Retirada: se conserva como historia.'];
  const avisos: string[] = [];
  const choques = grafo.aristas
    .filter((a) => a.relacion === 'contradice' && (a.origen === nota.id || a.destino === nota.id))
    .map((a) => (a.origen === nota.id ? a.destino : a.origen));
  if (choques.length) avisos.push(`Dice lo contrario que ${choques.map((c) => `[${c}]`).join(', ')}, y está sin resolver: cuál vale lo decide el usuario.`);
  if (vencida(nota)) avisos.push(`Valía hasta el ${fechaCorta(nota.validoHasta)}.`);
  const dia = [nota.verificado, nota.actualizado].filter(Boolean).sort().at(-1);
  if (nota.tipo === 'estado' && dia && (Date.parse(hoy()) - Date.parse(dia)) / 86400000 > DIAS_DE_UN_ESTADO) avisos.push(`Cuenta cómo iba el trabajo el ${fechaCorta(dia)}.`);
  avisos.push(...(await dudasPorArchivos(nombre, nota)));
  return avisos;
}

/** Ruta corta para mostrar: relativa al proyecto, o con ~ */
export function rutaVisible(ruta: string, base: string): string {
  const r = relative(base, ruta);
  if (r && !r.startsWith('..')) return r;
  return ruta.startsWith(`${homedir()}/`) ? `~${ruta.slice(homedir().length)}` : ruta;
}
