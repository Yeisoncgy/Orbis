import type { Bitacora, Decision, Resumen, Version } from '../../../core/src/edicion-tipos.ts';
import type { CerebroApi, EventoApi, GrafoApi, NotaApi, ResultadoApi, RevisionApi, SaludApi } from '../../../servidor/api-tipos.ts';
import type { Estado, Relacion, Tipo } from '../../../core/src/tipos.ts';

async function pedir<T>(ruta: string): Promise<T> {
  const r = await fetch(`/api${ruta}`);
  if (!r.ok) {
    const cuerpo = (await r.json().catch(() => ({}))) as { error?: string };
    throw new Error(cuerpo.error ?? `Error ${r.status}`);
  }
  return (await r.json()) as T;
}

// El servidor pone su token en el index.html: solo esta página puede escribir
const TOKEN = document.querySelector<HTMLMetaElement>('meta[name="orbis-token"]')?.content ?? '';

export interface Hecho {
  ok: true;
  id?: string;
  mensaje: string;
  avisos: string[];
}

async function enviar(ruta: string, cuerpo: unknown): Promise<Hecho> {
  const r = await fetch(`/api${ruta}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Orbis-Token': TOKEN }, body: JSON.stringify(cuerpo) });
  const datos = (await r.json().catch(() => ({}))) as Partial<Hecho> & { error?: string };
  if (!r.ok) throw new Error(datos.error ?? `Error ${r.status}`);
  return datos as Hecho;
}

const c = encodeURIComponent;

export interface Formulario {
  id?: string;
  titulo: string;
  tipo: Tipo;
  descripcion: string;
  contenido: string;
  tags?: string[];
  alias?: string[];
  fuente?: string[];
  validoHasta?: string;
  estado?: Estado;
  relaciones?: Partial<Record<Relacion, string[]>>;
  /** la que se abrió: si un agente cambió la nota entre tanto, se unen los dos cambios */
  version?: string;
  forzar?: boolean;
}

export interface NotaEnVersion {
  titulo: string;
  tipo: Tipo;
  descripcion: string;
  estado: Estado;
  contenido: string;
  tags: string[];
  actualizado: string;
}

export const puedeEscribir = !!TOKEN;

export const api = {
  cerebros: () => pedir<CerebroApi[]>('/cerebros'),
  grafo: (cerebro: string) => pedir<GrafoApi>(`/cerebros/${c(cerebro)}/grafo`),
  nota: (cerebro: string, id: string) => pedir<NotaApi>(`/cerebros/${c(cerebro)}/notas/${c(id)}`),
  buscar: (cerebro: string, q: string) => pedir<ResultadoApi[]>(`/cerebros/${c(cerebro)}/buscar?q=${c(q)}`),
  actividad: (cerebro: string) => pedir<EventoApi[]>(`/cerebros/${c(cerebro)}/actividad?limite=600`),
  revisar: (cerebro: string) => pedir<RevisionApi[]>(`/cerebros/${c(cerebro)}/revisar`),
  salud: (cerebro: string) => pedir<SaludApi>(`/cerebros/${c(cerebro)}/salud`),
  historial: (cerebro: string, id: string) => pedir<Version[]>(`/cerebros/${c(cerebro)}/notas/${c(id)}/historial`),
  version: (cerebro: string, id: string, hash: string) => pedir<NotaEnVersion>(`/cerebros/${c(cerebro)}/notas/${c(id)}/version/${c(hash)}`),
  bitacora: (cerebro: string, fecha?: string) => pedir<Bitacora>(`/cerebros/${c(cerebro)}/bitacora${fecha ? `?fecha=${fecha}` : ''}`),
  decisiones: (cerebro: string) => pedir<Decision[]>(`/cerebros/${c(cerebro)}/decisiones`),
  resumen: (cerebro: string) => pedir<Resumen>(`/cerebros/${c(cerebro)}/resumen`),
  // escrituras: pasan por el núcleo, con sus reglas y un commit en el git del cerebro
  guardar: (cerebro: string, f: Formulario) => enviar(`/cerebros/${c(cerebro)}/notas`, f),
  estado: (cerebro: string, ids: string[], estado: Estado, fusionadaEn?: string) => enviar(`/cerebros/${c(cerebro)}/estado`, { ids, estado, fusionadaEn }),
  capturar: (cerebro: string, texto: string) => enviar(`/cerebros/${c(cerebro)}/capturar`, { texto }),
  diario: (cerebro: string, fecha: string, texto: string) => enviar(`/cerebros/${c(cerebro)}/diario`, { fecha, texto }),
  restaurar: (cerebro: string, id: string, hash: string) => enviar(`/cerebros/${c(cerebro)}/notas/${c(id)}/restaurar`, { hash }),
};

export type { Bitacora, CerebroApi, Decision, EventoApi, GrafoApi, NotaApi, ResultadoApi, Resumen, RevisionApi, SaludApi, Version };
export type { NodoApi, AristaApi, VecinoApi } from '../../../servidor/api-tipos.ts';
