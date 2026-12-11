import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { BookOpen, Bot, Map as IconoMapa, CalendarDays, CalendarRange, ChevronLeft, ChevronRight, Eye, LoaderCircle, Milestone, PenLine, Save, Search, SearchX, Sparkles, Swords, TriangleAlert, User, X } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { FichaCorta, SesionDelDia } from '../../../core/src/edicion-tipos.ts';
import { api, type Decision } from '../lib/api.ts';
import { useApp } from '../lib/estado.ts';
import { fechaCorta } from '../lib/tiempo.ts';
import { COLOR_TIPO, SINGULAR_TIPO } from '../lib/tipos.ts';
import { miles, MUELLE, SUAVE } from './comun.tsx';
import { confirmar } from './Confirmacion.tsx';

const hoyLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const comoFecha = (dia: string) => {
  const [a, m, d] = dia.split('-').map(Number);
  return new Date(a, m - 1, d);
};
const largo = (dia: string) => comoFecha(dia).toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' });
const hora = (iso: string) => new Date(iso).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
const correr = (dia: string, n: number) => {
  const d = comoFecha(dia);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const PESTANAS = [
  { v: 'bitacora', nombre: 'Bitácora', tecla: 'B', Icono: CalendarDays },
  { v: 'decisiones', nombre: 'Decisiones', tecla: 'D', Icono: Milestone },
  { v: 'semana', nombre: 'Tu semana', tecla: 'S', Icono: CalendarRange },
] as const;

/** Abre una nota en el tejido y cierra la vista */
function useAbrirNota() {
  const { seleccionar, abrirVista } = useApp();
  return (id: string) => {
    abrirVista(undefined);
    seleccionar(id);
  };
}

// El diario sin guardar de la bitácora: cerrar la vista o cambiar de pestaña pregunta antes de perderlo
const diario = { sucio: false };

async function puedeSalir(): Promise<boolean> {
  if (!diario.sucio) return true;
  const si = await confirmar({ titulo: '¿Salir sin guardar el diario?', texto: 'Lo que escribiste en el diario de este día se pierde.', si: 'Salir y perderlo', no: 'Quedarme', destructivo: true });
  if (si) diario.sucio = false;
  return si;
}

export function Vistas({ cerebro }: { cerebro: string }) {
  const { vista, abrirVista } = useApp();
  const ir = async (v?: Parameters<typeof abrirVista>[0]) => {
    if (v !== vista && (await puedeSalir())) abrirVista(v);
  };
  useEffect(() => {
    const cerrar = () => void ir(undefined);
    addEventListener('orbis:cerrar-vista', cerrar);
    return () => removeEventListener('orbis:cerrar-vista', cerrar);
  });
  return (
    <AnimatePresence>
      {vista && (
        <motion.div className="velo vista-velo" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => void ir(undefined)}>
          <motion.div className="vista-grande vidrio" role="dialog" aria-label={PESTANAS.find((p) => p.v === vista)?.nombre} initial={{ opacity: 0, y: 30, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 20, scale: 0.98 }} transition={MUELLE} onClick={(e) => e.stopPropagation()}>
            <nav className="pestanas">
              {PESTANAS.map(({ v, nombre, tecla, Icono }) => (
                <button key={v} type="button" className={vista === v ? 'aqui' : ''} onClick={() => void ir(v)}>
                  {vista === v && <motion.span layoutId="pestana" className="fondo-pestana" transition={MUELLE} />}
                  <Icono size={16} />
                  {nombre}
                  <kbd>{tecla}</kbd>
                </button>
              ))}
              <button type="button" className="cerrar" onClick={() => void ir(undefined)} aria-label="Cerrar">
                <X size={18} />
              </button>
            </nav>
            <AnimatePresence mode="wait">
              <motion.div key={vista} className="vista-cuerpo" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={SUAVE}>
                {vista === 'bitacora' && <VistaBitacora cerebro={cerebro} />}
                {vista === 'decisiones' && <VistaDecisiones cerebro={cerebro} />}
                {vista === 'semana' && <VistaSemana cerebro={cerebro} />}
              </motion.div>
            </AnimatePresence>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/* ── Bitácora ───────────────────────────────────────────────────────── */

function useTitulos(cerebro: string) {
  const { data: grafo } = useQuery({ queryKey: ['grafo', cerebro], queryFn: () => api.grafo(cerebro) });
  return useMemo(() => new Map((grafo?.nodos ?? []).map((n) => [n.id, n])), [grafo]);
}

function Sesion({ s, titulos, abrir }: { s: SesionDelDia; titulos: ReturnType<typeof useTitulos>; abrir: (id: string) => void }) {
  const [abierta, setAbierta] = useState(false);
  const fallidas = s.busquedas.filter((b) => !b.resultados).length;
  const cifras: [ReactNode, number, string][] = [
    [<IconoMapa size={13} key="m" />, s.mapas, s.mapas === 1 ? 'mapa cargado' : 'mapas cargados'],
    [<BookOpen size={13} key="l" />, s.leidas.length, s.leidas.length === 1 ? 'leída' : 'leídas'],
    [<PenLine size={13} key="e" />, s.escritas.length, s.escritas.length === 1 ? 'escrita' : 'escritas'],
    [<Search size={13} key="b" />, s.busquedas.length, s.busquedas.length === 1 ? 'búsqueda' : 'búsquedas'],
    [<Sparkles size={13} key="s" />, s.sugeridas.length, s.sugeridas.length === 1 ? 'sugerida' : 'sugeridas'],
  ];
  const chip = (id: string) => {
    const n = titulos.get(id);
    return (
      <button key={id} type="button" className="chip-nota" onClick={() => abrir(id)} style={{ '--punto': n ? COLOR_TIPO[n.tipo] : '#8FB3C7' } as React.CSSProperties}>
        <i />
        {n?.titulo ?? id}
      </button>
    );
  };
  return (
    <li className={`sesion-dia${s.persona ? ' persona' : ''}`}>
      <span className="hora-s">
        {hora(s.inicio)}
        {s.fin !== s.inicio && <small>{hora(s.fin)}</small>}
      </span>
      <div className="tarjeta-s">
        <button type="button" className="cab-s" onClick={() => setAbierta(!abierta)} aria-expanded={abierta}>
          <i className="quien">{s.persona ? <User size={14} /> : <Bot size={14} />}</i>
          <b>{s.persona ? 'Tú, desde Orbis' : `Agente en ${s.proyecto ?? 'un proyecto'}`}</b>
          {s.tokens > 0 && <em>{miles(s.tokens)} tokens</em>}
        </button>
        <div className="cifras-s">
          {cifras
            .filter(([, n]) => n > 0)
            .map(([icono, n, que]) => (
              <span key={que}>
                {icono} {n} {que}
              </span>
            ))}
          {fallidas > 0 && (
            <span className="falla">
              <SearchX size={13} /> {fallidas} sin resultado
            </span>
          )}
          {s.cambiadas.length > 0 && <span>{s.cambiadas.length} cambios de estado</span>}
        </div>
        <AnimatePresence initial={false}>
          {abierta && (
            <motion.div className="detalle-s" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={SUAVE}>
              {s.escritas.length > 0 && <p>Escribió {s.escritas.map(chip)}</p>}
              {s.leidas.length > 0 && <p>Leyó {s.leidas.map(chip)}</p>}
              {s.sugeridas.length > 0 && <p>Le sugerí {s.sugeridas.map(chip)}</p>}
              {s.busquedas.length > 0 && (
                <p>
                  Buscó{' '}
                  {s.busquedas.map((b, k) => (
                    <span key={k} className={`busqueda${b.resultados ? '' : ' falla'}`}>
                      «{b.consulta}»<small>{b.resultados}</small>
                    </span>
                  ))}
                </p>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </li>
  );
}

function VistaBitacora({ cerebro }: { cerebro: string }) {
  const cliente = useQueryClient();
  const { avisar, marcarPropio } = useApp();
  const abrir = useAbrirNota();
  const titulos = useTitulos(cerebro);
  const [fecha, setFecha] = useState(hoyLocal);
  const { data, isLoading } = useQuery({ queryKey: ['bitacora', cerebro, fecha], queryFn: () => api.bitacora(cerebro, fecha), placeholderData: (p) => p });
  const [texto, setTexto] = useState('');
  const [tocado, setTocado] = useState(false);
  useEffect(() => {
    diario.sucio = tocado && texto.trim().length > 0;
    return () => {
      diario.sucio = false;
    };
  }, [tocado, texto]);
  const [guardando, setGuardando] = useState(false);
  const [todasNotas, setTodasNotas] = useState(false);
  useEffect(() => setTodasNotas(false), [fecha]);
  useEffect(() => {
    if (data?.fecha === fecha && !tocado) setTexto(data.diario?.contenido.replace(/\n\n\(Anotado en el diario del [\d-]+\.\)$/, '') ?? '');
  }, [data, fecha, tocado]);

  const guardar = async () => {
    if (!texto.trim() || guardando) return;
    setGuardando(true);
    try {
      marcarPropio();
      await api.diario(cerebro, fecha, texto);
      setTocado(false);
      avisar('Diario guardado');
      for (const clave of ['bitacora', 'grafo', 'resumen']) void cliente.invalidateQueries({ queryKey: [clave] });
    } catch (e) {
      avisar(e instanceof Error ? e.message : String(e));
    } finally {
      setGuardando(false);
    }
  };

  const cambiarDia = async (dia: string) => {
    if (tocado && !(await confirmar({ titulo: '¿Cambiar de día sin guardar?', texto: 'Lo que escribiste en el diario de este día se pierde.', si: 'Cambiar y perderlo', no: 'Quedarme', destructivo: true }))) return;
    setTocado(false);
    setFecha(dia);
  };

  const hoy = hoyLocal();
  const conAlgo = new Set(data?.dias ?? []);
  const tira = Array.from({ length: 21 }, (_, k) => correr(hoy, k - 20));
  const agentes = (data?.sesiones ?? []).filter((s) => !s.persona);
  return (
    <div className="bitacora">
      <header className="cab-vista">
        <div>
          <p className="sobre">{fecha === hoy ? 'Hoy' : fecha === correr(hoy, -1) ? 'Ayer' : fechaCorta(fecha)}</p>
          <h2>{largo(fecha)}</h2>
        </div>
        <div className="navegar-dia">
          <button type="button" className="redondo" onClick={() => void cambiarDia(correr(fecha, -1))} aria-label="Día anterior">
            <ChevronLeft size={18} />
          </button>
          <ol className="tira">
            {tira.map((d) => (
              <li key={d}>
                <button type="button" className={`${d === fecha ? 'aqui' : ''}${conAlgo.has(d) ? ' algo' : ''}`} onClick={() => void cambiarDia(d)} title={largo(d)}>
                  <small>{comoFecha(d).toLocaleDateString('es', { weekday: 'narrow' })}</small>
                  {comoFecha(d).getDate()}
                </button>
              </li>
            ))}
          </ol>
          <button type="button" className="redondo" disabled={fecha >= hoy} onClick={() => void cambiarDia(correr(fecha, 1))} aria-label="Día siguiente">
            <ChevronRight size={18} />
          </button>
        </div>
      </header>
      <div className="bitacora-cuerpo">
        <section className="diario">
          <h3>
            <PenLine size={16} /> Tu diario
          </h3>
          <textarea
            value={texto}
            placeholder={'¿Qué hiciste, qué decidiste, qué quedó pendiente?\n\nSe guarda como una nota del cerebro, enlazable con [[id]].'}
            onChange={(e) => {
              setTexto(e.target.value);
              setTocado(true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                void guardar();
              }
              // con cambios sin guardar, Esc solo suelta el texto: no cierra la bitácora
              if (e.key === 'Escape' && tocado) {
                e.stopPropagation();
                e.currentTarget.blur();
              }
            }}
          />
          <div className="pie-diario">
            <span>{tocado ? 'Sin guardar' : data?.diario ? `Guardado · ${fechaCorta(data.diario.actualizado)}` : 'Aún no escribes nada este día'}</span>
            {data?.diario && (
              <button type="button" className="boton" onClick={() => abrir(data.diario?.id as string)}>
                <Eye size={14} /> Verla
              </button>
            )}
            <button type="button" className="boton fuerte" disabled={!tocado || !texto.trim() || guardando} onClick={() => void guardar()}>
              {guardando ? <LoaderCircle size={15} className="gira-e" /> : <Save size={15} />} Guardar
            </button>
          </div>
        </section>
        <section className="dia-agentes">
          <h3>
            <Bot size={16} /> Lo que pasó en el cerebro <span>{agentes.length ? `${agentes.length} ${agentes.length === 1 ? 'sesión' : 'sesiones'}` : ''}</span>
          </h3>
          {isLoading && !data ? (
            <p className="vacio-e">Leyendo el día…</p>
          ) : data?.sesiones.length ? (
            <ol className="sesiones-dia">
              {data.sesiones.map((s) => (
                <Sesion key={s.id} s={s} titulos={titulos} abrir={abrir} />
              ))}
            </ol>
          ) : (
            <p className="vacio-e">Ningún agente usó el cerebro este día.</p>
          )}
          {data && data.notas.length > 0 && (
            <>
              <h3 className="sub">
                <BookOpen size={16} /> Notas de este día <span>{data.notas.length}</span>
              </h3>
              <ul className="notas-dia">
                {(todasNotas ? data.notas : data.notas.slice(0, 30)).map((n) => (
                  <li key={n.id}>
                    <button type="button" onClick={() => abrir(n.id)} style={{ '--punto': COLOR_TIPO[n.tipo] } as React.CSSProperties}>
                      <i />
                      <b>{n.titulo}</b>
                      <span>{n.descripcion}</span>
                      <em className={n.estado}>{n.nueva ? 'nueva' : 'actualizada'}</em>
                      {n.origen === 'agente' ? <Bot size={13} aria-label="la escribió un agente" /> : n.origen === 'persona' ? <User size={13} aria-label="la escribiste tú" /> : null}
                    </button>
                  </li>
                ))}
              </ul>
              {data.notas.length > 30 && !todasNotas && (
                <button type="button" className="mas" onClick={() => setTodasNotas(true)}>
                  Ver las {data.notas.length - 30} que faltan
                </button>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}

/* ── Decisiones ─────────────────────────────────────────────────────── */

function VistaDecisiones({ cerebro }: { cerebro: string }) {
  const abrir = useAbrirNota();
  const { data = [], isLoading } = useQuery({ queryKey: ['decisiones', cerebro], queryFn: () => api.decisiones(cerebro) });
  const [retiradas, setRetiradas] = useState(false);
  const [filtro, setFiltro] = useState('');
  const titulos = useTitulos(cerebro);
  const q = filtro.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const visibles = data.filter((d) => (retiradas || d.estado !== 'obsoleta') && (!q || `${d.titulo} ${d.descripcion} ${d.tema ?? ''}`.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().includes(q)));
  const meses = new Map<string, Decision[]>();
  for (const d of visibles) {
    const clave = d.fecha.slice(0, 7);
    meses.set(clave, [...(meses.get(clave) ?? []), d]);
  }
  const nRetiradas = data.filter((d) => d.estado === 'obsoleta').length;
  const nChoques = data.filter((d) => d.estado !== 'obsoleta' && (d.contradice.length || d.contradichaPor.length)).length;
  const rel = (ids: string[], etiqueta: string, clase: string) =>
    ids.length > 0 && (
      <span className={`rel ${clase}`}>
        {etiqueta}{' '}
        {ids.map((id) => (
          <button key={id} type="button" onClick={() => abrir(id)}>
            {titulos.get(id)?.titulo ?? id}
          </button>
        ))}
      </span>
    );
  return (
    <div className="decisiones">
      <header className="cab-vista">
        <div>
          <p className="sobre">Línea de tiempo</p>
          <h2>Qué se decidió y qué lo reemplazó</h2>
          <p className="bajada">
            {data.length - nRetiradas} {data.length - nRetiradas === 1 ? 'vigente' : 'vigentes'}
            {nRetiradas ? ` · ${nRetiradas} ${nRetiradas === 1 ? 'retirada' : 'retiradas'}` : ''}
            {nChoques ? ` · ${nChoques} en conflicto` : ''}
          </p>
        </div>
        <div className="filtros-d">
          <label className="buscar-d">
            <Search size={15} />
            <input value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder="Filtrar decisiones" />
          </label>
          {nRetiradas > 0 && (
            <button type="button" className={`boton${retiradas ? ' activo' : ''}`} onClick={() => setRetiradas(!retiradas)}>
              {retiradas ? 'Ocultar retiradas' : nRetiradas === 1 ? 'Ver la retirada' : `Ver las ${nRetiradas} retiradas`}
            </button>
          )}
        </div>
      </header>
      {isLoading ? (
        <p className="vacio-e">Ordenando decisiones…</p>
      ) : visibles.length === 0 ? (
        <p className="vacio-e">{data.length ? 'Ninguna decisión coincide.' : 'Este cerebro todavía no tiene decisiones.'}</p>
      ) : (
        <div className="linea">
          {[...meses].map(([mes, ds]) => (
            <section key={mes} className="mes">
              <h3>{comoFecha(`${mes}-01`).toLocaleDateString('es', { month: 'long' }).replace(/^./, (l) => l.toUpperCase())} <small>{mes.slice(0, 4)}</small></h3>
              <ol>
                {ds.map((d, k) => (
                  <motion.li key={d.id} className={`decision ${d.estado}${d.contradice.length || d.contradichaPor.length ? ' choque' : ''}`} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ ...SUAVE, delay: Math.min(k * 0.03, 0.4) }}>
                    <span className="punto-d" />
                    <div>
                      <p className="meta-d">
                        {fechaCorta(d.fecha)}
                        {d.tema && <em>{d.tema.replace(/-/g, ' ')}</em>}
                        {d.estado === 'reciente' && <em className="reciente">sin revisar</em>}
                        {d.estado === 'obsoleta' && <em className="obsoleta">retirada</em>}
                        {d.vencida && <em className="vencida">vencida</em>}
                      </p>
                      <button type="button" className="titulo-d" onClick={() => abrir(d.id)}>
                        {d.titulo}
                      </button>
                      <p className="desc-d">{d.descripcion}</p>
                      <div className="rels">
                        {rel(d.reemplaza, 'Reemplaza a', 'reemplaza')}
                        {rel(d.reemplazadaPor, 'Reemplazada por', 'reemplazada')}
                        {rel(d.contradice, 'Choca con', 'contradice')}
                        {rel(d.contradichaPor, 'Contradicha por', 'contradice')}
                        {rel(d.dependeDe, 'Depende de', 'depende')}
                      </div>
                    </div>
                  </motion.li>
                ))}
              </ol>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

/* ── Semana ─────────────────────────────────────────────────────────── */

function Lista({ notas, abrir, vacio, max = 8 }: { notas: FichaCorta[]; abrir: (id: string) => void; vacio: string; max?: number }) {
  const [todas, setTodas] = useState(false);
  if (!notas.length) return <p className="vacio-t">{vacio}</p>;
  return (
    <>
      <ul className="fichas">
        {(todas ? notas : notas.slice(0, max)).map((n) => (
          <li key={n.id}>
            <button type="button" onClick={() => abrir(n.id)} style={{ '--punto': COLOR_TIPO[n.tipo] } as React.CSSProperties}>
              <i />
              <b>{n.titulo}</b>
              <span>{n.motivo ?? n.descripcion}</span>
              <small>
                {SINGULAR_TIPO[n.tipo]} · {n.actualizado === hoyLocal() ? 'hoy' : n.actualizado === correr(hoyLocal(), -1) ? 'ayer' : fechaCorta(n.actualizado)}
                {n.estado === 'reciente' ? ' · sin revisar' : ''}
              </small>
            </button>
          </li>
        ))}
      </ul>
      {notas.length > max && !todas && (
        <button type="button" className="mas" onClick={() => setTodas(true)}>
          Ver las {notas.length - max} que faltan
        </button>
      )}
    </>
  );
}

function Tarjeta({ titulo, icono, cifra, clase = '', children }: { titulo: string; icono: ReactNode; cifra?: number; clase?: string; children: ReactNode }) {
  return (
    <section className={`tarjeta-semana ${clase}`}>
      <h3>
        {icono} {titulo} {cifra !== undefined && <span>{cifra}</span>}
      </h3>
      {children}
    </section>
  );
}

function VistaSemana({ cerebro }: { cerebro: string }) {
  const abrir = useAbrirNota();
  const { setRevisando, abrirVista, editar } = useApp();
  const { data: r } = useQuery({ queryKey: ['resumen', cerebro], queryFn: () => api.resumen(cerebro) });
  if (!r) return <p className="vacio-e">Armando el resumen…</p>;
  const cifras: [number, string][] = [
    [r.uso.sesiones, r.uso.sesiones === 1 ? 'sesión de agentes' : 'sesiones de agentes'],
    [r.uso.lecturas, r.uso.lecturas === 1 ? 'lectura' : 'lecturas'],
    [r.uso.busquedas, r.uso.busquedas === 1 ? 'búsqueda' : 'búsquedas'],
    [r.uso.sugeridas, r.uso.sugeridas === 1 ? 'nota sugerida' : 'notas sugeridas'],
    [r.uso.tokens, 'tokens servidos'],
  ];
  return (
    <div className="semana">
      <header className="cab-vista">
        <div>
          <p className="sobre">
            Del {fechaCorta(r.desde)} al {fechaCorta(r.hasta)}
          </p>
          <h2>Tu semana en {cerebro}</h2>
        </div>
        <dl className="cifras-semana">
          {cifras.map(([n, que]) => (
            <div key={que}>
              <dt>{miles(n)}</dt>
              <dd>{que}</dd>
            </div>
          ))}
        </dl>
      </header>
      <div className="rejilla-semana">
        <Tarjeta titulo="Lo que aprendieron tus agentes" icono={<Bot size={16} />} cifra={r.aprendido.length} clase="ancha">
          <Lista notas={r.aprendido} abrir={abrir} vacio="Ningún agente escribió esta semana." />
        </Tarjeta>
        <Tarjeta titulo="Esperan tu revisión" icono={<Eye size={16} />} cifra={r.sinRevisar.length} clase={r.sinRevisar.length ? 'atencion' : ''}>
          <Lista notas={r.sinRevisar} abrir={abrir} vacio="Todo está revisado." max={5} />
          {r.sinRevisar.length > 0 && (
            <button
              type="button"
              className="boton fuerte"
              onClick={() => {
                abrirVista(undefined);
                setRevisando(true);
              }}
            >
              Revisarlas ahora
            </button>
          )}
        </Tarjeta>
        <Tarjeta titulo="Choques por decidir" icono={<Swords size={16} />} cifra={r.choques.length} clase={r.choques.length ? 'choque' : ''}>
          {r.choques.length ? (
            <ul className="choques">
              {r.choques.map(({ a, b }) => (
                <li key={`${a.id}-${b.id}`}>
                  <button type="button" onClick={() => abrir(a.id)}>
                    {a.titulo}
                  </button>
                  <span>choca con</span>
                  <button type="button" onClick={() => abrir(b.id)}>
                    {b.titulo}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="vacio-t">Ninguna nota contradice a otra.</p>
          )}
        </Tarjeta>
        <Tarjeta titulo="Por comprobar" icono={<TriangleAlert size={16} />} cifra={r.porComprobar.length} clase={r.porComprobar.length ? 'atencion' : ''}>
          <Lista notas={r.porComprobar} abrir={abrir} vacio="Nada vencido ni marcado." max={5} />
        </Tarjeta>
        <Tarjeta titulo="Lo más leído" icono={<BookOpen size={16} />}>
          {r.uso.masLeidas.length ? (
            <ol className="leidas">
              {r.uso.masLeidas.map((n) => (
                <li key={n.id}>
                  <button type="button" onClick={() => abrir(n.id)}>
                    {n.titulo}
                  </button>
                  <b>{n.veces}</b>
                </li>
              ))}
            </ol>
          ) : (
            <p className="vacio-t">Los agentes no leyeron notas esta semana.</p>
          )}
        </Tarjeta>
        <Tarjeta titulo="Buscaron y no encontraron" icono={<SearchX size={16} />} cifra={r.uso.sinResultado.length}>
          {r.uso.sinResultado.length ? (
            <ul className="faltan">
              {r.uso.sinResultado.map((q) => (
                <li key={q}>
                  <span>«{q}»</span>
                  <button
                    type="button"
                    onClick={() => {
                      abrirVista(undefined);
                      editar({ borrador: { titulo: q.charAt(0).toUpperCase() + q.slice(1) } });
                    }}
                  >
                    Escribirla
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="vacio-t">Todo lo que buscaron, lo encontraron.</p>
          )}
        </Tarjeta>
        <Tarjeta titulo="Lo que escribiste tú" icono={<User size={16} />} cifra={r.tuyas.length}>
          <Lista notas={r.tuyas} abrir={abrir} vacio="Esta semana no escribiste notas." max={5} />
        </Tarjeta>
        {r.revision && (
          <Tarjeta titulo={`Revisión diaria${r.revision.fecha ? ` · ${fechaCorta(r.revision.fecha.slice(0, 10))}` : ''}`} icono={<Sparkles size={16} />} clase="ancha revision">
            {[
              ['Salud', r.revision.verificar],
              ['Por consolidar', r.revision.consolidar],
              ['Lo que sobra', r.revision.podar],
            ]
              .filter(([, t]) => t)
              .map(([que, t]) => (
                <details key={que}>
                  <summary>{que}</summary>
                  <pre>{t}</pre>
                </details>
              ))}
            {r.revision.alias?.length ? (
              <p className="alias-r">
                Alias agregados: {r.revision.alias.join(' · ')}
              </p>
            ) : null}
          </Tarjeta>
        )}
      </div>
    </div>
  );
}
