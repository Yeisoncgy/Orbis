/** En el Mac los atajos van con ⌘ (el código acepta Ctrl y ⌘ en todas partes); en lo demás, con Ctrl */
export const ES_MAC = /Mac|iPhone|iPad/.test(navigator.platform);
export const MOD = ES_MAC ? '⌘' : 'Ctrl';

/**
 * Modo ligero (el de siempre): Orbis es ante todo la memoria de los agentes, y la ventana no debe gastar
 * mientras nadie la mira. Sin vidrio esmerilado, grano, haces de luz ni resplandor, y el tejido solo pinta
 * cuando algo cambia (lo tocas, llega un cambio, un agente lee). Los efectos completos vuelven con
 * `?efectos=completos` en la dirección, y `?efectos=ligeros` los quita otra vez; la elección se recuerda.
 */
const CLAVE_EFECTOS = 'orbis.efectos';
function leerEfectos(): boolean {
  try {
    const pedido = new URLSearchParams(location.search).get('efectos');
    if (pedido === 'completos' || pedido === 'ligeros') localStorage.setItem(CLAVE_EFECTOS, pedido);
    return localStorage.getItem(CLAVE_EFECTOS) !== 'completos';
  } catch {
    return true;
  }
}
export const LIGERO = leerEfectos();
