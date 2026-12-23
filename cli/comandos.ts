// Las órdenes de Cerebro. Las corre el motor encendido o, si no está, el propio programa (cli/cerebro.ts).
// Solo leen y escriben dentro de la raíz de cerebros y de la carpeta de respaldos; el único proceso que lanzan es git.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { conBloqueo, crearCerebro, guardarMeta, leerMeta, listarCerebros, raiz, raizRespaldos } from '../core/src/almacen.ts';
import {
  buscar,
  cambiarEstado,
  cerrar,
  editar,
  entradaDesdeTexto,
  escribir,
  etiquetar,
  importarLote,
  leer,
  mapa,
  regenerarMapa,
  vecinos,
  type CambiosDeNota,
  type EntradaNota,
} from '../core/src/consultas.ts';
import { aprenderAlias } from '../core/src/contexto.ts';
import { importarMemoria, importarObsidian, sembrar } from '../core/src/importadores.ts';
import { revisar, revisarTodo } from '../core/src/revision.ts';
import {
  agregarPregunta,
  comprobar,
  consolidar,
  deshacer,
  evaluar,
  historial,
  metricas,
  podar,
  renombrar,
  respaldarAhora,
  verificar,
} from '../core/src/mantenimiento.ts';
import { carpetaActual } from '../core/src/llamada.ts';
import { ErrorNota } from '../core/src/nota.ts';
import { ESTADOS, TIPOS, type Estado, type Tipo } from '../core/src/tipos.ts';

const AYUDA = `Uso: cerebro <comando> <cerebro> ...

Consultar
  listar                                   cerebros disponibles y dónde viven
  mapa <cerebro> [tema]                    índice (léelo primero); con tema abre ese grupo, ej. decision/precios
  buscar <cerebro> <palabras>              notas por relevancia. "frase exacta" entre comillas
         [--tipo t] [--tag e] [--desde AAAA-MM-DD] [--limite n] [--todos] [--abrir 1]   --abrir trae completas las primeras
  leer <cerebro> <id...>                   notas completas con sus enlaces (hasta 10)
         [--breve] [--seccion "título"]    solo la ficha, o solo una sección
         [--desde n]                       seguir una nota muy larga desde esa letra
  vecinos <cerebro> <id> [--saltos n]      qué notas rodean a una (1 a 3 saltos)

Guardar
  escribir <cerebro> [--forzar]            nota nueva por la entrada estándar: frontmatter + contenido. Con \`id:\` y
                                           \`version:\` reemplaza una que ya existe
  editar <cerebro> <id> [--seccion "t"] [--descripcion "…"] [--alias a,b]
                                           suma al final de la nota (o de la sección) el texto de la entrada estándar.
                                           Para cambiar una parte, la entrada es JSON: {"cambios":[{"de":"…","a":"…"}]}
  cerrar <cerebro>                         antes de terminar la sesión: qué guardar, o varias notas separadas por ===
  estado <cerebro> <estado> <id...> [--fusionada-en id]     reciente | consolidada | obsoleta
  renombrar <cerebro> <id> <título nuevo>  cambia título e id y reescribe los enlaces

Cuidar
  verificar <cerebro>                      enlaces rotos, vencidas, contradicciones, costo del mapa
  consolidar <cerebro>                     notas que dicen lo mismo o lo contrario, reemplazadas y vencidas
  podar <cerebro> [--dias n]               informe de lo que sobra (no retira nada)
  comprobar <cerebro> [repo]               notas que citan archivos que ya no existen
  metricas <cerebro> [--dias n]            uso real: lo leído, lo nunca leído, búsquedas sin resultado
  evaluar <cerebro>                        mide la búsqueda con el banco de preguntas
  aprender <cerebro>                       agrega alias a partir de búsquedas sin resultado seguidas de una lectura
  revision [cerebro]                       revisión diaria: alias, rutas, verificar, consolidar, podar y respaldo externo
  pregunta <cerebro> "<pregunta>" <id...>  agrega una pregunta al banco
  historial <cerebro> [id]                 últimos cambios
  deshacer <cerebro> [código]              revierte un cambio (el último si no se dice cuál)
  respaldar <cerebro>                      copia de respaldo ahora (hay una automática al día)
  motor                                    cómo está el motor: si responde, cuánto tarda y sus últimos errores

Crear e importar
  crear <cerebro> <descripción> [--personal] [--repo ruta]
  ajustar <cerebro> [--presupuesto n] [--repo ruta] [--descripcion "…"]
  sembrar <cerebro> <repo> [--aplicar]                  notas desde la documentación del proyecto
  importar-obsidian <cerebro> <bóveda> [--tipos f.json] [--aplicar]
  importar-memoria <cerebro> [carpeta] [--aplicar]      memoria propia de Claude Code
  importar <cerebro> <notas.json>                       lote ya preparado
  etiquetar <cerebro> <temas.json>         {"id": "tema"}: pone el tema como primera etiqueta
  regenerar <cerebro>                      reescribe MAPA.md

Tipos: ${TIPOS.join(', ')}
Campos de una nota: titulo, tipo, descripcion (obligatorios) · id, version, tags, alias, fuente, valido_desde,
  valido_hasta, reemplaza, depende_de, contradice (opcionales)`;

/** Separa las opciones (--nombre valor, o --nombre sola si está en `sueltas`) del resto de argumentos */
function opciones(args: string[], sueltas: string[] = []): { op: Record<string, string>; resto: string[] } {
  const op: Record<string, string> = {};
  const resto: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith('--')) {
      resto.push(a);
      continue;
    }
    const clave = a.slice(2);
    if (sueltas.includes(clave)) op[clave] = 'si';
    else {
      if (args[i + 1] === undefined) throw new ErrorNota(`A la opción ${a} le falta su valor.`);
      op[clave] = args[++i];
    }
  }
  return { op, resto };
}

function entero(valor: string | undefined, nombre: string, minimo: number, maximo: number): number | undefined {
  if (valor === undefined) return undefined;
  const n = Number(valor);
  if (!Number.isInteger(n) || n < minimo || n > maximo) throw new ErrorNota(`${nombre} debe ser un número entre ${minimo} y ${maximo} (llegó "${valor}").`);
  return n;
}

/** Una ruta relativa es relativa a donde está quien pide, no a donde corre el motor */
const ruta = (r: string) => resolve(carpetaActual(), r);

function cambiosDesde(entrada: string, op: Record<string, string>): CambiosDeNota {
  const c: CambiosDeNota = {};
  const texto = entrada.trim();
  if (/^\{[\s\S]*"(?:cambios|agregar)"/.test(texto)) {
    try {
      Object.assign(c, JSON.parse(texto) as CambiosDeNota);
    } catch (e) {
      throw new ErrorNota(`El JSON de los cambios no se puede leer (${e instanceof Error ? e.message : String(e)}). Formato: {"cambios":[{"de":"…","a":"…"}],"agregar":"…"}`);
    }
  } else if (texto) c.agregar = texto;
  if (op.seccion) c.seccion = op.seccion;
  if (op.descripcion) c.descripcion = op.descripcion;
  if (op.alias) c.alias = op.alias.split(',').map((a) => a.trim()).filter(Boolean);
  if (op.tags) c.tags = op.tags.split(',').map((a) => a.trim()).filter(Boolean);
  if (op['valido-hasta']) c.validoHasta = op['valido-hasta'];
  return c;
}

function leerJson<T>(archivo: string | undefined, queEs: string): T {
  if (!archivo) throw new ErrorNota(`Falta el archivo JSON con ${queEs}.`);
  try {
    return JSON.parse(readFileSync(ruta(archivo), 'utf8')) as T;
  } catch (e) {
    throw new ErrorNota(`No se pudo leer ${archivo} como JSON (${e instanceof Error ? e.message : String(e)}).`);
  }
}

/** Órdenes que reciben una nota por la entrada estándar */
export const CON_ENTRADA = new Set(['escribir', 'editar', 'cerrar']);
/** Trabajos largos o de importación: los hace un programa aparte, para no ocupar el motor */
export const FUERA_DEL_MOTOR = new Set(['revision', 'sembrar', 'importar-obsidian', 'importar-memoria', 'importar', 'motor']);

export async function ejecutar(argv: string[], entrada = ''): Promise<string> {
  const [comando, cerebro, ...args] = argv;
  const requerirCerebro = () => {
    if (!cerebro || cerebro.startsWith('--')) throw new ErrorNota(`Falta el nombre del cerebro. Los que hay: \`cerebro listar\`.`);
    return cerebro;
  };

  switch (comando) {
    case 'listar': {
      const cerebros = await listarCerebros();
      if (cerebros.length === 0) return `No hay cerebros en ${raiz()}. Crea el primero: crear <nombre> "<descripción>"`;
      return [...cerebros.map((c) => `- ${c.nombre}${c.personal ? ' (personal)' : ''}: ${c.descripcion}`), `Viven en ${raiz()} · respaldos en ${raizRespaldos()}`].join('\n');
    }
    case 'mapa':
      return mapa(requerirCerebro(), args.join(' ').trim() || undefined);
    case 'buscar': {
      const { op, resto } = opciones(args, ['todos']);
      if (op.tipo && !TIPOS.includes(op.tipo as Tipo)) throw new ErrorNota(`Tipo no válido: "${op.tipo}". Usa uno de: ${TIPOS.join(', ')}.`);
      if (op.estado && !ESTADOS.includes(op.estado as Estado)) throw new ErrorNota(`Estado no válido: "${op.estado}". Usa uno de: ${ESTADOS.join(', ')}.`);
      if (op.desde && !/^\d{4}-\d{2}-\d{2}$/.test(op.desde)) throw new ErrorNota(`--desde va como AAAA-MM-DD (llegó "${op.desde}").`);
      if (resto.length === 0) throw new ErrorNota(`Faltan las palabras a buscar. Ejemplo: buscar ${cerebro ?? '<cerebro>'} despliegue vercel`);
      return buscar(requerirCerebro(), resto.join(' '), {
        tipo: op.tipo as Tipo | undefined,
        tag: op.tag,
        estado: op.estado,
        desde: op.desde,
        limite: entero(op.limite, '--limite', 1, 30),
        abrir: entero(op.abrir, '--abrir', 0, 3),
        todos: op.todos === 'si',
      });
    }
    case 'leer': {
      const { op, resto } = opciones(args, ['breve']);
      if (resto.length === 0) throw new ErrorNota(`Falta al menos un id. Los ids salen de \`mapa\` o \`buscar\`, entre corchetes.`);
      return leer(requerirCerebro(), resto.slice(0, 10), { breve: op.breve === 'si', seccion: op.seccion, desde: entero(op.desde, '--desde', 0, 10_000_000) });
    }
    case 'vecinos': {
      const { op, resto } = opciones(args);
      if (!resto[0]) throw new ErrorNota('Falta el id de la nota.');
      return vecinos(requerirCerebro(), resto[0], entero(op.saltos, '--saltos', 1, 3) ?? 1);
    }
    case 'escribir': {
      const { op } = opciones(args, ['forzar']);
      return escribir(requerirCerebro(), { ...entradaDesdeTexto(entrada), forzar: op.forzar === 'si' });
    }
    case 'editar': {
      const { op, resto } = opciones(args, ['agregar']);
      if (!resto[0]) throw new ErrorNota(`Falta el id de la nota: editar ${cerebro ?? '<cerebro>'} <id>`);
      return editar(requerirCerebro(), resto[0], cambiosDesde(entrada, op));
    }
    case 'cerrar':
      return cerrar(requerirCerebro(), entrada);
    case 'estado': {
      const { op, resto } = opciones(args);
      const [estado, ...ids] = resto;
      if (!ESTADOS.includes(estado as Estado)) throw new ErrorNota(`Estado no válido: "${estado ?? ''}". Usa uno de: ${ESTADOS.join(', ')}.`);
      if (ids.length === 0) throw new ErrorNota('Falta al menos un id.');
      return cambiarEstado(requerirCerebro(), ids, estado as Estado, op['fusionada-en']);
    }
    case 'renombrar': {
      const [id, ...titulo] = args;
      if (!id || titulo.length === 0) throw new ErrorNota(`Úsalo así: renombrar ${cerebro ?? '<cerebro>'} <id> <título nuevo>`);
      return renombrar(requerirCerebro(), id, titulo.join(' '));
    }
    case 'verificar':
      return verificar(requerirCerebro());
    case 'consolidar':
      return consolidar(requerirCerebro());
    case 'podar': {
      const { op } = opciones(args);
      return podar(requerirCerebro(), entero(op.dias, '--dias', 1, 3650));
    }
    case 'comprobar': {
      const { resto } = opciones(args, ['marcar']);
      return comprobar(requerirCerebro(), resto[0] && ruta(resto[0]));
    }
    case 'metricas': {
      const { op } = opciones(args);
      return metricas(requerirCerebro(), entero(op.dias, '--dias', 1, 3650));
    }
    case 'evaluar':
      return evaluar(requerirCerebro());
    case 'pregunta':
      return agregarPregunta(requerirCerebro(), args[0] ?? '', args.slice(1));
    case 'historial':
      return historial(requerirCerebro(), args[0]);
    case 'deshacer':
      return deshacer(requerirCerebro(), args[0]);
    case 'respaldar':
      return respaldarAhora(requerirCerebro());
    case 'etiquetar':
      return etiquetar(requerirCerebro(), leerJson<Record<string, string>>(args[0], '{"id": "tema"}'));
    case 'crear': {
      const { op, resto } = opciones(args, ['personal']);
      const descripcion = resto.join(' ');
      if (descripcion.length < 10) throw new ErrorNota('La descripción debe tener al menos 10 caracteres: di para qué proyecto es y qué guarda.');
      await crearCerebro(requerirCerebro(), descripcion, op.personal === 'si', op.repo ? ruta(op.repo) : undefined);
      // el mapa existe desde el primer momento: así el @MAPA.md de un CLAUDE.md nunca apunta a un archivo que falta
      await regenerarMapa(requerirCerebro());
      return `Cerebro "${cerebro}" creado en ${raiz()}.`;
    }
    case 'ajustar': {
      const { op } = opciones(args);
      const nombre = requerirCerebro();
      return conBloqueo(nombre, async () => {
        const meta = await leerMeta(nombre);
        const nuevo = {
          ...meta,
          presupuestoMapa: entero(op.presupuesto, '--presupuesto', 500, 50000) ?? meta.presupuestoMapa,
          repo: op.repo ? ruta(op.repo) : meta.repo,
          descripcion: op.descripcion ?? meta.descripcion,
        };
        await guardarMeta(nuevo);
        await regenerarMapa(nombre);
        return `${nombre}: presupuesto del mapa ${nuevo.presupuestoMapa ?? 'por defecto'} tokens · repositorio ${nuevo.repo ?? 'sin definir'}`;
      });
    }
    case 'sembrar': {
      const { op, resto } = opciones(args, ['aplicar']);
      if (!resto[0]) throw new ErrorNota(`Falta la carpeta del proyecto: sembrar ${cerebro ?? '<cerebro>'} <ruta del repositorio>`);
      return sembrar(requerirCerebro(), ruta(resto[0]), { aplicar: op.aplicar === 'si' });
    }
    case 'importar-obsidian': {
      const { op, resto } = opciones(args, ['aplicar']);
      if (!resto[0]) throw new ErrorNota(`Falta la carpeta de la bóveda: importar-obsidian ${cerebro ?? '<cerebro>'} <ruta>`);
      return importarObsidian(requerirCerebro(), ruta(resto[0]), {
        aplicar: op.aplicar === 'si',
        tipos: op.tipos ? leerJson<Record<string, string>>(op.tipos, 'los tipos') : undefined,
      });
    }
    case 'importar-memoria': {
      const { op, resto } = opciones(args, ['aplicar']);
      return importarMemoria(requerirCerebro(), resto[0], { aplicar: op.aplicar === 'si' });
    }
    case 'importar':
      return importarLote(requerirCerebro(), leerJson<EntradaNota[]>(args[0], 'la lista de notas'));
    case 'aprender': {
      const aprendidos = await aprenderAlias(requerirCerebro());
      return aprendidos.length
        ? [`${aprendidos.length} alias aprendidos:`, ...aprendidos.map((a) => `- [${a.id}] ← "${a.alias}"`)].join('\n')
        : 'Nada que aprender: ninguna búsqueda sin resultado terminó en la lectura de una sola nota.';
    }
    case 'revision':
      if (!cerebro) return revisarTodo();
      return JSON.stringify(await revisar(requerirCerebro()), null, 1);
    case 'regenerar':
      await regenerarMapa(requerirCerebro());
      return 'MAPA.md regenerado.';
    default:
      return AYUDA;
  }
}
