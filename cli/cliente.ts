// Hablar con el motor de Orbis (el servidor siempre encendido). Si no está, quien llama hace el trabajo por su cuenta.
import { request } from 'node:http';
import { leerConfiguracion } from '../core/src/almacen.ts';

export type Respuesta = { estado: 'ok'; codigo: number; texto: string } | { estado: 'apagado' } | { estado: 'mudo' };

/**
 * Dirección del motor, si hay uno para estos cerebros. Quien trabaja con otra carpeta de cerebros (las pruebas, una
 * copia) no debe llegar al motor de verdad.
 */
export function direccionDelMotor(): string | undefined {
  if (process.env.CEREBRO_MOTOR !== undefined) return process.env.CEREBRO_MOTOR || undefined;
  if (process.env.CEREBRO_RAIZ || process.env.CEREBRO_HOOKS_ESTADO) return undefined;
  const puerto = leerConfiguracion().motor;
  return puerto ? `http://127.0.0.1:${puerto}` : undefined;
}

export function pedirAlMotor(ruta: string, cuerpo: string, esperaMs: number): Promise<Respuesta> {
  const base = direccionDelMotor();
  if (!base) return Promise.resolve({ estado: 'apagado' });
  return new Promise((resolve) => {
    const req = request(
      `${base}${ruta}`,
      { method: 'POST', agent: false, timeout: esperaMs, headers: { 'Content-Type': 'application/json', 'X-Orbis': '1', 'Content-Length': Buffer.byteLength(cuerpo) } },
      (res) => {
        const partes: Buffer[] = [];
        res.on('data', (p: Buffer) => partes.push(p));
        res.on('end', () => resolve({ estado: 'ok', codigo: res.statusCode ?? 500, texto: Buffer.concat(partes).toString('utf8') }));
        res.on('error', () => resolve({ estado: 'mudo' }));
      },
    );
    req.on('timeout', () => {
      resolve({ estado: 'mudo' });
      req.destroy();
    });
    req.on('error', (e: NodeJS.ErrnoException) => resolve({ estado: e.code === 'ECONNREFUSED' ? 'apagado' : 'mudo' }));
    req.end(cuerpo);
  });
}
