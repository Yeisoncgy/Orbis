import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { Bot, Download, History, LoaderCircle, Undo2, User, Wrench, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { api, type NotaApi, type Version } from '../lib/api.ts';
import { diferencia, recortarIguales } from '../lib/diff.ts';
import { useApp } from '../lib/estado.ts';
import { haceCuanto } from '../lib/tiempo.ts';
import { COLOR_TIPO } from '../lib/tipos.ts';
import { contenido, MUELLE } from './comun.tsx';
import { confirmar } from './Confirmacion.tsx';

const AUTOR: Record<Version['autor'], { nombre: string; Icono: typeof Bot }> = {
  agente: { nombre: 'Un agente', Icono: Bot },
  persona: { nombre: 'Tú', Icono: User },
  importacion: { nombre: 'Una importación', Icono: Download },
  sistema: { nombre: 'Orbis', Icono: Wrench },
};

const comoTexto = (n: { titulo: string; descripcion: string; contenido: string }) => `# ${n.titulo}\n> ${n.descripcion}\n\n${n.contenido}`;

export function Historial({ cerebro }: { cerebro: string }) {
  const { historial, verHistorial } = useApp();
  return <AnimatePresence>{historial && <Panel key={historial} cerebro={cerebro} id={historial} cerrar={() => verHistorial(undefined)} />}</AnimatePresence>;
}

function Panel({ cerebro, id, cerrar }: { cerebro: string; id: string; cerrar: () => void }) {
  const cliente = useQueryClient();
  const { avisar, marcarPropio } = useApp();
  const { data: versiones = [], isLoading } = useQuery({ queryKey: ['historial', cerebro, id], queryFn: () => api.historial(cerebro, id) });
  const { data: actual } = useQuery({ queryKey: ['nota', cerebro, id], queryFn: () => api.nota(cerebro, id) });
  const [elegida, setElegida] = useState<string>();
  const hash = elegida ?? versiones[1]?.hash ?? versiones[0]?.hash;
  const { data: vieja } = useQuery({ queryKey: ['version', cerebro, id, hash], queryFn: () => api.version(cerebro, id, hash as string), enabled: !!hash });
  const [modo, setModo] = useState<'cambios' | 'completa'>('cambios');
  const [volviendo, setVolviendo] = useState(false);
  const esActual = hash === versiones[0]?.hash;

  const lineas = useMemo(() => (vieja && actual ? recortarIguales(diferencia(comoTexto(vieja), comoTexto(actual))) : []), [vieja, actual]);
  const html = useMemo(() => (vieja && actual ? contenido({ ...actual, contenido: vieja.contenido } as NotaApi) : ''), [vieja, actual]);
  const sinCambios = lineas.every((l) => l.tipo === 'igual' || l.tipo === 'salto');

  const volver = async () => {
    if (!hash || !(await confirmar({ titulo: '¿Volver a esta versión?', texto: 'La nota queda como estaba entonces. El cambio se agrega al historial: se puede deshacer.', si: 'Volver a esta versión' }))) return;
    setVolviendo(true);
    try {
      marcarPropio();
      await api.restaurar(cerebro, id, hash);
      for (const clave of ['nota', 'historial', 'grafo', 'decisiones', 'resumen', 'bitacora']) void cliente.invalidateQueries({ queryKey: [clave] });
      avisar('Nota devuelta a esa versión');
      setElegida(undefined);
    } catch (e) {
      avisar(e instanceof Error ? e.message : String(e));
    } finally {
      setVolviendo(false);
    }
  };

  return (
    <motion.div className="velo" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={cerrar}>
      <motion.div className="mesa historial vidrio" role="dialog" aria-label="Historial de la nota" initial={{ opacity: 0, y: 30, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 20, scale: 0.98 }} transition={MUELLE} onClick={(e) => e.stopPropagation()}>
        <button type="button" className="cerrar" onClick={cerrar} aria-label="Cerrar">
          <X size={18} />
        </button>
        <header>
          <h2>
            <History size={28} strokeWidth={1.4} /> Historial
          </h2>
          <p>
            {actual ? <b style={{ color: COLOR_TIPO[actual.tipo] }}>{actual.titulo}</b> : id} · {versiones.length} {versiones.length === 1 ? 'versión' : 'versiones'}. Volver atrás agrega un cambio nuevo: nada se pierde.
          </p>
        </header>
        <div className="mesa-cuerpo">
          <ol className="pila versiones">
            {isLoading && <li className="cargando-v">Leyendo el historial…</li>}
            {!isLoading && versiones.length === 0 && <li className="cargando-v">Esta nota no tiene historial: el cerebro no usa git.</li>}
            {versiones.map((v, n) => {
              const { nombre, Icono } = AUTOR[v.autor];
              return (
                <li key={v.hash}>
                  <button type="button" className={v.hash === hash ? 'aqui' : ''} onClick={() => setElegida(v.hash)}>
                    {v.hash === hash && <motion.span layoutId="version" className="marca-p" transition={MUELLE} />}
                    <i className={`autor ${v.autor}`}>
                      <Icono size={13} />
                    </i>
                    <b>
                      {nombre}
                      {n === 0 && <em>actual</em>}
                    </b>
                    <span>
                      {v.mensaje.replace(/^cerebro: /, '').replace(` ${id}`, '')} · {haceCuanto(v.fecha)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
          <div className="comparar">
            <div className="version-cuerpo">
              {vieja ? (
                <>
                  <div className="version-cab">
                    <div className="vistas-e" role="group">
                      <button type="button" className={modo === 'cambios' ? 'aqui' : ''} onClick={() => setModo('cambios')}>
                        Qué cambió hasta hoy
                      </button>
                      <button type="button" className={modo === 'completa' ? 'aqui' : ''} onClick={() => setModo('completa')}>
                        La versión completa
                      </button>
                    </div>
                  </div>
                  {modo === 'cambios' ? (
                    sinCambios ? (
                      <p className="vacio-e">{esActual ? 'Es la versión actual.' : 'El texto es igual al de hoy; cambiaron solo datos de la ficha (estado, fecha o etiquetas).'}</p>
                    ) : (
                      <pre className="dif">
                        {lineas.map((l, k) =>
                          l.tipo === 'salto' ? (
                            <span key={k} className="salto">
                              {l.n} {l.n === 1 ? 'línea igual' : 'líneas iguales'}
                            </span>
                          ) : (
                            <span key={k} className={l.tipo}>
                              {l.texto || ' '}
                            </span>
                          ),
                        )}
                      </pre>
                    )
                  ) : (
                    <article className="hoja sola">
                      <h3>{vieja.titulo}</h3>
                      <p className="resumen-n">{vieja.descripcion}</p>
                      <div className="texto" dangerouslySetInnerHTML={{ __html: html }} />
                    </article>
                  )}
                </>
              ) : (
                <p className="vacio-e">{versiones.length ? 'Cargando la versión…' : ''}</p>
              )}
            </div>
            <footer>
              <button type="button" className="boton fuerte" disabled={esActual || !hash || volviendo} onClick={() => void volver()}>
                {volviendo ? <LoaderCircle size={15} className="gira-e" /> : <Undo2 size={15} />}
                Volver a esta versión
              </button>
              <span>{esActual ? 'Elige una versión anterior para compararla con la de hoy.' : 'En rojo lo que hoy ya no está; en verde lo que se agregó después.'}</span>
            </footer>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}
