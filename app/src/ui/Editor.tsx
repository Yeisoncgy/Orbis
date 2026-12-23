import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, Link2, LoaderCircle, Save, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Estado, Relacion, Tipo } from '../../../core/src/tipos.ts';
import { api, type Formulario, type NodoApi, type NotaApi } from '../lib/api.ts';
import { posicionDelCursor } from '../lib/cursor.ts';
import { useApp } from '../lib/estado.ts';
import { COLOR_TIPO, ORDEN_TIPOS, SINGULAR_TIPO } from '../lib/tipos.ts';
import { MOD } from '../lib/plataforma.ts';
import { contenido, MUELLE } from './comun.tsx';
import { confirmar } from './Confirmacion.tsx';

const sinTildes = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const slug = (t: string) => sinTildes(t).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
const lista = (t: string) => t.split(',').map((x) => x.trim()).filter(Boolean);

const RELACIONES: [Relacion, string][] = [
  ['reemplaza', 'Reemplaza a'],
  ['depende_de', 'Depende de'],
  ['contradice', 'Contradice a'],
];

const ESTADOS: [Estado, string, string][] = [
  ['consolidada', 'Confirmada', 'La das por cierta hoy'],
  ['reciente', 'Normal', 'Como la deja un agente'],
  ['obsoleta', 'Retirada', 'Se oculta, no se borra'],
];

interface Campos {
  titulo: string;
  tipo: Tipo;
  descripcion: string;
  contenido: string;
  tags: string;
  alias: string;
  fuente: string;
  validoHasta: string;
  estado: Estado;
  relaciones: Record<Relacion, string>;
}

const vacio = (b: Partial<Formulario> = {}): Campos => ({
  titulo: b.titulo ?? '',
  tipo: b.tipo ?? 'contexto',
  descripcion: b.descripcion ?? '',
  contenido: b.contenido ?? '',
  tags: (b.tags ?? []).join(', '),
  alias: (b.alias ?? []).join(', '),
  fuente: (b.fuente ?? []).join(', '),
  validoHasta: b.validoHasta ?? '',
  estado: b.estado ?? 'consolidada',
  relaciones: { reemplaza: (b.relaciones?.reemplaza ?? []).join(', '), depende_de: (b.relaciones?.depende_de ?? []).join(', '), contradice: (b.relaciones?.contradice ?? []).join(', ') },
});

const desdeNota = (n: NotaApi, b: Partial<Formulario> = {}): Campos =>
  vacio({
    titulo: n.titulo,
    tipo: n.tipo,
    descripcion: n.descripcion,
    contenido: n.contenido,
    tags: n.tags,
    alias: n.alias,
    fuente: n.fuente,
    validoHasta: n.validoHasta,
    // quien edita a mano una nota la está confirmando
    estado: n.estado === 'reciente' ? 'consolidada' : n.estado,
    relaciones: n.relaciones,
    ...b,
  });

/** Los [[enlaces]] del texto, resueltos contra las notas del cerebro, para la vista previa */
function notaParaVista(c: Campos, porId: Map<string, NodoApi>, porTitulo: Map<string, NodoApi>): NotaApi {
  const enlaces: Record<string, string> = {};
  const salientes: NotaApi['salientes'] = [];
  for (const m of c.contenido.matchAll(/\[\[([^\]\n]+)\]\]/g)) {
    const destino = m[1].split('|')[0].split('#')[0].trim();
    const n = porId.get(slug(destino)) ?? porTitulo.get(sinTildes(destino));
    if (n) {
      enlaces[destino] = n.id;
      salientes.push({ id: n.id, titulo: n.titulo, tipo: n.tipo });
    }
  }
  return { contenido: c.contenido, enlaces, salientes, entrantes: [] } as unknown as NotaApi;
}

/** Campo de ids con sugerencias: escribe parte del título y elige */
function CampoIds({ valor, cambiar, nodos, etiqueta }: { valor: string; cambiar: (v: string) => void; nodos: NodoApi[]; etiqueta: string }) {
  const [foco, setFoco] = useState(false);
  const ultimo = valor.split(',').at(-1)?.trim() ?? '';
  const opciones = useMemo(() => {
    if (!ultimo) return [];
    const q = sinTildes(ultimo);
    return nodos.filter((n) => n.estado !== 'obsoleta' && (n.id.includes(q) || sinTildes(n.titulo).includes(q))).slice(0, 6);
  }, [ultimo, nodos]);
  return (
    <label className="campo ids">
      <span>{etiqueta}</span>
      <input value={valor} placeholder="ids, separados por comas" onChange={(e) => cambiar(e.target.value)} onFocus={() => setFoco(true)} onBlur={() => setTimeout(() => setFoco(false), 150)} />
      {foco && opciones.length > 0 && (
        <ul className="sugeridas vidrio">
          {opciones.map((n) => (
            <li key={n.id}>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => cambiar([...valor.split(',').slice(0, -1).map((x) => x.trim()).filter(Boolean), n.id].join(', ') + ', ')}>
                <i style={{ background: COLOR_TIPO[n.tipo] }} />
                {n.titulo}
                <small>{n.id}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
    </label>
  );
}

export function Editor({ cerebro }: { cerebro: string }) {
  const { editando, editar, seleccionar, avisar, marcarPropio } = useApp();
  return <AnimatePresence>{editando && <Hoja key={`${editando.id ?? 'nueva'}-${editando.fusionar ?? ''}`} cerebro={cerebro} pedido={editando} cerrar={() => {
            (document.activeElement as HTMLElement | null)?.blur();
            editar(undefined);
          }} abrir={seleccionar} avisar={avisar} marcarPropio={marcarPropio} />}</AnimatePresence>;
}

function Hoja({
  cerebro,
  pedido,
  cerrar,
  abrir,
  avisar,
  marcarPropio,
}: {
  cerebro: string;
  pedido: NonNullable<ReturnType<typeof useApp.getState>['editando']>;
  cerrar: () => void;
  abrir: (id?: string) => void;
  avisar: (t: string) => void;
  marcarPropio: () => void;
}) {
  const cliente = useQueryClient();
  const { data: grafo } = useQuery({ queryKey: ['grafo', cerebro], queryFn: () => api.grafo(cerebro) });
  const { data: original } = useQuery({ queryKey: ['nota', cerebro, pedido.id], queryFn: () => api.nota(cerebro, pedido.id as string), enabled: !!pedido.id });
  const [c, setC] = useState<Campos>(() => vacio(pedido.borrador));
  const [listo, setListo] = useState(!pedido.id);
  const [tocado, setTocado] = useState(false);
  const [mas, setMas] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string>();
  const [avisos, setAvisos] = useState<string[]>([]);
  const [idGuardado, setIdGuardado] = useState(pedido.id);
  const [version, setVersion] = useState<string>();
  const [vista, setVista] = useState<'ambas' | 'escribir' | 'ver'>('ambas');
  const area = useRef<HTMLTextAreaElement>(null);
  const tituloRef = useRef<HTMLInputElement>(null);

  // una nota existente llega después de abrir: se carga una sola vez
  useEffect(() => {
    if (original && !listo) {
      const base = desdeNota(original);
      setVersion(original.version);
      // fundir: lo nuevo de la otra nota se agrega al final para integrarlo a mano
      if (pedido.borrador?.contenido) base.contenido = `${base.contenido}\n\n${pedido.borrador.contenido}`;
      setC(base);
      setListo(true);
    }
  }, [original, listo, pedido.borrador]);

  useEffect(() => {
    if (listo) (pedido.id ? area.current : tituloRef.current)?.focus();
  }, [listo, pedido.id]);

  const nodos = grafo?.nodos ?? [];
  const porId = useMemo(() => new Map(nodos.map((n) => [n.id, n])), [nodos]);
  const porTitulo = useMemo(() => new Map(nodos.map((n) => [sinTildes(n.titulo), n])), [nodos]);
  const html = useMemo(() => contenido(notaParaVista(c, porId, porTitulo)), [c, porId, porTitulo]);
  const cambiar = <K extends keyof Campos>(k: K, v: Campos[K]) => {
    setC((p) => ({ ...p, [k]: v }));
    setTocado(true);
    setError(undefined);
  };

  /* autocompletar [[enlaces]] mientras se escribe */
  const [enlace, setEnlace] = useState<{ q: string; desde: number; i: number; x: number; y: number; alto: number }>();
  const candidatas = useMemo(() => {
    if (!enlace) return [];
    const q = sinTildes(enlace.q);
    return nodos
      .filter((n) => n.estado !== 'obsoleta' && n.id !== idGuardado)
      .map((n) => ({ n, peso: !q ? 1 : sinTildes(n.titulo).startsWith(q) ? 4 : n.id.includes(slug(q)) || sinTildes(n.titulo).includes(q) ? 3 : sinTildes(n.descripcion).includes(q) ? 1 : 0 }))
      .filter((x) => x.peso > 0)
      .sort((a, b) => b.peso - a.peso || b.n.lecturas - a.n.lecturas)
      .slice(0, 7)
      .map((x) => x.n);
  }, [enlace, nodos, idGuardado]);

  const mirarEnlace = (el: HTMLTextAreaElement) => {
    const antes = el.value.slice(0, el.selectionStart);
    const m = /\[\[([^\]\n[]*)$/.exec(antes);
    if (!m) return setEnlace(undefined);
    const desde = el.selectionStart - m[1].length;
    // la lista sale junto a los [[ que se están escribiendo
    const p = posicionDelCursor(el, desde - 2);
    setEnlace((antes) => ({ q: m[1], desde, i: antes?.desde === desde ? Math.min(antes.i, 6) : 0, ...p }));
  };

  /** junto al cursor, sin salirse del área de texto: abajo si cabe, arriba si no */
  const lugarDeLista = (): React.CSSProperties => {
    const caja = area.current;
    if (!enlace || !caja) return {};
    const ancho = Math.min(400, caja.clientWidth - 16);
    const alto = Math.min(330, 36 + candidatas.length * 54);
    const left = Math.max(8, Math.min(enlace.x - 10, caja.clientWidth - ancho - 8));
    const debajo = enlace.y + enlace.alto + 6;
    const top = debajo + alto <= caja.clientHeight - 8 ? debajo : Math.max(8, enlace.y - alto - 6);
    return { left, top, width: ancho, maxHeight: alto };
  };

  const insertar = (id: string) => {
    const el = area.current;
    if (!el || !enlace) return;
    const fin = el.selectionStart;
    const resto = el.value.slice(fin).startsWith(']]') ? el.value.slice(fin + 2) : el.value.slice(fin);
    const nuevo = `${el.value.slice(0, enlace.desde)}${id}]]${resto}`;
    cambiar('contenido', nuevo);
    setEnlace(undefined);
    requestAnimationFrame(() => {
      const pos = enlace.desde + id.length + 2;
      el.setSelectionRange(pos, pos);
      el.focus();
    });
  };

  const formulario = (): Formulario => ({
    id: idGuardado,
    version,
    titulo: c.titulo,
    tipo: c.tipo,
    descripcion: c.descripcion,
    contenido: c.contenido,
    tags: lista(c.tags),
    alias: lista(c.alias),
    fuente: lista(c.fuente),
    validoHasta: c.validoHasta,
    estado: c.estado,
    relaciones: Object.fromEntries(RELACIONES.map(([r]) => [r, lista(c.relaciones[r]).map(slug)])),
  });

  const guardar = async (forzar = false) => {
    if (guardando) return;
    setGuardando(true);
    setError(undefined);
    try {
      marcarPropio();
      const r = await api.guardar(cerebro, { ...formulario(), forzar });
      const id = r.id ?? idGuardado;
      if (pedido.fusionar && id && pedido.fusionar !== id) await api.estado(cerebro, [pedido.fusionar], 'obsoleta', id);
      for (const clave of ['grafo', 'revisar', 'cerebros', 'bitacora', 'decisiones', 'resumen', 'salud']) void cliente.invalidateQueries({ queryKey: [clave] });
      void cliente.invalidateQueries({ queryKey: ['nota', cerebro] });
      void cliente.invalidateQueries({ queryKey: ['historial', cerebro] });
      setIdGuardado(id);
      setVersion(/version: ([0-9a-f]{10})/.exec(r.mensaje)?.[1]);
      setTocado(false);
      avisar(pedido.fusionar ? `Fundida y guardada: ${c.titulo}` : `${/^Creada/.test(r.mensaje) ? 'Creada' : 'Guardada'}: ${c.titulo}`);
      if (r.avisos.length) {
        setAvisos(r.avisos);
      } else {
        cerrar();
        if (id) abrir(id);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setGuardando(false);
    }
  };

  const intentarCerrar = async () => {
    if (tocado && !(await confirmar({ titulo: '¿Cerrar sin guardar?', texto: 'Los cambios de esta nota se pierden.', si: 'Cerrar y perderlos', no: 'Seguir editando', destructivo: true }))) return;
    cerrar();
  };

  // Ctrl+S o Ctrl+Enter guardan; Esc cierra (preguntando si hay cambios)
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'Enter')) {
        e.preventDefault();
        void guardar();
      }
    };
    const cerrarDesdeFuera = () => void intentarCerrar();
    addEventListener('keydown', tecla);
    addEventListener('orbis:cerrar-editor', cerrarDesdeFuera);
    return () => {
      removeEventListener('keydown', tecla);
      removeEventListener('orbis:cerrar-editor', cerrarDesdeFuera);
    };
  });

  const color = COLOR_TIPO[c.tipo];
  const largo = c.descripcion.trim().length;
  const duplicado = /ya existe/.test(error ?? '');

  return (
    <motion.div className="velo editor-velo" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => void intentarCerrar()}>
      <motion.div
        className="editor vidrio"
        role="dialog"
        aria-label={pedido.id ? 'Editar nota' : 'Nueva nota'}
        style={{ '--punto': color } as React.CSSProperties}
        initial={{ opacity: 0, y: 34, scale: 0.97, filter: 'blur(10px)' }}
        animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
        exit={{ opacity: 0, y: 20, scale: 0.98, filter: 'blur(6px)' }}
        transition={MUELLE}
        onClick={(e) => e.stopPropagation()}
      >
        <button type="button" className="cerrar" onClick={() => void intentarCerrar()} aria-label="Cerrar el editor">
          <X size={18} />
        </button>
        <header>
          <p className="clase">
            <i style={{ background: color, color }} />
            {pedido.fusionar ? `Fundir en ${idGuardado}` : idGuardado ? `Editando ${idGuardado}` : `Nueva nota en ${cerebro}`}
          </p>
          <input ref={tituloRef} className="titulo-e" value={c.titulo} onChange={(e) => cambiar('titulo', e.target.value)} placeholder="Título de la nota" aria-label="Título" />
          <div className="desc-e">
            <input value={c.descripcion} onChange={(e) => cambiar('descripcion', e.target.value)} placeholder="Una frase que diga si vale la pena abrirla (es lo que se ve en el mapa)" aria-label="Descripción" />
            <span className={largo > 200 ? 'mal' : largo > 140 ? 'larga' : ''}>{largo}/140</span>
          </div>
          <div className="tipos-e" role="radiogroup" aria-label="Tipo">
            {ORDEN_TIPOS.map((t) => (
              <button key={t} type="button" role="radio" aria-checked={c.tipo === t} className={c.tipo === t ? 'aqui' : ''} style={{ '--punto': COLOR_TIPO[t] } as React.CSSProperties} onClick={() => cambiar('tipo', t)}>
                {c.tipo === t && <motion.span layoutId="tipo-e" className="fondo-tipo" transition={MUELLE} />}
                <i />
                {SINGULAR_TIPO[t]}
              </button>
            ))}
            <input className="tags-e" value={c.tags} onChange={(e) => cambiar('tags', e.target.value)} placeholder="tema, etiquetas…" aria-label="Etiquetas (la primera es el tema)" />
          </div>
        </header>

        <div className={`cuerpo-e ${vista}`}>
          <div className="escribir-e">
            <textarea
              ref={area}
              value={c.contenido}
              spellCheck
              placeholder={'Qué se sabe y por qué.\n\nMarkdown: **negrita**, listas con -, títulos con ##.\nEscribe [[ para enlazar otra nota.'}
              onChange={(e) => {
                cambiar('contenido', e.target.value);
                mirarEnlace(e.target);
              }}
              onClick={(e) => mirarEnlace(e.currentTarget)}
              onScroll={(e) => enlace && mirarEnlace(e.currentTarget)}
              onKeyDown={(e) => {
                if (!enlace || !candidatas.length) return;
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  setEnlace({ ...enlace, i: (enlace.i + (e.key === 'ArrowDown' ? 1 : -1) + candidatas.length) % candidatas.length });
                } else if (e.key === 'Enter' || e.key === 'Tab') {
                  e.preventDefault();
                  insertar(candidatas[enlace.i].id);
                } else if (e.key === 'Escape') {
                  e.stopPropagation();
                  setEnlace(undefined);
                }
              }}
              onBlur={() => setTimeout(() => setEnlace(undefined), 150)}
            />
            <AnimatePresence>
              {enlace && candidatas.length > 0 && (
                <motion.ul className="enlazar vidrio" style={lugarDeLista()} initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.98 }} transition={{ duration: 0.14 }}>
                  <li className="cab">
                    <Link2 size={13} /> Enlazar con…
                  </li>
                  {candidatas.map((n, i) => (
                    <li key={n.id}>
                      <button type="button" className={i === enlace.i ? 'aqui' : ''} onMouseDown={(e) => e.preventDefault()} onClick={() => insertar(n.id)}>
                        <i style={{ background: COLOR_TIPO[n.tipo], color: COLOR_TIPO[n.tipo] }} />
                        <b>{n.titulo}</b>
                        <small>{n.descripcion}</small>
                      </button>
                    </li>
                  ))}
                </motion.ul>
              )}
            </AnimatePresence>
          </div>
          <div className="ver-e">
            {c.contenido.trim() ? <div className="texto" dangerouslySetInnerHTML={{ __html: html }} /> : <p className="vacio-e">La vista previa aparece mientras escribes.</p>}
          </div>
        </div>

        <AnimatePresence initial={false}>
          {mas && (
            <motion.div className="mas-e" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}>
              <div className="rejilla-e">
                <label className="campo">
                  <span>También se busca como</span>
                  <input value={c.alias} onChange={(e) => cambiar('alias', e.target.value)} placeholder="otras palabras, separadas por comas" />
                </label>
                <label className="campo">
                  <span>Fuente</span>
                  <input value={c.fuente} onChange={(e) => cambiar('fuente', e.target.value)} placeholder="archivo, commit o conversación" />
                </label>
                <label className="campo">
                  <span>Válida hasta</span>
                  <input type="date" value={c.validoHasta} onChange={(e) => cambiar('validoHasta', e.target.value)} />
                </label>
                {RELACIONES.map(([r, nombre]) => (
                  <CampoIds key={r} etiqueta={nombre} valor={c.relaciones[r]} nodos={nodos} cambiar={(v) => cambiar('relaciones', { ...c.relaciones, [r]: v })} />
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <footer>
          <div className="estados-e" role="radiogroup" aria-label="Estado">
            {ESTADOS.map(([e, nombre, ayuda]) => (
              <button key={e} type="button" role="radio" aria-checked={c.estado === e} className={`${e}${c.estado === e ? ' aqui' : ''}`} title={ayuda} onClick={() => cambiar('estado', e)}>
                {nombre}
              </button>
            ))}
          </div>
          <button type="button" className={`mas-b${mas ? ' abierto' : ''}`} onClick={() => setMas(!mas)}>
            Más campos <ChevronDown size={14} />
          </button>
          <div className="vistas-e" role="group" aria-label="Qué mostrar">
            {(['escribir', 'ambas', 'ver'] as const).map((v) => (
              <button key={v} type="button" className={vista === v ? 'aqui' : ''} onClick={() => setVista(v)}>
                {v === 'escribir' ? 'Texto' : v === 'ver' ? 'Vista' : 'Las dos'}
              </button>
            ))}
          </div>
          <span className="ayuda-e">{MOD}+S guarda · [[ enlaza</span>
          <button type="button" className="boton" onClick={() => void intentarCerrar()}>
            Cancelar
          </button>
          <button type="button" className="boton fuerte" disabled={guardando || !listo} onClick={() => void guardar()}>
            {guardando ? <LoaderCircle size={15} className="gira-e" /> : <Save size={15} />}
            {pedido.fusionar ? 'Fundir y guardar' : 'Guardar'}
          </button>
        </footer>
        <AnimatePresence>
          {(error || avisos.length > 0) && (
            <motion.div className={`resultado-e${error ? ' error' : ''}`} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} transition={MUELLE}>
              {error ? (
                <>
                  <p>{error}</p>
                  {duplicado && (
                    <button type="button" className="boton" onClick={() => void guardar(true)}>
                      Es otra idea: guardar igual
                    </button>
                  )}
                </>
              ) : (
                <>
                  <p>
                    <b>Guardada.</b> Orbis dice:
                  </p>
                  <ul>
                    {avisos.map((a) => (
                      <li key={a}>{a}</li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    className="boton"
                    onClick={() => {
                      cerrar();
                      if (idGuardado) abrir(idGuardado);
                    }}
                  >
                    Ver la nota
                  </button>
                  <button type="button" className="boton" onClick={() => setAvisos([])}>
                    Seguir editando
                  </button>
                </>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </motion.div>
  );
}
