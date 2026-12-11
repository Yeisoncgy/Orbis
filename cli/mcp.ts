// Servidor MCP de Cerebro (opcional: solo donde la cuenta permite MCP). Expone las mismas operaciones que el CLI
// como herramientas, para Claude Code y para la app de escritorio de Claude.
//   node cerebro-mcp.mjs        habla MCP por la entrada y salida estándar (JSON-RPC, un mensaje por línea)
// Sin dependencias: el protocolo por stdio es JSON-RPC 2.0 y aquí se implementa lo que Cerebro necesita
// (initialize, ping, tools y resources). Todo pasa por el mismo núcleo que el CLI, con sus mismas reglas.
import { createInterface } from 'node:readline';
import { listarCerebros, raiz } from '../core/src/almacen.ts';
import { buscar, cambiarEstado, cerrar, entradaDesdeTexto, escribir, leer, mapa, vecinos } from '../core/src/consultas.ts';
import { consolidar, verificar } from '../core/src/mantenimiento.ts';
import { ErrorNota } from '../core/src/nota.ts';
import { ESTADOS, TIPOS, type Estado, type Tipo } from '../core/src/tipos.ts';
import { cerebroDelProyecto } from './hooks.ts';

const VERSIONES = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const NOMBRE = 'orbis';
const VERSION = '0.1.0';

const INSTRUCCIONES = `Cerebro (Orbis) es la memoria del usuario entre sesiones: notas cortas en Markdown, enlazadas, por proyecto.
- Antes de explorar un repositorio o de decidir algo que quizá ya se decidió: \`buscar\` con las palabras de la tarea y \`leer\` solo lo que sirva.
- Si se decide o se descubre algo que una sesión futura necesite y no esté en el código (una decisión con su porqué, una trampa, una causa raíz, una preferencia del usuario, en qué quedó el trabajo): \`escribir\` o \`cerrar\`. Antes, \`buscar\` por si ya existe: para actualizar se escribe con \`id:\`.
- Una nota SIN REVISAR la escribió un agente: contrástala antes de actuar. Si una nota contradice el código, gana el código y la nota se corrige.
- Sin \`cerebro\`, se usa el del proyecto actual (línea \`Cerebro: <nombre>\` de su CLAUDE.md).
- Nunca guardes claves, tokens ni contraseñas: escribe dónde viven.`;

/* ── Herramientas ───────────────────────────────────────────────────── */

type Args = Record<string, unknown>;

interface Herramienta {
  descripcion: string;
  propiedades: Record<string, unknown>;
  requeridas?: string[];
  soloLectura: boolean;
  correr: (a: Args) => Promise<string>;
}

const CEREBRO = { type: 'string', description: 'Nombre del cerebro. Si se omite, el del proyecto actual.' };

function texto(a: Args, campo: string, obligatorio = true): string | undefined {
  const v = a[campo];
  if (v === undefined || v === null || v === '') {
    if (obligatorio) throw new ErrorNota(`Falta \`${campo}\`.`);
    return undefined;
  }
  if (typeof v !== 'string') throw new ErrorNota(`\`${campo}\` debe ser texto.`);
  return v;
}

function numero(a: Args, campo: string, min: number, max: number): number | undefined {
  const v = a[campo];
  if (v === undefined || v === null) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new ErrorNota(`\`${campo}\` debe ser un número entero entre ${min} y ${max}.`);
  return n;
}

function lista(a: Args, campo: string): string[] {
  const v = a[campo];
  const ids = Array.isArray(v) ? v.map(String) : typeof v === 'string' ? v.split(/[\s,]+/) : [];
  const limpios = ids.map((i) => i.trim()).filter(Boolean);
  if (!limpios.length) throw new ErrorNota(`Falta \`${campo}\`: al menos un id (salen de \`mapa\` o \`buscar\`, entre corchetes).`);
  return limpios;
}

async function cerebroDe(a: Args): Promise<string> {
  const dado = texto(a, 'cerebro', false);
  if (dado) return dado;
  const delProyecto = await cerebroDelProyecto(process.env.CLAUDE_PROJECT_DIR ?? process.cwd());
  if (delProyecto) return delProyecto.nombre;
  const nombres = (await listarCerebros()).map((c) => c.nombre);
  throw new ErrorNota(`Este proyecto no tiene cerebro: indica \`cerebro\`. Los que hay: ${nombres.join(', ') || 'ninguno'}.`);
}

export const HERRAMIENTAS: Record<string, Herramienta> = {
  cerebros: {
    descripcion: 'Lista los cerebros disponibles, con su descripción, y dice cuál es el del proyecto actual.',
    propiedades: {},
    soloLectura: true,
    correr: async () => {
      const cerebros = await listarCerebros();
      if (!cerebros.length) return `No hay cerebros en ${raiz()}.`;
      const propio = await cerebroDelProyecto(process.env.CLAUDE_PROJECT_DIR ?? process.cwd());
      return [
        ...cerebros.map((c) => `- ${c.nombre}${c.personal ? ' (personal)' : ''}${propio?.nombre === c.nombre ? ' ← este proyecto' : ''}: ${c.descripcion}`),
        `Viven en ${raiz()}.`,
      ].join('\n');
    },
  },
  mapa: {
    descripcion: 'Índice del cerebro: qué notas hay, agrupadas por tipo y tema. Si es un índice por temas, pide un tema (ej. "decision/precios") para ver sus notas.',
    propiedades: { cerebro: CEREBRO, tema: { type: 'string', description: 'Tema a abrir, como sale en el índice.' } },
    soloLectura: true,
    correr: async (a) => mapa(await cerebroDe(a), texto(a, 'tema', false)),
  },
  buscar: {
    descripcion:
      'Busca notas por relevancia (sin tildes y por raíz de palabra). Devuelve id, título, descripción y un fragmento. "frase exacta" entre comillas.',
    propiedades: {
      cerebro: CEREBRO,
      consulta: { type: 'string', description: 'Palabras de la tarea o la pregunta.' },
      tipo: { type: 'string', enum: [...TIPOS] },
      tag: { type: 'string' },
      desde: { type: 'string', description: 'Solo notas actualizadas desde esta fecha (AAAA-MM-DD).' },
      limite: { type: 'integer', minimum: 1, maximum: 30 },
      todos: { type: 'boolean', description: 'Buscar en todos los cerebros.' },
    },
    requeridas: ['consulta'],
    soloLectura: true,
    correr: async (a) => {
      const tipo = texto(a, 'tipo', false);
      if (tipo && !TIPOS.includes(tipo as Tipo)) throw new ErrorNota(`Tipo no válido: "${tipo}". Usa uno de: ${TIPOS.join(', ')}.`);
      const desde = texto(a, 'desde', false);
      if (desde && !/^\d{4}-\d{2}-\d{2}$/.test(desde)) throw new ErrorNota('`desde` va como AAAA-MM-DD.');
      return buscar(await cerebroDe(a), texto(a, 'consulta') as string, {
        tipo: tipo as Tipo | undefined,
        tag: texto(a, 'tag', false),
        desde,
        limite: numero(a, 'limite', 1, 30),
        todos: a.todos === true,
      });
    },
  },
  leer: {
    descripcion: 'Lee notas completas con sus enlaces (hasta 10). `breve` da solo la ficha y las secciones; `seccion` una sola parte.',
    propiedades: {
      cerebro: CEREBRO,
      ids: { type: 'array', items: { type: 'string' }, description: 'Ids de las notas.' },
      breve: { type: 'boolean' },
      seccion: { type: 'string', description: 'Título de la sección a leer.' },
    },
    requeridas: ['ids'],
    soloLectura: true,
    correr: async (a) => leer(await cerebroDe(a), lista(a, 'ids').slice(0, 10), { breve: a.breve === true, seccion: texto(a, 'seccion', false) }),
  },
  vecinos: {
    descripcion: 'Qué notas rodean a una: las que la citan y las que ella cita, a 1, 2 o 3 saltos.',
    propiedades: { cerebro: CEREBRO, id: { type: 'string' }, saltos: { type: 'integer', minimum: 1, maximum: 3 } },
    requeridas: ['id'],
    soloLectura: true,
    correr: async (a) => vecinos(await cerebroDe(a), texto(a, 'id') as string, numero(a, 'saltos', 1, 3) ?? 1),
  },
  escribir: {
    descripcion:
      'Crea o actualiza una nota. `nota` es Markdown con frontmatter YAML: titulo, tipo, descripcion (hasta 140 caracteres) y opcionales tags, alias, fuente, valido_hasta, reemplaza, depende_de, contradice. Para actualizar, incluye `id:` y el contenido entero. Atiende los avisos de la respuesta.',
    propiedades: {
      cerebro: CEREBRO,
      nota: { type: 'string', description: '---\\ntitulo: …\\ntipo: decision\\ndescripcion: …\\n---\\nContenido con el porqué y [[enlaces]].' },
      forzar: { type: 'boolean', description: 'Guardar aunque se parezca a otra nota.' },
    },
    requeridas: ['nota'],
    soloLectura: false,
    correr: async (a) => escribir(await cerebroDe(a), { ...entradaDesdeTexto(texto(a, 'nota') as string), forzar: a.forzar === true }),
  },
  cerrar: {
    descripcion:
      'Antes de terminar una sesión. Sin `notas`, dice qué vale la pena guardar y qué ya se guardó. Con `notas`, guarda varias de una vez (separadas por una línea ===), todas como recientes.',
    propiedades: { cerebro: CEREBRO, notas: { type: 'string' } },
    soloLectura: false,
    correr: async (a) => cerrar(await cerebroDe(a), texto(a, 'notas', false) ?? ''),
  },
  estado: {
    descripcion: 'Marca notas como reciente, consolidada u obsoleta (las obsoletas se ocultan, nunca se borran). Úsalo cuando el usuario lo decida.',
    propiedades: {
      cerebro: CEREBRO,
      estado: { type: 'string', enum: [...ESTADOS] },
      ids: { type: 'array', items: { type: 'string' } },
      fusionada_en: { type: 'string', description: 'Id de la nota que reemplaza a estas.' },
    },
    requeridas: ['estado', 'ids'],
    soloLectura: false,
    correr: async (a) => {
      const estado = texto(a, 'estado') as string;
      if (!ESTADOS.includes(estado as Estado)) throw new ErrorNota(`Estado no válido: "${estado}". Usa uno de: ${ESTADOS.join(', ')}.`);
      return cambiarEstado(await cerebroDe(a), lista(a, 'ids'), estado as Estado, texto(a, 'fusionada_en', false));
    },
  },
  verificar: {
    descripcion: 'Salud del cerebro: enlaces rotos, notas sin revisar, vencidas y costo del mapa.',
    propiedades: { cerebro: CEREBRO },
    soloLectura: true,
    correr: async (a) => verificar(await cerebroDe(a)),
  },
  consolidar: {
    descripcion: 'Propone qué hacer con cada nota reciente: fusionar, dejar o resolver un choque. No cambia nada.',
    propiedades: { cerebro: CEREBRO },
    soloLectura: true,
    correr: async (a) => consolidar(await cerebroDe(a)),
  },
};

/* ── Protocolo ──────────────────────────────────────────────────────── */

interface Pedido {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

class ErrorRpc extends Error {
  codigo: number;
  constructor(codigo: number, mensaje: string) {
    super(mensaje);
    this.codigo = codigo;
  }
}

const URI = /^cerebro:\/\/([\w.-]+)\/mapa$/;

export async function atender(p: Pedido): Promise<unknown> {
  const params = p.params ?? {};
  switch (p.method) {
    case 'initialize': {
      const pedida = String(params.protocolVersion ?? '');
      return {
        protocolVersion: VERSIONES.includes(pedida) ? pedida : VERSIONES[1],
        capabilities: { tools: {}, resources: {} },
        serverInfo: { name: NOMBRE, title: 'Orbis', version: VERSION },
        instructions: INSTRUCCIONES,
      };
    }
    case 'ping':
      return {};
    case 'tools/list':
      return {
        tools: Object.entries(HERRAMIENTAS).map(([name, h]) => ({
          name,
          description: h.descripcion,
          inputSchema: { type: 'object', properties: h.propiedades, ...(h.requeridas ? { required: h.requeridas } : {}) },
          annotations: { readOnlyHint: h.soloLectura, destructiveHint: false, idempotentHint: h.soloLectura, openWorldHint: false },
        })),
      };
    case 'tools/call': {
      const h = HERRAMIENTAS[String(params.name)];
      if (!h) throw new ErrorRpc(-32602, `Herramienta desconocida: ${String(params.name)}`);
      try {
        const salida = await h.correr((params.arguments ?? {}) as Args);
        return { content: [{ type: 'text', text: salida }] };
      } catch (e) {
        // los errores de uso vuelven al modelo para que corrija la llamada
        return { content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true };
      }
    }
    case 'resources/list':
      return {
        resources: (await listarCerebros()).map((c) => ({
          uri: `cerebro://${c.nombre}/mapa`,
          name: `Mapa de ${c.nombre}`,
          description: c.descripcion,
          mimeType: 'text/markdown',
        })),
      };
    case 'resources/templates/list':
      return { resourceTemplates: [] };
    case 'resources/read': {
      const m = URI.exec(String(params.uri ?? ''));
      if (!m) throw new ErrorRpc(-32602, `Recurso desconocido: ${String(params.uri)}`);
      return { contents: [{ uri: params.uri, mimeType: 'text/markdown', text: await mapa(m[1]) }] };
    }
    default:
      throw new ErrorRpc(-32601, `Método no soportado: ${p.method}`);
  }
}

function responder(mensaje: unknown): void {
  process.stdout.write(`${JSON.stringify(mensaje)}\n`);
}

async function manejar(linea: string): Promise<void> {
  if (!linea.trim()) return;
  let p: Pedido;
  try {
    p = JSON.parse(linea) as Pedido;
  } catch {
    responder({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON no válido' } });
    return;
  }
  // notificaciones (sin id): no llevan respuesta
  if (p.id === undefined || p.id === null) return;
  try {
    responder({ jsonrpc: '2.0', id: p.id, result: await atender(p) });
  } catch (e) {
    const codigo = e instanceof ErrorRpc ? e.codigo : -32603;
    responder({ jsonrpc: '2.0', id: p.id, error: { code: codigo, message: e instanceof Error ? e.message : String(e) } });
  }
}

function principal(): void {
  // quien llama por MCP es siempre un agente: así quedan firmadas sus notas y su actividad en Orbis
  process.env.CLAUDECODE ??= '1';
  // stdout es del protocolo: cualquier otro mensaje va a stderr
  console.log = (...a: unknown[]) => console.error(...a);
  const rl = createInterface({ input: process.stdin });
  let cola = Promise.resolve();
  // en orden: dos escrituras seguidas no se cruzan
  rl.on('line', (linea) => {
    cola = cola.then(() => manejar(linea));
  });
  rl.on('close', () => void cola.then(() => process.exit(0)));
}

if (process.argv[1] && /(mcp\.ts|cerebro-mcp\.mjs)$/.test(process.argv[1])) principal();
