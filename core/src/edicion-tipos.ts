// Tipos de lo que la app recibe del núcleo de edición: sin código de Node, para que la app los pueda importar.
import type { Estado, Tipo } from './tipos.ts';

export type Autor = 'agente' | 'persona' | 'importacion' | 'sistema';

export interface Version {
  hash: string;
  corto: string;
  fecha: string;
  mensaje: string;
  autor: Autor;
  /** sesión de Claude Code o proyecto desde donde se hizo, si se sabe */
  sesion?: string;
  proyecto?: string;
}

export interface SesionDelDia {
  id: string;
  proyecto?: string;
  persona: boolean;
  inicio: string;
  fin: string;
  leidas: string[];
  escritas: string[];
  cambiadas: string[];
  sugeridas: string[];
  /** veces que cargó el mapa del cerebro */
  mapas: number;
  busquedas: { consulta: string; resultados: number }[];
  tokens: number;
}

export interface NotaDelDia {
  id: string;
  titulo: string;
  tipo: Tipo;
  descripcion: string;
  estado: Estado;
  origen?: string;
  nueva: boolean;
}

export interface Bitacora {
  fecha: string;
  sesiones: SesionDelDia[];
  notas: NotaDelDia[];
  diario?: { id: string; contenido: string; actualizado: string };
  /** días con algo que contar (actividad, notas o diario), del más reciente al más viejo */
  dias: string[];
}

export interface Decision {
  id: string;
  titulo: string;
  descripcion: string;
  estado: Estado;
  fecha: string;
  tema?: string;
  origen?: string;
  reemplaza: string[];
  reemplazadaPor: string[];
  contradice: string[];
  contradichaPor: string[];
  dependeDe: string[];
  fusionadaEn?: string;
  vencida: boolean;
}

export interface FichaCorta {
  id: string;
  titulo: string;
  tipo: Tipo;
  descripcion: string;
  estado: Estado;
  actualizado: string;
  motivo?: string;
}

export interface Revision {
  fecha?: string;
  verificar?: string;
  consolidar?: string;
  podar?: string;
  alias?: string[];
}

export interface Resumen {
  desde: string;
  hasta: string;
  aprendido: FichaCorta[];
  tuyas: FichaCorta[];
  /** repetidas y reemplazadas: con qué otra nota hay que juntarlas */
  porDecidir: FichaCorta[];
  porComprobar: FichaCorta[];
  choques: { a: FichaCorta; b: FichaCorta }[];
  uso: { sesiones: number; lecturas: number; busquedas: number; sugeridas: number; tokens: number; masLeidas: { id: string; titulo: string; veces: number }[]; sinResultado: string[] };
  revision?: Revision;
}
