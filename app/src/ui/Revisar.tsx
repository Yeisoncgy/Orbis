import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { Archive, Check, GitMerge, LoaderCircle, Pencil, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api.ts';
import { useApp } from '../lib/estado.ts';
import { fechaCorta } from '../lib/tiempo.ts';
import { COLOR_TIPO, SINGULAR_TIPO } from '../lib/tipos.ts';
import type { Estado } from '../../../core/src/tipos.ts';
import { contenido, MUELLE } from './comun.tsx';

const MOTIVO = { choque: 'dice lo contrario que otra', repetida: 'parece la misma que otra', reemplazada: 'otra la reemplaza', vencida: 'ya venció' } as const;

function Hoja({ cerebro, id, rotulo }: { cerebro: string; id: string; rotulo: string }) {
  const { data: nota } = useQuery({ queryKey: ['nota', cerebro, id], queryFn: () => api.nota(cerebro, id) });
  const html = useMemo(() => (nota ? contenido(nota) : ''), [nota]);
  return (
    <motion.article className="hoja" style={{ '--punto': nota ? COLOR_TIPO[nota.tipo] : '#7CFFE1' } as React.CSSProperties} initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={MUELLE}>
      <p className="clase">
        <i style={{ background: 'var(--punto)', color: 'var(--punto)' }} />
        {rotulo}
        {nota ? ` · ${SINGULAR_TIPO[nota.tipo]}` : ''}
      </p>
      {nota && (
        <>
          <h3>{nota.titulo}</h3>
          <p className="resumen-n">{nota.descripcion}</p>
          <p className="dato">
            {`Actualizada el ${fechaCorta(nota.actualizado)} · ${nota.lecturas} lecturas`}
          </p>
          <div className="texto" dangerouslySetInnerHTML={{ __html: html }} />
        </>
      )}
    </motion.article>
  );
}

/**
 * La mesa de decisiones: notas que se contradicen, repetidas, reemplazadas que siguen vivas y vencidas.
 * Cada decisión se aplica al instante, con las mismas reglas que usan los agentes y un cambio en el historial.
 */
export function Revisar({ cerebro }: { cerebro: string }) {
  const { revisando, setRevisando, seleccionar, editar, avisar, marcarPropio } = useApp();
  const cliente = useQueryClient();
  const { data: pendientes = [] } = useQuery({ queryKey: ['revisar', cerebro], queryFn: () => api.revisar(cerebro), enabled: revisando });
  const [i, setI] = useState(0);
  const [ocupado, setOcupado] = useState<string>();
  const actual = pendientes[Math.min(i, pendientes.length - 1)];
  const otra = actual?.parecidas[0];

  const decidir = async (estado: Estado, texto: string, fusionadaEn?: string, id = actual?.id) => {
    if (!id || ocupado) return;
    setOcupado(estado);
    try {
      marcarPropio();
      await api.estado(cerebro, [id], estado, fusionadaEn);
      for (const clave of ['revisar', 'grafo', 'cerebros', 'nota', 'salud', 'resumen', 'decisiones']) await cliente.invalidateQueries({ queryKey: [clave] });
      avisar(texto);
      setI((n) => Math.min(n, Math.max(pendientes.length - 2, 0)));
    } catch (e) {
      avisar(e instanceof Error ? e.message : String(e));
    } finally {
      setOcupado(undefined);
    }
  };

  const choque = actual?.motivo === 'choque' && otra;
  // entre dos que se contradicen, quedarse con una es retirar la otra
  const dejar = () => (choque ? decidir('obsoleta', 'Vale esta: la otra quedó retirada', undefined, otra.id) : decidir('consolidada', 'Se queda: confirmada hoy'));
  const retirar = () => decidir('obsoleta', choque ? 'Vale la otra: esta quedó retirada' : 'Retirada: queda en el historial', actual?.motivo === 'repetida' ? otra?.id : undefined);

  useEffect(() => {
    if (!revisando) return;
    const tecla = (e: KeyboardEvent) => {
      if (/^(INPUT|TEXTAREA)$/.test((e.target as HTMLElement).tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'j' || e.key === 'ArrowDown') setI((n) => Math.min(n + 1, pendientes.length - 1));
      if (e.key === 'k' || e.key === 'ArrowUp') setI((n) => Math.max(n - 1, 0));
      if (e.key === 'a') void dejar();
      if (e.key === 'x') void retirar();
    };
    addEventListener('keydown', tecla);
    return () => removeEventListener('keydown', tecla);
  });

  return (
    <AnimatePresence>
      {revisando && (
        <motion.div className="velo mesa-velo" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setRevisando(false)}>
          <motion.div className="mesa vidrio" role="dialog" aria-label="Por decidir" initial={{ opacity: 0, y: 30, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 20, scale: 0.98 }} transition={MUELLE} onClick={(e) => e.stopPropagation()}>
            <button type="button" className="cerrar" onClick={() => setRevisando(false)} aria-label="Cerrar">
              <X size={18} />
            </button>
            <header>
              <h2>Por decidir</h2>
              <p>{pendientes.length === 0 ? 'No hay nada pendiente.' : 'Solo lo que un agente no puede resolver solo: notas que dicen lo contrario, que se repiten o que vencieron. Lo demás se comprueba solo al leerlo.'}</p>
            </header>
            {pendientes.length === 0 ? (
              <div className="mesa-vacia">
                <div className="orbe-ok" />
                <h3>Nada por decidir</h3>
                <p>Si dos notas se contradicen o se repiten, aparecerán aquí juntas.</p>
              </div>
            ) : (
              <div className="mesa-cuerpo">
                <ol className="pila">
                  {pendientes.map((p, n) => (
                    <li key={p.id}>
                      <button type="button" className={n === i ? 'aqui' : ''} onClick={() => setI(n)}>
                        {n === i && <motion.span layoutId="pendiente" className="marca-p" transition={MUELLE} />}
                        <i style={{ background: COLOR_TIPO[p.tipo], color: COLOR_TIPO[p.tipo] }} />
                        <b>{p.titulo}</b>
                        <span>{MOTIVO[p.motivo]}</span>
                      </button>
                    </li>
                  ))}
                </ol>
                {actual && (
                  <div className="comparar">
                    <div className={`hojas${otra ? '' : ' una'}`} key={actual.id}>
                      <Hoja cerebro={cerebro} id={actual.id} rotulo={actual.motivo === 'choque' ? 'Una dice' : actual.motivo === 'vencida' ? 'Venció' : 'La más vieja'} />
                      {otra && (
                        <>
                          <div className="parecido" aria-hidden="true">
                            <b>{Math.round(otra.cuanto * 100)}%</b>
                            <span>parecidas</span>
                          </div>
                          <Hoja cerebro={cerebro} id={otra.id} rotulo={actual.motivo === 'choque' ? 'La otra dice' : 'La más nueva'} />
                        </>
                      )}
                    </div>
                    <footer>
                      <button type="button" className="boton fuerte" disabled={!!ocupado} onClick={() => void dejar()}>
                        {ocupado === 'consolidada' ? <LoaderCircle size={15} className="gira-e" /> : <Check size={15} />} {choque ? 'Vale esta' : actual.motivo === 'repetida' ? 'Son distintas' : 'Dejarla'} <kbd>A</kbd>
                      </button>
                      {otra && (
                        <button
                          type="button"
                          className="boton"
                          disabled={!!ocupado}
                          title="Abre la otra nota con lo nuevo agregado al final; al guardar, esta queda fundida en ella"
                          onClick={async () => {
                            const nueva = await api.nota(cerebro, actual.id);
                            // un [[enlace]] a la nota destino sería un enlace a sí misma: queda como texto
                            const propio = new RegExp(`\\[\\[(?:${otra.id}|${otra.titulo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?:#[^\\]|]*)?(?:\\|([^\\]]*))?\\]\\]`, 'gi');
                            const texto = nueva.contenido.replace(propio, (_, alias?: string) => alias ?? otra.titulo);
                            setRevisando(false);
                            editar({ id: otra.id, fusionar: actual.id, borrador: { contenido: `---\n\n**Lo nuevo de «${nueva.titulo}»** (intégralo arriba y borra lo que sobre):\n\n${texto}` } });
                          }}
                        >
                          <GitMerge size={15} /> Fundir en la otra
                        </button>
                      )}
                      <button
                        type="button"
                        className="boton"
                        disabled={!!ocupado}
                        onClick={() => {
                          setRevisando(false);
                          editar({ id: actual.id });
                        }}
                      >
                        <Pencil size={15} /> Corregir
                      </button>
                      <button type="button" className="boton descartar" disabled={!!ocupado} onClick={() => void retirar()}>
                        {ocupado === 'obsoleta' ? <LoaderCircle size={15} className="gira-e" /> : <Archive size={15} />} {choque ? 'Vale la otra' : 'Retirarla'} <kbd>X</kbd>
                      </button>
                      <button
                        type="button"
                        className="boton"
                        onClick={() => {
                          setRevisando(false);
                          seleccionar(actual.id);
                        }}
                      >
                        Verla en el tejido
                      </button>
                      <span>J y K pasan de nota. Todo queda en el historial: se puede deshacer.</span>
                    </footer>
                  </div>
                )}
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
