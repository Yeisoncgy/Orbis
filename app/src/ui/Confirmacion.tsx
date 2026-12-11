import { AnimatePresence, motion } from 'framer-motion';
import { TriangleAlert } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import { MUELLE } from './comun.tsx';

interface Pedido {
  titulo: string;
  texto?: string;
  si: string;
  no?: string;
  /** borra, retira o pierde algo: el botón de aceptar va en rojo */
  destructivo?: boolean;
  responder: (v: boolean) => void;
}

const usePedido = create<{ pedido?: Pedido }>(() => ({}));

/** Pregunta con el diálogo de Orbis en vez del confirm() del navegador. Resuelve true si la persona acepta. */
export function confirmar(p: Omit<Pedido, 'responder'>): Promise<boolean> {
  return new Promise((resolve) => {
    usePedido.getState().pedido?.responder(false);
    usePedido.setState({
      pedido: {
        ...p,
        responder: (v) => {
          usePedido.setState({ pedido: undefined });
          resolve(v);
        },
      },
    });
  });
}

export const hayConfirmacion = () => !!usePedido.getState().pedido;

export function Confirmacion() {
  const pedido = usePedido((s) => s.pedido);
  const caja = useRef<HTMLDivElement>(null);
  const si = useRef<HTMLButtonElement>(null);
  const no = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!pedido) return;
    const antes = document.activeElement as HTMLElement | null;
    requestAnimationFrame(() => si.current?.focus());
    // en fase de captura: ni el editor ni los atajos globales ven estas teclas mientras el diálogo está abierto
    const tecla = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        pedido.responder(false);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopImmediatePropagation();
        // Enter confirma, salvo que el foco esté en «cancelar»
        pedido.responder(document.activeElement !== no.current);
      } else if (e.key === 'Tab') {
        const botones = [...(caja.current?.querySelectorAll<HTMLElement>('button') ?? [])];
        const i = botones.indexOf(document.activeElement as HTMLElement);
        e.preventDefault();
        e.stopImmediatePropagation();
        botones[(i + (e.shiftKey ? -1 : 1) + botones.length) % botones.length]?.focus();
      } else {
        e.stopImmediatePropagation();
      }
    };
    addEventListener('keydown', tecla, true);
    return () => {
      removeEventListener('keydown', tecla, true);
      antes?.focus?.();
    };
  }, [pedido]);

  return (
    <AnimatePresence>
      {pedido && (
        <motion.div className="velo confirmar-velo" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => pedido.responder(false)}>
          <motion.div
            ref={caja}
            className={`confirmar vidrio${pedido.destructivo ? ' destructivo' : ''}`}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirmar-titulo"
            aria-describedby={pedido.texto ? 'confirmar-texto' : undefined}
            initial={{ opacity: 0, y: 16, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.97 }}
            transition={MUELLE}
            onClick={(e) => e.stopPropagation()}
          >
            {pedido.destructivo && (
              <i className="icono-c" aria-hidden="true">
                <TriangleAlert size={20} />
              </i>
            )}
            <h2 id="confirmar-titulo">{pedido.titulo}</h2>
            {pedido.texto && <p id="confirmar-texto">{pedido.texto}</p>}
            <div className="botones-c">
              <button ref={no} type="button" className="boton" onClick={() => pedido.responder(false)}>
                {pedido.no ?? 'Cancelar'}
              </button>
              <button ref={si} type="button" className={`boton ${pedido.destructivo ? 'peligro' : 'fuerte'}`} onClick={() => pedido.responder(true)}>
                {pedido.si}
                <kbd>↵</kbd>
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
