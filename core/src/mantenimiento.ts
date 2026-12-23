// Cuidar un cerebro: comprobarlo, medirlo, juntar lo repetido, podarlo y deshacer. Nada de aquí borra una nota.
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  ARCHIVO_PREGUNTAS,
  borrarArchivoDeNota,
  cargarNotas,
  commit,
  conBloqueo,
  guardarMeta,
  guardarNota,
  historialGit,
  leerEventos,
  leerMeta,
  leerUso,
  raizRespaldos,
  respaldar,
  revertirGit,
  rutaCerebro,
} from './almacen.ts';
import { buscarEnGrafo, comun, parecidoDeTitulo } from './busqueda.ts';
import { rutasCitadas, rutasDelRepo } from './confianza.ts';
import { abrir, regenerarMapa } from './consultas.ts';
import { enlaceExterno, indiceDeNotas, resolverEnlace } from './grafo.ts';
import { usoDeSugerencias } from './contexto.ts';
import { PRESUPUESTO_MAPA, textoMapa } from './mapa.ts';
import { ErrorNota, fechaCorta, hoy, slug, tokensDe, vencida } from './nota.ts';
import { DESCRIPCION_RECOMENDADA, NOTA_LARGA_TOKENS, pareceCodigo } from './reglas.ts';
import { terminos } from './texto.ts';
import { RELACIONES, type Grafo, type Nota } from './tipos.ts';

const lista = (ids: string[], tope = 40): string => (ids.length > tope ? `${ids.slice(0, tope).join(', ')} … y ${ids.length - tope} más` : ids.join(', '));

function diasDesde(fecha: string | undefined): number {
  if (!fecha) return Infinity;
  const t = Date.parse(fecha);
  return Number.isNaN(t) ? Infinity : Math.floor((Date.now() - t) / 86400000);
}

/* ── Verificar ──────────────────────────────────────────────────────── */

export async function verificar(nombre: string): Promise<string> {
  const meta = await leerMeta(nombre);
  const { grafo, errores } = await abrir(nombre);
  const uso = await leerUso(nombre);
  const todas = [...grafo.notas.values()];
  const vivas = todas.filter((n) => n.estado !== 'obsoleta');
  const porTipo = new Map<string, number>();
  for (const n of todas) porTipo.set(n.tipo, (porTipo.get(n.tipo) ?? 0) + 1);

  const lineas = [
    `${nombre}: ${todas.length} notas, ${grafo.aristas.filter((a) => a.clase === 'enlace').length} enlaces`,
    `Por tipo: ${[...porTipo].map(([t, c]) => `${t} ${c}`).join(', ')}`,
  ];
  if (meta.repo && !existsSync(meta.repo)) {
    lineas.push(`La carpeta del proyecto ya no existe (${meta.repo}): se corrige con \`ajustar ${nombre} --repo <ruta>\`, o sola cuando un agente abra una sesión en el proyecto.`);
  }
  for (const [id, rotos] of grafo.rotos) lineas.push(`Enlaces rotos en ${id}: ${rotos.join(', ')}`);
  for (const [id, externos] of grafo.externos) {
    for (const ext of externos) {
      const e = enlaceExterno(ext, new Set([ext.split(':')[0]]));
      if (e && !(await cargarNotas(e.cerebro)).notas.has(slug(e.id))) lineas.push(`Enlace roto en ${id}: [[${ext}]] no existe en ${e.cerebro}`);
    }
  }
  for (const e of errores) lineas.push(`Error: ${e}`);

  const vencidas = vivas.filter((n) => vencida(n)).map((n) => n.id);
  if (vencidas.length) lineas.push(`Vencidas (${vencidas.length}): ${lista(vencidas)}`);
  const choques = grafo.aristas.filter((a) => a.relacion === 'contradice').map((a) => `${a.origen} ↔ ${a.destino}`);
  if (choques.length) lineas.push(`Contradicciones sin resolver: ${choques.join('; ')}`);
  const largas = vivas.filter((n) => n.descripcion.length > DESCRIPCION_RECOMENDADA).length;
  if (largas) lineas.push(`Descripciones de más de ${DESCRIPCION_RECOMENDADA} caracteres: ${largas}`);

  const presupuesto = meta.presupuestoMapa ?? PRESUPUESTO_MAPA;
  const raizMapa = tokensDe(textoMapa(meta, grafo, errores, uso));
  const completo = tokensDe(vivas.map((n) => `- [${n.id}] ${n.descripcion}`).join('\n'));
  lineas.push(
    `Mapa: ~${raizMapa} tokens (presupuesto ${presupuesto})` +
      (completo > presupuesto ? `; el listado completo serían ~${completo}, por eso va por temas` : ''),
  );
  return lineas.join('\n');
}

/* ── Comprobar contra el repositorio ────────────────────────────────── */

/**
 * Qué notas citan archivos que ya no existen. Se compara contra la carpeta del proyecto: una ruta vale si coincide con
 * el final de alguna ruta real (las notas las escriben relativas a distintas subcarpetas). Es un informe: a quien lee
 * una nota se le dice en ese momento lo que haya cambiado (`confianza.ts`).
 */
export async function comprobar(nombre: string, repo?: string): Promise<string> {
  const meta = await leerMeta(nombre);
  const carpeta = repo ? resolve(repo) : meta.repo;
  if (!carpeta) {
    throw new ErrorNota(`Falta la carpeta del proyecto. Úsalo así: comprobar ${nombre} <ruta del repositorio>. Queda guardada para la próxima vez.`);
  }
  if (!existsSync(carpeta)) throw new ErrorNota(`No existe la carpeta ${carpeta}. Pasa la ruta correcta del repositorio.`);
  if (repo && meta.repo !== carpeta) await guardarMeta({ ...meta, repo: carpeta });

  const reales = await rutasDelRepo(carpeta);
  // todos los finales posibles de cada ruta real: así cada cita se busca de una y no contra miles
  const finales = new Set<string>();
  for (const r of reales) for (let i = -1; (i = r.indexOf('/', i + 1)) >= 0; ) finales.add(r.slice(i + 1));
  const { grafo } = await abrir(nombre);
  const lineas: string[] = [];
  let revisadas = 0;
  let citas = 0;
  for (const nota of grafo.notas.values()) {
    if (nota.estado === 'obsoleta') continue;
    const citadas = rutasCitadas(nota);
    if (citadas.length === 0) continue;
    revisadas++;
    citas += citadas.length;
    const faltan = citadas.filter((r) => !reales.has(r) && !finales.has(r));
    if (faltan.length) lineas.push(`- [${nota.id}] ya no existen: ${faltan.slice(0, 6).join(', ')}${faltan.length > 6 ? ` … y ${faltan.length - 6} más` : ''}`);
  }
  return [`${nombre} contra ${carpeta}: ${revisadas} notas citan ${citas} rutas; ${lineas.length} notas citan algo que ya no existe.`, ...lineas].join('\n');
}

/* ── Juntar lo repetido ─────────────────────────────────────────────── */

/** Notas que más se parecen a una (para verlas juntas) */
export function parecidasA(grafo: Grafo, nota: Nota): { id: string; cuanto: number }[] {
  const resultados = buscarEnGrafo(grafo, `${nota.titulo} ${nota.descripcion}`, { estricta: true, sinonimos: false }, 6);
  const propio = resultados.find((r) => r.id === nota.id)?.puntaje ?? resultados[0]?.puntaje ?? 1;
  return resultados
    .filter((r) => r.id !== nota.id)
    .map((r) => ({ id: r.id, cuanto: Math.max(r.puntaje / propio, parecidoDeTitulo(nota.titulo, r.titulo)) }))
    .filter((p) => p.cuanto >= 0.35)
    .slice(0, 3);
}

export interface Pendiente {
  id: string;
  /** la otra nota, si el asunto es entre dos */
  otra?: string;
  motivo: 'repetida' | 'choque' | 'reemplazada' | 'vencida';
}

const pendientesVistos = new WeakMap<Grafo, { dia: string; pendientes: Pendiente[] }>();

/** Lo que de verdad pide una decisión: dos notas que dicen lo mismo o lo contrario, una reemplazada que sigue viva, una vencida */
export function pendientesDe(grafo: Grafo): Pendiente[] {
  const visto = pendientesVistos.get(grafo);
  if (visto?.dia === hoy()) return visto.pendientes;
  const pendientes = buscarPendientes(grafo);
  pendientesVistos.set(grafo, { dia: hoy(), pendientes });
  return pendientes;
}

function buscarPendientes(grafo: Grafo): Pendiente[] {
  const vivas = [...grafo.notas.values()].filter((n) => n.estado !== 'obsoleta');
  const p: Pendiente[] = [];
  // si alguien la confirmó cuando la otra ya existía, ya decidió que se quedan las dos
  const decidida = (n: Nota, otra: Nota) => n.estado === 'consolidada' && (n.verificado ?? '') >= otra.creado;
  for (const a of grafo.aristas) {
    const viva = (id: string) => grafo.notas.get(id) && grafo.notas.get(id)?.estado !== 'obsoleta';
    if (a.relacion === 'contradice' && viva(a.origen) && viva(a.destino)) p.push({ id: a.origen, otra: a.destino, motivo: 'choque' });
    const nueva = grafo.notas.get(a.origen);
    const vieja = grafo.notas.get(a.destino);
    if (a.relacion === 'reemplaza' && viva(a.destino) && nueva && vieja && !decidida(vieja, nueva)) p.push({ id: a.destino, otra: a.origen, motivo: 'reemplazada' });
  }
  for (const n of vivas) if (vencida(n)) p.push({ id: n.id, motivo: 'vencida' });
  const bolsas = vivas.map((n) => ({ n, titulo: new Set(terminos(n.titulo)), descripcion: new Set(terminos(n.descripcion)) }));
  for (let i = 0; i < bolsas.length; i++) {
    for (let j = i + 1; j < bolsas.length; j++) {
      const t = comun(bolsas[i].titulo, bolsas[j].titulo);
      if (t < 0.45) continue;
      if (parecidoDeTitulo(bolsas[i].n.titulo, bolsas[j].n.titulo) < 0.45) continue; // «versión 1.2» y «versión 1.3» no son la misma
      // una serie («lo que vio el revisor de pago», «…de portada») comparte título y no idea: lo dice la descripción
      if (t >= 0.95 || comun(bolsas[i].descripcion, bolsas[j].descripcion) >= (t >= 0.75 ? 0.25 : 0.4)) {
        const [vieja, nueva] = [bolsas[i].n, bolsas[j].n].sort((a, b) => a.actualizado.localeCompare(b.actualizado));
        if (!decidida(vieja, nueva)) p.push({ id: vieja.id, otra: nueva.id, motivo: 'repetida' });
      }
    }
  }
  return p;
}

/**
 * Lo que hay que juntar o decidir en un cerebro. No cambia nada: lo aplica un agente con `editar` y `estado`, y lo que
 * se contradice lo decide el usuario.
 */
export async function consolidar(nombre: string): Promise<string> {
  const { grafo } = await abrir(nombre);
  const p = pendientesDe(grafo);
  if (!p.length) return `# Consolidar ${nombre}\nNada que juntar ni que decidir.`;
  const describe = (id: string) => `[${id}] ${grafo.notas.get(id)?.descripcion ?? ''} (${fechaCorta(grafo.notas.get(id)?.actualizado)})`;
  const lineas = [`# Consolidar ${nombre}: ${p.length} asuntos`];
  const grupo = (motivo: Pendiente['motivo'], titulo: string, que: string) => {
    const g = p.filter((x) => x.motivo === motivo);
    if (!g.length) return;
    lineas.push('', `## ${titulo} (${g.length})`, que);
    for (const x of g.slice(0, 25)) lineas.push(`- ${describe(x.id)}${x.otra ? `\n  y ${describe(x.otra)}` : ''}`);
    if (g.length > 25) lineas.push(`… y ${g.length - 25} más.`);
  };
  grupo('choque', 'Se contradicen', 'Cuál vale lo decide el usuario. La otra se retira con `estado obsoleta`.');
  grupo('repetida', 'Parecen la misma idea', 'Si lo son: lo que falte se pasa a la más nueva con `editar`, y la otra se retira con `estado obsoleta` y `fusionada_en`.');
  grupo('reemplazada', 'Otra las reemplaza y siguen vivas', 'Se retiran con `estado obsoleta`.');
  grupo('vencida', 'Vencidas', 'Si siguen siendo ciertas se les cambia `valido_hasta`; si no, se retiran.');
  return lineas.join('\n');
}

/* ── Podar ──────────────────────────────────────────────────────────── */

/** Informe de lo que sobra. No retira nada: cada grupo dice con qué comando hacerlo. */
export async function podar(nombre: string, dias = 120): Promise<string> {
  const { grafo } = await abrir(nombre);
  const uso = await leerUso(nombre);
  const vivas = [...grafo.notas.values()].filter((n) => n.estado !== 'obsoleta');
  const lineas = [`# Poda de ${nombre} (${vivas.length} notas vivas)`];
  const grupo = (titulo: string, ids: string[], consejo: string) => {
    if (ids.length) lineas.push('', `## ${titulo} (${ids.length})`, lista(ids, 60), consejo);
  };

  grupo(
    `Nadie las ha leído y llevan más de ${dias} días sin tocarse`,
    vivas.filter((n) => !uso.get(n.id)?.lecturas && diasDesde(n.actualizado) > dias).map((n) => n.id),
    `Si ya no sirven: estado ${nombre} obsoleta <id...>. Obsoleta se oculta del mapa y de la búsqueda, pero no se borra.`,
  );
  grupo('Vencidas', vivas.filter((n) => vencida(n)).map((n) => n.id), 'Confirma si siguen siendo ciertas: reescríbelas o márcalas obsoletas.');
  grupo(
    'Casi todo código o rutas',
    vivas.filter((n) => pareceCodigo(n.contenido)).map((n) => n.id),
    'Repiten lo que el repositorio ya dice: deja solo el porqué o retíralas.',
  );
  grupo(
    `Largas (más de ~${NOTA_LARGA_TOKENS} tokens)`,
    vivas.filter((n) => tokensDe(n.contenido) > NOTA_LARGA_TOKENS).map((n) => `${n.id} (~${tokensDe(n.contenido)})`),
    'Pártelas en notas de una sola idea: así se lee solo lo que hace falta.',
  );

  const pares = pendientesDe(grafo).filter((p) => p.motivo === 'repetida').map((p) => `${p.id} ≈ ${p.otra}`);
  if (pares.length) lineas.push('', `## Parecen la misma idea (${pares.length})`, pares.slice(0, 30).join('\n'), 'Si lo son, se juntan en una.');
  if (lineas.length === 1) lineas.push('', 'Nada que podar.');
  return lineas.join('\n');
}

/* ── Renombrar ──────────────────────────────────────────────────────── */

/**
 * Cambia el título (y con él el id) de una nota y reescribe todo lo que apuntaba a ella: enlaces en el texto,
 * relaciones, fusiones y el banco de preguntas. El título anterior queda como alias.
 */
export async function renombrar(nombre: string, pedido: string, tituloNuevo: string): Promise<string> {
  const titulo = tituloNuevo.trim();
  const idNuevo = slug(titulo);
  if (!idNuevo) throw new ErrorNota('El título nuevo no da un id válido: usa letras o números.');
  return conBloqueo(nombre, async () => {
    const { grafo } = await abrir(nombre);
    const indice = indiceDeNotas(grafo.notas);
    const idViejo = resolverEnlace(grafo.notas, indice, pedido);
    const nota = idViejo ? grafo.notas.get(idViejo) : undefined;
    if (!idViejo || !nota) throw new ErrorNota(`[${pedido}] no existe en ${nombre}. Revisa el id con \`buscar\`.`);
    if (idNuevo !== idViejo && grafo.notas.has(idNuevo)) {
      throw new ErrorNota(`Ya existe [${idNuevo}]. Elige otro título o fusiona las dos notas.`);
    }

    const apuntaALaVieja = (destino: string) => resolverEnlace(grafo.notas, indice, destino) === idViejo;
    let tocadas = 0;
    for (const otra of grafo.notas.values()) {
      if (otra.id === idViejo) continue;
      let cambio = false;
      const contenido = otra.contenido.replace(/\[\[([^\]\n]+)\]\]/g, (todo, crudo: string) => {
        const [destinoYSeccion, alias] = crudo.split('|');
        const [destino, seccion] = destinoYSeccion.split('#');
        if (!apuntaALaVieja(destino.trim())) return todo;
        cambio = true;
        return `[[${idNuevo}${seccion ? `#${seccion}` : ''}${alias ? `|${alias}` : ''}]]`;
      });
      const relaciones = otra.relaciones ? { ...otra.relaciones } : undefined;
      for (const r of RELACIONES) {
        const ids = relaciones?.[r];
        if (ids?.some(apuntaALaVieja) && relaciones) {
          relaciones[r] = ids.map((i) => (apuntaALaVieja(i) ? idNuevo : i));
          cambio = true;
        }
      }
      const fusionadaEn = otra.fusionadaEn === idViejo ? idNuevo : otra.fusionadaEn;
      if (fusionadaEn !== otra.fusionadaEn) cambio = true;
      if (!cambio) continue;
      await guardarNota(nombre, { ...otra, contenido, relaciones, fusionadaEn });
      tocadas++;
    }

    const alias = [...new Set([...(nota.alias ?? []), nota.titulo])].filter((a) => slug(a) !== idNuevo);
    await guardarNota(nombre, { ...nota, id: idNuevo, titulo, alias: alias.length ? alias : undefined, actualizado: hoy() });
    if (idNuevo !== idViejo) await borrarArchivoDeNota(nombre, idViejo);

    const rutaPreguntas = join(rutaCerebro(nombre), ARCHIVO_PREGUNTAS);
    if (idNuevo !== idViejo && existsSync(rutaPreguntas)) {
      const preguntas = JSON.parse(await readFile(rutaPreguntas, 'utf8')) as Pregunta[];
      for (const p of preguntas) p.esperadas = p.esperadas.map((i) => (i === idViejo ? idNuevo : i));
      await writeFile(rutaPreguntas, `${JSON.stringify(preguntas, null, 1)}\n`, 'utf8');
    }
    await commit(nombre, `cerebro: renombra ${idViejo} a ${idNuevo}`);
    await regenerarMapa(nombre);
    return `[${idViejo}] ahora es [${idNuevo}] «${titulo}». Enlaces reescritos en ${tocadas} ${tocadas === 1 ? 'nota' : 'notas'}; el título anterior quedó como alias.`;
  });
}

/* ── Medir ──────────────────────────────────────────────────────────── */

export interface Pregunta {
  pregunta: string;
  /** basta con que salga cualquiera de estas */
  esperadas: string[];
}

async function leerPreguntas(nombre: string): Promise<Pregunta[]> {
  const ruta = join(rutaCerebro(nombre), ARCHIVO_PREGUNTAS);
  if (!existsSync(ruta)) return [];
  return JSON.parse(await readFile(ruta, 'utf8')) as Pregunta[];
}

/** Agrega al banco una pregunta real con la nota que debería salir: es con lo que se mide la búsqueda */
export async function agregarPregunta(nombre: string, pregunta: string, esperadas: string[]): Promise<string> {
  if (!pregunta.trim() || esperadas.length === 0) {
    throw new ErrorNota(`Úsalo así: pregunta ${nombre} "cómo se publica" <id de la nota que debería salir> [otro id...]`);
  }
  return conBloqueo(nombre, async () => {
    const { grafo } = await abrir(nombre);
    const indice = indiceDeNotas(grafo.notas);
    const ids = esperadas.map((e) => {
      const id = resolverEnlace(grafo.notas, indice, e);
      if (!id) throw new ErrorNota(`[${e}] no existe en ${nombre}. Revisa el id con \`buscar\`.`);
      return id;
    });
    const preguntas = (await leerPreguntas(nombre)).filter((p) => p.pregunta !== pregunta.trim());
    preguntas.push({ pregunta: pregunta.trim(), esperadas: ids });
    await writeFile(join(rutaCerebro(nombre), ARCHIVO_PREGUNTAS), `${JSON.stringify(preguntas, null, 1)}\n`, 'utf8');
    await commit(nombre, 'cerebro: agrega una pregunta al banco', [ARCHIVO_PREGUNTAS]);
    return `Pregunta guardada. El banco de ${nombre} tiene ${preguntas.length}. Mide con: evaluar ${nombre}`;
  });
}

export interface Medicion {
  n: number;
  a1: number;
  a3: number;
  a5: number;
  mrr: number;
  fallos: string[];
}

export function medir(grafo: Grafo, preguntas: Pregunta[], filtros = {}): Medicion {
  const m: Medicion = { n: preguntas.length, a1: 0, a3: 0, a5: 0, mrr: 0, fallos: [] };
  for (const p of preguntas) {
    const ids = buscarEnGrafo(grafo, p.pregunta, filtros, 8).map((r) => r.id);
    const pos = ids.findIndex((id) => p.esperadas.includes(id));
    if (pos === 0) m.a1++;
    if (pos >= 0 && pos < 3) m.a3++;
    if (pos >= 0 && pos < 5) m.a5++;
    if (pos >= 0) m.mrr += 1 / (pos + 1);
    if (pos < 0 || pos >= 3) m.fallos.push(`${pos < 0 ? 'no sale' : `puesto ${pos + 1}`} · "${p.pregunta}" → salió: ${ids.slice(0, 3).join(', ') || 'nada'} · se esperaba: ${p.esperadas.join(' o ')}`);
  }
  return m;
}

/** Corre el banco de preguntas y dice en qué puesto sale la nota esperada. Sin esto, «mejorar la búsqueda» es una opinión. */
export async function evaluar(nombre: string): Promise<string> {
  const preguntas = await leerPreguntas(nombre);
  if (preguntas.length === 0) {
    return `El cerebro ${nombre} no tiene banco de preguntas. Agrega algunas con: pregunta ${nombre} "<lo que buscaría un agente>" <id que debería salir>`;
  }
  const { grafo } = await abrir(nombre);
  const faltan = [...new Set(preguntas.flatMap((p) => p.esperadas))].filter((id) => !grafo.notas.has(id) || grafo.notas.get(id)?.estado === 'obsoleta');
  const m = medir(grafo, preguntas);
  const pct = (x: number) => `${Math.round((100 * x) / m.n)} %`;
  return [
    `Búsqueda en ${nombre} sobre ${m.n} preguntas:`,
    `- sale de primera: ${pct(m.a1)}`,
    `- entre las 3 primeras: ${pct(m.a3)}`,
    `- entre las 5 primeras: ${pct(m.a5)}`,
    `- MRR: ${(m.mrr / m.n).toFixed(3)}`,
    faltan.length ? `Ojo: el banco espera notas que ya no existen o están obsoletas: ${faltan.join(', ')}` : '',
    m.fallos.length ? `\nNo salen entre las 3 primeras (${m.fallos.length}):\n${m.fallos.map((f) => `- ${f}`).join('\n')}` : '',
    m.fallos.length ? '\nSi la nota esperada es la correcta, agrégale un `alias` con las palabras de la pregunta.' : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Cómo se está usando el cerebro: lo que se lee, lo que nadie lee, lo que se busca y no se encuentra, y lo que cuesta */
export async function metricas(nombre: string, dias = 30): Promise<string> {
  const meta = await leerMeta(nombre);
  const { grafo, errores } = await abrir(nombre);
  const uso = await leerUso(nombre);
  const desde = new Date(Date.now() - dias * 86400000).toISOString();
  const eventos = (await leerEventos(nombre)).filter((e) => e.ts >= desde);
  const vivas = [...grafo.notas.values()].filter((n) => n.estado !== 'obsoleta');

  const cuenta = (accion: string) => eventos.filter((e) => e.accion === accion).length;
  const sesiones = new Map<string, { tokens: number; eventos: number }>();
  for (const e of eventos) {
    if (!e.sesion) continue;
    const s = sesiones.get(e.sesion) ?? { tokens: 0, eventos: 0 };
    sesiones.set(e.sesion, { tokens: s.tokens + (e.tokens ?? 0), eventos: s.eventos + 1 });
  }
  const proyectos = new Map<string, number>();
  for (const e of eventos) if (e.proyecto) proyectos.set(e.proyecto, (proyectos.get(e.proyecto) ?? 0) + 1);
  const vacias = new Map<string, number>();
  for (const e of eventos) {
    if (e.accion === 'buscar' && e.consulta && e.notas.length === 0 && !e.consulta.startsWith('vecinos ')) {
      vacias.set(e.consulta, (vacias.get(e.consulta) ?? 0) + 1);
    }
  }
  const leidas = vivas.filter((n) => uso.get(n.id)?.lecturas).length;
  const masLeidas = vivas
    .filter((n) => uso.get(n.id)?.lecturas)
    .sort((a, b) => (uso.get(b.id)?.lecturas ?? 0) - (uso.get(a.id)?.lecturas ?? 0))
    .slice(0, 10)
    .map((n) => `${n.id} (${uso.get(n.id)?.lecturas})`);
  const tokensSesion = [...sesiones.values()].map((s) => s.tokens);
  const media = tokensSesion.length ? Math.round(tokensSesion.reduce((a, b) => a + b, 0) / tokensSesion.length) : 0;

  const lineas = [
    `# Uso de ${nombre} en los últimos ${dias} días`,
    `Mapas: ${cuenta('mapa')} · búsquedas: ${cuenta('buscar')} · lecturas: ${cuenta('leer')} · escrituras: ${cuenta('escribir')} · cambios de estado: ${cuenta('estado')}`,
    `Sesiones que lo usaron: ${sesiones.size}${sesiones.size ? ` · ~${media} tokens devueltos por sesión` : ''}`,
    `El mapa que se carga en cada sesión cuesta ~${tokensDe(textoMapa(meta, grafo, errores, uso))} tokens.`,
    `Notas leídas alguna vez: ${leidas} de ${vivas.length} (${vivas.length ? Math.round((100 * leidas) / vivas.length) : 0} %).`,
  ];
  const sug = usoDeSugerencias(eventos);
  if (sug.sugeridas) {
    lineas.push(
      `Sugeridas por los hooks: ${sug.sugeridas} notas en ${sug.sesiones} sesiones; el agente abrió ${sug.leidas} (${Math.round((100 * sug.leidas) / sug.sugeridas)} %).`,
    );
  }
  if (proyectos.size) lineas.push(`Por proyecto: ${[...proyectos].sort((a, b) => b[1] - a[1]).map(([p, c]) => `${p} ${c}`).join(', ')}`);
  if (masLeidas.length) lineas.push(`Más leídas: ${masLeidas.join(', ')}`);
  if (vacias.size) {
    lineas.push(
      '',
      `## Búsquedas sin resultado (${vacias.size})`,
      ...[...vacias].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([q, c]) => `- "${q}"${c > 1 ? ` ×${c}` : ''}`),
      'Cada una es algo que un agente necesitó y no encontró: falta la nota, o le falta un `alias` a la que existe.',
    );
  }
  if (eventos.length === 0) lineas.push('', 'Sin actividad en este periodo: ningún agente lo ha consultado.');
  return lineas.join('\n');
}

/* ── Historial, deshacer y respaldo ─────────────────────────────────── */

export async function historial(nombre: string, id?: string): Promise<string> {
  await leerMeta(nombre);
  const salida = await historialGit(nombre, id ? slug(id) : undefined);
  if (!salida) return id ? `Sin historial para [${id}] en ${nombre}.` : `El cerebro ${nombre} no tiene historial (¿git instalado?).`;
  return `${salida}\n\nPara revertir un cambio: deshacer ${nombre} <código de la primera columna> (sin código, revierte el último).`;
}

export async function deshacer(nombre: string, referencia?: string): Promise<string> {
  await leerMeta(nombre);
  return conBloqueo(nombre, async () => {
    const r = await revertirGit(nombre, referencia ?? 'HEAD');
    if (!r.ok) {
      throw new ErrorNota(
        `No se pudo deshacer ${referencia ?? 'el último cambio'}: ${r.salida.split('\n')[0] || 'git lo rechazó'}. ` +
          `Mira los cambios con \`historial ${nombre}\`; si otro cambio posterior tocó la misma nota, deshaz primero ese.`,
      );
    }
    await regenerarMapa(nombre);
    return `Deshecho ${referencia ?? 'el último cambio'} de ${nombre}. Queda en el historial como una reversión, por si hay que volver.`;
  });
}

export async function respaldarAhora(nombre: string): Promise<string> {
  await leerMeta(nombre);
  const { destino, archivos } = await respaldar(nombre);
  return `Respaldo de ${nombre}: ${archivos} archivos en ${destino}. Carpeta de respaldos: ${raizRespaldos()} (lo ideal es que esté en otro disco).`;
}
