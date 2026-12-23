// El comando `cerebro`. Le pasa la orden al motor encendido, que ya tiene las notas en memoria; si no hay motor, la
// corre aquí mismo con el mismo código.
import { readFileSync } from 'node:fs';
import { ErrorNota } from '../core/src/nota.ts';
import { pedirAlMotor } from './cliente.ts';
import { CON_ENTRADA, ejecutar, FUERA_DEL_MOTOR } from './comandos.ts';

const ESPERA_MS = 30000;
/** Si el motor no contesta, repetir una lectura no hace daño; repetir una escritura podría guardarla dos veces */
const SOLO_LEEN = new Set(['listar', 'mapa', 'buscar', 'leer', 'vecinos', 'verificar', 'consolidar', 'podar', 'comprobar', 'metricas', 'evaluar', 'historial']);

function leerEntrada(): string {
  if (process.stdin.isTTY) return '';
  try {
    return readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

const version = Number(process.versions.node.split('.')[0]);
if (version < 24) {
  process.stderr.write(`Cerebro necesita Node.js 24 o superior y este equipo tiene la ${process.versions.node}. Instala Node 24 LTS y vuelve a intentarlo.\n`);
  process.exit(1);
}

const argv = process.argv.slice(2);
const orden = argv[0] ?? '';
const entrada = CON_ENTRADA.has(orden) ? leerEntrada() : '';

async function estadoDelMotor(): Promise<string> {
  const r = await pedirAlMotor('/agentes/salud', '', 3000);
  if (r.estado === 'ok') return r.texto;
  return r.estado === 'apagado' ? 'El motor no está encendido: las órdenes corren igual, cada una por su cuenta.' : 'El motor no respondió en 3 segundos.';
}

try {
  let salida: string | undefined;
  if (orden === 'motor') salida = await estadoDelMotor();
  else if (orden && !FUERA_DEL_MOTOR.has(orden)) {
    const quien = {
      argv,
      entrada,
      sesion: process.env.CLAUDE_CODE_SESSION_ID,
      cwd: process.env.CLAUDE_PROJECT_DIR ?? process.cwd(),
      origen: process.env.CLAUDECODE ? 'agente' : 'persona',
    };
    const r = await pedirAlMotor('/agentes/orden', JSON.stringify(quien), ESPERA_MS);
    if (r.estado === 'ok' && r.codigo === 200) salida = r.texto;
    else if (r.estado === 'ok' && r.codigo === 422) throw new ErrorNota(r.texto);
    else if (r.estado === 'mudo' && !SOLO_LEEN.has(orden)) {
      throw new ErrorNota(`El motor de Orbis no respondió en ${ESPERA_MS / 1000} s y no se sabe si alcanzó a guardar: míralo con \`leer\` antes de repetir.`);
    }
  }
  salida ??= await ejecutar(argv, entrada);
  process.stdout.write(`${salida}\n`);
} catch (e) {
  process.stderr.write(`${e instanceof ErrorNota ? e.message : `Error interno: ${e instanceof Error ? e.message : String(e)}`}\n`);
  process.exitCode = 1;
}
