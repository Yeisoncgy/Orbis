// Diferencia por líneas entre dos textos (subsecuencia común más larga). Basta para notas: unos cientos de líneas.
export type Linea = { tipo: 'igual' | 'quitada' | 'agregada'; texto: string };

export function diferencia(antes: string, despues: string): Linea[] {
  const a = antes.split('\n');
  const b = despues.split('\n');
  // textos enormes: sin tabla cuadrática, se muestra todo como cambiado
  if (a.length * b.length > 400_000) return [...a.map((texto) => ({ tipo: 'quitada' as const, texto })), ...b.map((texto) => ({ tipo: 'agregada' as const, texto }))];
  const t: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  const salida: Linea[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      salida.push({ tipo: 'igual', texto: a[i] });
      i++;
      j++;
    } else if (t[i + 1][j] >= t[i][j + 1]) salida.push({ tipo: 'quitada', texto: a[i++] });
    else salida.push({ tipo: 'agregada', texto: b[j++] });
  }
  while (i < a.length) salida.push({ tipo: 'quitada', texto: a[i++] });
  while (j < b.length) salida.push({ tipo: 'agregada', texto: b[j++] });
  return salida;
}

/** Deja solo los cambios con unas líneas de contexto; el resto se resume en «n líneas iguales». */
export function recortarIguales(lineas: Linea[], contexto = 2): (Linea | { tipo: 'salto'; n: number })[] {
  const cerca = lineas.map((_, k) => lineas.slice(Math.max(0, k - contexto), k + contexto + 1).some((l) => l.tipo !== 'igual'));
  const salida: (Linea | { tipo: 'salto'; n: number })[] = [];
  let saltadas = 0;
  lineas.forEach((l, k) => {
    if (cerca[k]) {
      if (saltadas) salida.push({ tipo: 'salto', n: saltadas });
      saltadas = 0;
      salida.push(l);
    } else saltadas++;
  });
  if (saltadas) salida.push({ tipo: 'salto', n: saltadas });
  return salida;
}
