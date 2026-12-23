// Contrato entre el servidor local y la app visual (solo tipos)
import type { Accion, Estado, MetaCerebro, Relacion, Tipo } from '../core/src/tipos.ts';

export interface CerebroApi extends MetaCerebro {
  notas: number;
  /** asuntos que pide decidir: notas que se contradicen, repetidas, reemplazadas que siguen vivas, vencidas */
  porDecidir: number;
}

export interface NodoApi {
  id: string;
  titulo: string;
  tipo: Tipo;
  descripcion: string;
  estado: Estado;
  tags: string[];
  creado: string;
  actualizado: string;
  fusionadaEn?: string;
  lecturas: number;
  ultimaLectura?: string;
  /** primera etiqueta: el tema dentro de su tipo */
  tema?: string;
  vencida?: boolean;
}

export interface AristaApi {
  origen: string;
  destino: string;
  clase: 'enlace' | 'hub';
}

export interface GrafoApi {
  meta: MetaCerebro;
  nodos: NodoApi[];
  aristas: AristaApi[];
  rotos: number;
  errores: string[];
}

export interface VecinoApi {
  id: string;
  titulo: string;
  tipo: Tipo;
}

export interface NotaApi extends NodoApi {
  contenido: string;
  salientes: VecinoApi[];
  entrantes: VecinoApi[];
  // [[enlace]] tal como está escrito → id resuelto (para volver clicables los enlaces del texto)
  enlaces: Record<string, string>;
  alias?: string[];
  fuente?: string[];
  verificado?: string;
  validoHasta?: string;
  origen?: string;
  relaciones?: Partial<Record<Relacion, string[]>>;
  proyecto?: string;
  /** huella de lo que se leyó: al guardar, si otra sesión la cambió entre tanto se unen los dos */
  version?: string;
  /** motivos concretos para dudar de ella, si los hay */
  dudas: string[];
}

export interface ResultadoApi {
  id: string;
  titulo: string;
  tipo: Tipo;
  descripcion: string;
  fragmento: string;
}

export interface EventoApi {
  cerebro: string;
  ts: string;
  accion: Accion;
  notas: string[];
  pid: number;
  /** sesión de Claude Code y proyecto desde donde se llamó */
  sesion?: string;
  proyecto?: string;
  consulta?: string;
  tokens?: number;
}

/** Un asunto por decidir: la nota y, si es entre dos, la otra */
export interface RevisionApi extends VecinoApi {
  motivo: 'repetida' | 'choque' | 'reemplazada' | 'vencida';
  descripcion: string;
  origen?: string;
  actualizado: string;
  parecidas: (VecinoApi & { cuanto: number })[];
}

/** Signos vitales de un cerebro: cuánto cuesta, cuánto se usa y qué le falta */
export interface SaludApi {
  mapaTokens: number;
  presupuesto: number;
  vivas: number;
  porDecidir: number;
  leidas: number;
  retiradas: number;
  /** lo que los agentes buscaron y no encontraron, de lo más reciente a lo más viejo */
  sinResultado: { consulta: string; ts: string }[];
}
