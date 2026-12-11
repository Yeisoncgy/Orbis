/**
 * El compás: todo lo que se mueve sin parar fuera del lienzo avanza en el mismo cuadro que el tejido.
 *
 * En el Mac, Chrome recompone la ventana entera (con los paneles de vidrio encima) cada vez que algo
 * cambia, y eso cuesta casi lo mismo se mueva mucho o poco: la marca girando sola gastaba tanto como
 * medio tejido. Por eso lo que importa es cuántos cuadros distintos se piden, no cuánto cambia cada uno.
 *
 * - Lo lento y continuo (los haces de luz del agua, el giro de la marca) no tiene animación propia:
 *   el tejido llama a `alCompas` cada vez que pinta y aquí se mueven dos variables de CSS.
 * - Lo que late solo mientras un agente trabaja (halos, ondas) va en estilos.css a pasos de 100 ms;
 *   `llevarElCompas` alinea su arranque a esa rejilla para que los pasos caigan juntos.
 */
const PULSO = 100;
const quieto = matchMedia('(prefers-reduced-motion: reduce)').matches;
let previo = 0;

export function alCompas(ahora: number): void {
  if (quieto || ahora - previo < PULSO) return;
  previo = ahora;
  // los haces se mecen de un lado a otro en 22 segundos; la marca da una vuelta en 48
  document.querySelector<HTMLElement>('.agua')?.style.setProperty('--rayo', (0.5 - 0.5 * Math.cos((ahora / 22000) * Math.PI)).toFixed(3));
  const giro = (ahora / 48000).toFixed(4);
  for (const signo of document.querySelectorAll<SVGElement>('.signo')) signo.style.setProperty('--giro', giro);
}

export function llevarElCompas(): () => void {
  const alEmpezar = (e: AnimationEvent) => {
    if (!(e.target instanceof Element)) return;
    for (const a of e.target.getAnimations({ subtree: true })) {
      if (!(a instanceof CSSAnimation) || a.animationName !== e.animationName) continue;
      if (a.effect?.getTiming().iterations !== Infinity || typeof a.startTime !== 'number') continue;
      const alineado = Math.floor(a.startTime / PULSO) * PULSO;
      if (alineado !== a.startTime) a.startTime = alineado;
    }
  };
  document.addEventListener('animationstart', alEmpezar, true);
  return () => document.removeEventListener('animationstart', alEmpezar, true);
}
