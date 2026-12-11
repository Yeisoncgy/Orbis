import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { CornerDownLeft, Feather, LoaderCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, type CerebroApi } from '../lib/api.ts';
import { useApp } from '../lib/estado.ts';
import { MOD } from '../lib/plataforma.ts';
import { MUELLE } from './comun.tsx';

/** Una idea en dos segundos: se escribe, Ctrl+Enter, y queda sin revisar para ordenarla después */
export function Captura({ cerebros, cerebro }: { cerebros: CerebroApi[]; cerebro: string }) {
  const { capturando, setCapturando } = useApp();
  const cerrar = () => {
    // una tecla que llegue durante la animación de salida no debe caer en el texto que se va
    (document.activeElement as HTMLElement | null)?.blur();
    setCapturando(false);
  };
  return <AnimatePresence>{capturando && <Tarjeta cerebros={cerebros} cerebro={cerebro} cerrar={cerrar} />}</AnimatePresence>;
}

function Tarjeta({ cerebros, cerebro, cerrar }: { cerebros: CerebroApi[]; cerebro: string; cerrar: () => void }) {
  const cliente = useQueryClient();
  const { avisar, marcarPropio, seleccionar } = useApp();
  const personal = cerebros.find((c) => c.personal)?.nombre;
  const [destino, setDestino] = useState(cerebro);
  const [texto, setTexto] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string>();
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => area.current?.focus(), []);

  const guardar = async () => {
    if (!texto.trim() || guardando) return;
    setGuardando(true);
    setError(undefined);
    try {
      marcarPropio();
      const r = await api.capturar(destino, texto);
      for (const clave of ['grafo', 'revisar', 'cerebros', 'bitacora', 'resumen']) void cliente.invalidateQueries({ queryKey: [clave] });
      avisar(`Guardada en ${destino}, sin revisar`);
      cerrar();
      if (destino === cerebro && r.id) setTimeout(() => seleccionar(r.id), 500);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setGuardando(false);
    }
  };

  const primera = texto.trim().split('\n')[0] ?? '';
  return (
    <motion.div className="velo captura-velo" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={cerrar}>
      <motion.div className="captura vidrio" role="dialog" aria-label="Captura rápida" initial={{ opacity: 0, y: -26, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -16, scale: 0.97 }} transition={MUELLE} onClick={(e) => e.stopPropagation()}>
        <div className="captura-cab">
          <Feather size={16} />
          <span>Captura rápida</span>
          <div className="destinos" role="radiogroup" aria-label="Dónde guardarla">
            {[...new Set([cerebro, personal].filter(Boolean) as string[])].map((n) => (
              <button key={n} type="button" role="radio" aria-checked={destino === n} className={destino === n ? 'aqui' : ''} onClick={() => setDestino(n)}>
                {destino === n && <motion.span layoutId="destino-captura" className="fondo-tipo" transition={MUELLE} />}
                <span>{n}</span>
                {n === personal && <em>personal</em>}
              </button>
            ))}
          </div>
        </div>
        <textarea
          ref={area}
          value={texto}
          placeholder={'¿Qué no quieres olvidar?\nLa primera línea es el título.'}
          onChange={(e) => {
            setTexto(e.target.value);
            setError(undefined);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              void guardar();
            }
            if (e.key === 'Escape') {
              e.stopPropagation();
              cerrar();
            }
          }}
        />
        {error && <p className="error-c">{error}</p>}
        <div className="captura-pie">
          <span>{primera ? <>Se guardará como «{primera.length > 60 ? `${primera.slice(0, 60)}…` : primera}»</> : 'Queda sin revisar: la ordenas después en «Revisar lo nuevo».'}</span>
          <button type="button" className="boton fuerte" disabled={!texto.trim() || guardando} onClick={() => void guardar()}>
            {guardando ? <LoaderCircle size={15} className="gira-e" /> : <CornerDownLeft size={15} />}
            Guardar <kbd>{MOD} ↵</kbd>
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}
