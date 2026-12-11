// Dónde está el cursor de un textarea, en píxeles relativos a su caja: un div espejo con los mismos estilos
// recibe el texto hasta el cursor y un marcador; la posición del marcador es la del cursor.
const COPIAR = [
  'boxSizing', 'width', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
  'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'fontStyle', 'fontVariant', 'fontWeight',
  'fontStretch', 'fontSize', 'lineHeight', 'fontFamily', 'textAlign', 'textTransform', 'textIndent',
  'letterSpacing', 'wordSpacing', 'tabSize', 'whiteSpace', 'wordBreak', 'overflowWrap',
] as const;

export function posicionDelCursor(area: HTMLTextAreaElement, pos: number): { x: number; y: number; alto: number } {
  const espejo = document.createElement('div');
  const estilo = getComputedStyle(area);
  for (const p of COPIAR) espejo.style[p] = estilo[p];
  Object.assign(espejo.style, { position: 'absolute', visibility: 'hidden', top: '0', left: '-9999px', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', overflow: 'hidden', height: 'auto' });
  espejo.textContent = area.value.slice(0, pos);
  const marca = document.createElement('span');
  marca.textContent = area.value.slice(pos) || '.';
  espejo.appendChild(marca);
  document.body.appendChild(espejo);
  const alto = parseFloat(estilo.lineHeight) || parseFloat(estilo.fontSize) * 1.5;
  const r = { x: marca.offsetLeft - area.scrollLeft, y: marca.offsetTop - area.scrollTop, alto };
  espejo.remove();
  return r;
}
