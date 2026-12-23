// El motor siempre encendido: atiende órdenes, herramientas y avisos, no deja entrar a una página web, guarda todo antes
// de apagarse, y si no está, los programas livianos hacen el trabajo igual.
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PUERTO = 5500 + Math.floor(Math.random() * 300);
const BASE = `http://127.0.0.1:${PUERTO}`;
const tmp = (p: string) => mkdtempSync(join(tmpdir(), p));
const { CLAUDECODE: _, CLAUDE_CODE_SESSION_ID: __, CLAUDE_PROJECT_DIR: ___, ...ambiente } = process.env;
const env: Record<string, string | undefined> = {
  ...ambiente,
  CEREBRO_RAIZ: tmp('cerebro-motor-'),
  CEREBRO_RESPALDO: tmp('cerebro-motor-respaldo-'),
  CEREBRO_HOOKS_ESTADO: tmp('cerebro-motor-estado-'),
  CEREBRO_ERRORES: join(tmp('cerebro-motor-errores-'), 'errores.log'),
  CEREBRO_PUERTO: String(PUERTO),
};
const cli = (args: string[], entrada = '', extra: Record<string, string> = {}) => {
  const r = spawnSync(process.execPath, [join(REPO, 'cli', 'cerebro.ts'), ...args], { env: { ...env, ...extra }, input: entrada, encoding: 'utf8' });
  return { salida: r.stdout, error: r.stderr, codigo: r.status };
};
const nota = (titulo: string, contenido = 'Contenido con su explicación y su porqué, para la prueba.') => `---\ntitulo: ${titulo}\ntipo: decision\ndescripcion: Sobre ${titulo}\n---\n${contenido}\n`;

let motor: ChildProcess;
async function encender(): Promise<void> {
  motor = spawn(process.execPath, [join(REPO, 'servidor', 'servidor.ts')], { env: env as NodeJS.ProcessEnv, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${BASE}/api/salud`).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('el motor no arrancó');
}
const apagar = () => new Promise<void>((listo) => { motor.on('close', () => listo()); motor.kill('SIGTERM'); });
const orden = (argv: string[], entrada = '', sesion = 'motor-01') =>
  fetch(`${BASE}/agentes/orden`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Orbis': '1' }, body: JSON.stringify({ argv, entrada, sesion, cwd: '/tmp/x', origen: 'agente' }) });

before(async () => {
  assert.equal(cli(['crear', 'demo', 'Cerebro del motor de prueba']).codigo, 0);
  await encender();
});
after(() => motor?.kill('SIGKILL'));

test('una orden por el motor da lo mismo que el programa, y sus errores vuelven con su explicación', async () => {
  const r = await orden(['escribir', 'demo'], nota('La primera decisión'));
  assert.equal(r.status, 200);
  assert.match(await r.text(), /Creada \[la-primera-decision\]/);
  assert.equal((await (await orden(['leer', 'demo', 'la-primera-decision'])).text()).trim(), cli(['leer', 'demo', 'la-primera-decision']).salida.trim());
  const mala = await orden(['leer', 'no-existe', 'x']);
  assert.equal(mala.status, 422);
  assert.match(await mala.text(), /No existe el cerebro "no-existe"/);
  assert.equal((await orden(['revision'])).status, 409, 'los trabajos largos no ocupan el motor');
});

test('una página web no puede usar la puerta de los agentes', async () => {
  const cuerpo = JSON.stringify({ argv: ['listar'], entrada: '', cwd: '/', origen: 'agente' });
  const probar = async (headers: Record<string, string>) => (await fetch(`${BASE}/agentes/orden`, { method: 'POST', headers, body: cuerpo })).status;
  assert.equal(await probar({ 'Content-Type': 'text/plain' }), 403, 'lo único que un formulario puede mandar sin permiso');
  assert.equal(await probar({ 'Content-Type': 'application/json', Origin: 'http://sitio-malo.example' }), 403);
  assert.equal(await probar({ 'Content-Type': 'application/json', 'X-Orbis': '1', 'Sec-Fetch-Site': 'cross-site' }), 403);
  const permiso = await fetch(`${BASE}/agentes/orden`, { method: 'OPTIONS', headers: { Origin: 'http://sitio-malo.example', 'Access-Control-Request-Headers': 'x-orbis' } });
  assert.equal(permiso.headers.get('access-control-allow-origin'), null);
});

test('las herramientas usan el cerebro del proyecto desde donde se llama', async () => {
  const proyecto = tmp('proyecto-motor-');
  writeFileSync(join(proyecto, 'CLAUDE.md'), 'Cerebro: demo\n');
  const mcp = async (method: string, params: unknown) => {
    const r = await fetch(`${BASE}/agentes/mcp?cwd=${encodeURIComponent(proyecto)}&sesion=mcp-0001`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 7, method, params }) });
    return JSON.parse(await r.text()) as { id: number; result: { content: { text: string }[] } };
  };
  const r = await mcp('tools/call', { name: 'buscar', arguments: { consulta: 'primera decisión' } });
  assert.equal(r.id, 7);
  assert.match(r.result.content[0].text, /\[la-primera-decision\]/);
  const aviso = await fetch(`${BASE}/agentes/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"jsonrpc":"2.0","method":"notifications/initialized"}' });
  assert.equal(await aviso.text(), '', 'una notificación no lleva respuesta');
});

test('veinte sesiones guardando a la vez: están todas, y al apagarse quedan en el historial', async () => {
  const NOMBRES = 'faro luna puente reloj tinta mesa campana nube tren cascada volcán desierto bosque espejo brújula ancla vela trigo cobre nieve'.split(' ');
  const inicio = Date.now();
  const r = await Promise.all(NOMBRES.map((n, i) => orden(['escribir', 'demo'], nota(`Acuerdo del ${n}`), `sesion${i}`)));
  assert.deepEqual([...new Set(r.map((x) => x.status))], [200]);
  assert.ok(Date.now() - inicio < 4000, `tardó ${Date.now() - inicio} ms`);
  await apagar();
  const dir = join(env.CEREBRO_RAIZ as string, 'demo');
  assert.equal(spawnSync('git', ['-C', dir, 'status', '--porcelain'], { encoding: 'utf8' }).stdout, '');
  const historia = spawnSync('git', ['-C', dir, 'log', '--format=%s'], { encoding: 'utf8' }).stdout;
  for (const n of ['faro', 'nieve', 'volcan']) assert.match(historia, new RegExp(`agrega acuerdo-del-${n}`));
  assert.match(readFileSync(join(dir, 'MAPA.md'), 'utf8'), /acuerdo-del-nieve/);
  assert.ok(existsSync(join(dir, '.indice-3.json')), 'el próximo arranque no vuelve a leer todas las notas');
  await encender();
  assert.match(await (await orden(['buscar', 'demo', 'acuerdo', 'brújula'])).text(), /\[acuerdo-del-brujula\]/);
});

test('si un programa anterior reescribe el mapa a su manera, el motor lo rehace y no se queda dando vueltas', async () => {
  const ruta = join(env.CEREBRO_RAIZ as string, 'demo', 'MAPA.md');
  assert.equal((await orden(['escribir', 'demo'], nota('Antes del mapa ajeno'))).status, 200);
  const cuando = async (listo: () => boolean) => { for (let i = 0; i < 60 && !listo(); i++) await new Promise((r) => setTimeout(r, 100)); return listo(); };
  assert.ok(await cuando(() => readFileSync(ruta, 'utf8').includes('antes-del-mapa-ajeno')));
  writeFileSync(ruta, '# Mapa de la versión anterior\n');
  assert.ok(await cuando(() => readFileSync(ruta, 'utf8').includes('antes-del-mapa-ajeno')), 'sigue el mapa ajeno');
  const quieto = statSync(ruta).mtimeMs;
  await new Promise((r) => setTimeout(r, 2500));
  assert.equal(statSync(ruta).mtimeMs, quieto);
});

/* ── Los guiones livianos (Mac y Linux) ─────────────────────────────── */

const conShell = process.platform !== 'win32' && existsSync('/usr/bin/curl') && existsSync(join(REPO, 'dist', 'cerebro.mjs'));
const LIVIANOS = tmp('livianos-');
/** Los guiones como los deja el instalador, con el puerto que se diga */
function instalarLivianos(puerto: number): void {
  mkdirSync(LIVIANOS, { recursive: true });
  for (const [de, a] of [['cerebro.sh', 'cerebro'], ['gancho.sh', 'gancho'], ['mcp.sh', 'mcp']]) {
    const texto = readFileSync(join(REPO, 'scripts', 'livianos', de), 'utf8').replaceAll('{{DESTINO}}', join(REPO, 'dist')).replaceAll('{{NODO}}', process.execPath).replaceAll('{{PUERTO}}', String(puerto));
    writeFileSync(join(LIVIANOS, a), texto.replace('[ -n "$CEREBRO_RAIZ$CEREBRO_MOTOR" ] && aparte "$@"', ''));
    chmodSync(join(LIVIANOS, a), 0o755);
  }
}
const liviano = (guion: string, args: string[], entrada = '', cwd = tmpdir()) => {
  const r = spawnSync('/bin/sh', [join(LIVIANOS, guion), ...args], { env: { ...env, CLAUDE_CODE_SESSION_ID: 'liviano1', CLAUDECODE: '1' } as NodeJS.ProcessEnv, cwd, input: entrada, encoding: 'utf8' });
  return { salida: r.stdout, error: r.stderr, codigo: r.status };
};

test('si el motor recibe algo y se queda callado, no se guarda dos veces', { skip: !conShell && 'falta npm run build o curl' }, async () => {
  const mudo = createServer((req) => req.resume().on('end', () => req.socket.destroy()));
  await new Promise<void>((r) => mudo.listen(0, '127.0.0.1', r));
  instalarLivianos((mudo.address() as AddressInfo).port);
  // sin bloquear este proceso, que es el que hace de motor mudo
  const pedir = (guion: string, args: string[], entrada: string) =>
    new Promise<{ salida: string; error: string; codigo: number | null }>((listo) => {
      const p = spawn('/bin/sh', [join(LIVIANOS, guion), ...args], { env: { ...env, CLAUDE_CODE_SESSION_ID: 'liviano2', CLAUDECODE: '1' } as NodeJS.ProcessEnv, cwd: tmpdir() });
      let salida = '';
      let error = '';
      p.stdout.on('data', (d) => (salida += d));
      p.stderr.on('data', (d) => (error += d));
      p.on('close', (codigo) => listo({ salida, error, codigo }));
      p.stdin.end(entrada);
    });
  const llamada = (name: string, args: unknown) => `${JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name, arguments: args } })}\n`;
  const [guarda, lee, orden_] = await Promise.all([
    pedir('mcp', [], llamada('escribir', { cerebro: 'demo', titulo: 'Quizá guardada', tipo: 'decision', descripcion: 'No se sabe si quedó', contenido: 'Contenido con su explicación y su porqué.' })),
    pedir('mcp', [], llamada('buscar', { cerebro: 'demo', consulta: 'primera decisión' })),
    pedir('cerebro', ['escribir', 'demo'], nota('Quizá guardada')),
  ]);
  mudo.close();
  assert.match(guarda.salida, /no se sabe si alcanzó a guardar.*"isError":true/);
  assert.match(lee.salida, /la-primera-decision/, 'lo que solo es leer se contesta igual');
  assert.equal(orden_.codigo, 1);
  assert.match(orden_.error, /no se sabe si alcanzó a guardar/);
  assert.equal(existsSync(join(env.CEREBRO_RAIZ as string, 'demo', 'notas', 'quiza-guardada.md')), false);
});

for (const [caso, puerto] of [['con el motor encendido', PUERTO], ['con el motor apagado', 1]] as const) {
  test(`los guiones livianos ${caso}: órdenes, avisos y herramientas`, { skip: !conShell && 'falta npm run build o curl' }, () => {
    instalarLivianos(puerto);
    const titulo = `Nota liviana ${puerto === 1 ? 'suelta' : 'por el motor'}`;
    const id = titulo.toLowerCase().replace(/ /g, '-');
    const texto = 'Lleva "comillas", $signos, `código`, ñ y tildes: áéíóú & <etiquetas>.\n\n- renglón 1\n- renglón 2';
    const escrita = liviano('cerebro', ['escribir', 'demo'], nota(titulo, texto));
    assert.equal(escrita.codigo, 0, escrita.error);
    assert.match(liviano('cerebro', ['leer', 'demo', id]).salida, /"comillas", \$signos, `código`, ñ y tildes: áéíóú & <etiquetas>\.\n\n- renglón 1\n- renglón 2/);
    assert.match(liviano('cerebro', ['buscar', 'demo', 'liviana', '--limite', '3']).salida, new RegExp(`\\[${id}\\]`));
    const mala = liviano('cerebro', ['leer', 'demo']);
    assert.equal(mala.codigo, 1);
    assert.match(mala.error, /Falta al menos un id/);

    const proyecto = join(tmp('proyecto con espacios y ñ '), 'mi app');
    mkdirSync(proyecto);
    writeFileSync(join(proyecto, 'CLAUDE.md'), 'Cerebro: demo\n');
    const aviso = liviano('gancho', ['inicio'], JSON.stringify({ session_id: 'liv', cwd: proyecto, source: 'startup' }));
    assert.equal(aviso.codigo, 0);
    assert.match(JSON.parse(aviso.salida).hookSpecificOutput.additionalContext, /cerebro demo/);

    const mensajes = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'leer', arguments: { ids: [id] } } },
    ];
    const r = liviano('mcp', [], mensajes.map((m) => JSON.stringify(m)).join('\n'), proyecto);
    const lineas = r.salida.trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(lineas.map((l) => l.id), [1, 2]);
    assert.match(lineas[0].result.instructions, /el de este proyecto: demo/);
    assert.match(lineas[1].result.content[0].text, /áéíóú & <etiquetas>/);
  });
}
