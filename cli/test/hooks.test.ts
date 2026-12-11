// Los hooks tal como los llama Claude Code: un proceso por evento, el JSON del evento por la entrada estándar.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { hoy as fechaDeHoy } from '../../core/src/nota.ts';

const RAIZ_REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = join(RAIZ_REPO, 'cli', 'cerebro.ts');
const HOOKS = join(RAIZ_REPO, 'cli', 'hooks.ts');
const tmp = (prefijo: string) => mkdtempSync(join(tmpdir(), prefijo));
const env = {
  ...process.env,
  CEREBRO_RAIZ: tmp('cerebro-hooks-'),
  CEREBRO_RESPALDO: tmp('cerebro-hooks-respaldo-'),
  CEREBRO_HOOKS_ESTADO: tmp('cerebro-hooks-estado-'),
  CLAUDE_CODE_SESSION_ID: '',
};

function correr(archivo: string, args: string[], entrada = '', extra: Record<string, string> = {}) {
  const r = spawnSync(process.execPath, [archivo, ...args], { env: { ...env, ...extra }, input: entrada, encoding: 'utf8' });
  return { salida: r.stdout, error: r.stderr, codigo: r.status };
}

const hook = (evento: string, datos: Record<string, unknown>) => correr(HOOKS, [evento], JSON.stringify(datos));
const contexto = (salida: string) => (JSON.parse(salida) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext;

const proyecto = tmp('proyecto-');
const sub = join(proyecto, 'apps', 'web');
mkdirSync(sub, { recursive: true });
writeFileSync(join(proyecto, 'CLAUDE.md'), '# Proyecto\n\nCerebro: demo\n');
const sinCerebro = tmp('otro-');

correr(CLI, ['crear', 'demo', 'Cerebro de prueba de los hooks']);
correr(
  CLI,
  ['escribir', 'demo'],
  `---
titulo: Tasa de cambio con promedio de treinta días
tipo: decision
descripcion: El dólar se convierte con el promedio de 30 días de la tasa oficial, no con la del día
---
Se usa el promedio **porque** la tasa del día hacía saltar las cotizaciones.
`,
);

test('al iniciar, da el mapa del cerebro del proyecto aunque la sesión empiece en una subcarpeta', () => {
  const r = hook('inicio', { session_id: 's-inicio', cwd: sub, source: 'startup' });
  assert.equal(r.codigo, 0, r.error);
  const texto = contexto(r.salida);
  assert.match(texto, /Este proyecto tiene cerebro: \*\*demo\*\*/);
  assert.match(texto, /tasa-de-cambio-con-promedio-de-treinta-dias/);
  assert.ok(texto.length < 10000);
});

test('sin cerebro en el proyecto, ningún hook dice nada', () => {
  for (const evento of ['inicio', 'mensaje', 'cierre', 'compactar']) {
    const r = hook(evento, { session_id: 's-nada', cwd: sinCerebro, prompt: 'cambia la tasa de cambio del dólar' });
    assert.equal(r.codigo, 0);
    assert.equal(r.salida, '');
  }
});

test('con cada mensaje sugiere notas relevantes una sola vez, e ignora saludos y comandos', () => {
  const datos = { session_id: 's-mensaje', cwd: proyecto, prompt: 'cambia la tasa de cambio del dólar para usar el promedio' };
  assert.match(contexto(hook('mensaje', datos).salida), /\[tasa-de-cambio-con-promedio-de-treinta-dias\]/);
  assert.equal(hook('mensaje', datos).salida, '', 'la misma nota no se vuelve a sugerir en la sesión');
  assert.equal(hook('mensaje', { ...datos, session_id: 's-otra', prompt: 'hola' }).salida, '');
  assert.equal(hook('mensaje', { ...datos, session_id: 's-otra', prompt: '/cerebro buscar demo tasa de cambio' }).salida, '');
});

test('al terminar, recuerda guardar una sola vez si se editó código y no se guardó nada', () => {
  const transcripcion = join(tmp('transcripcion-'), 't.jsonl');
  const editar = (archivo: string) =>
    JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Edit', input: { file_path: join(proyecto, archivo) } }] } });
  writeFileSync(transcripcion, `${['a.ts', 'b.ts', 'c.ts'].map(editar).join('\n')}\n`);
  const datos = { session_id: 's-cierre', cwd: proyecto, transcript_path: transcripcion, stop_hook_active: false };
  const r = JSON.parse(hook('cierre', datos).salida) as { decision: string; reason: string };
  assert.equal(r.decision, 'block');
  assert.match(r.reason, /editó 3 archivos y no guardó nada en el cerebro demo/);
  assert.equal(hook('cierre', datos).salida, '', 'no insiste en la misma sesión');
  assert.equal(hook('cierre', { ...datos, session_id: 's-activo', stop_hook_active: true }).salida, '');

  // si guardó en el cerebro, no hay nada que recordar
  const guardar = { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: `node "${CLI}" cerrar demo <<'N'\n---\nN` } }] } };
  writeFileSync(transcripcion, `${readFileSync(transcripcion, 'utf8')}${JSON.stringify(guardar)}\n`);
  assert.equal(hook('cierre', { ...datos, session_id: 's-guardo' }).salida, '');
});

test('al compactar pide conservar lo pendiente y, al volver, pide guardarlo', () => {
  const r = hook('compactar', { session_id: 's-compacta', cwd: proyecto, trigger: 'auto' });
  assert.match(r.salida, /Pendiente de guardar en el cerebro demo/);
  const vuelta = contexto(hook('inicio', { session_id: 's-compacta', cwd: proyecto, source: 'compact' }).salida);
  assert.match(vuelta, /se acaba de compactar/);
});

test('un evento malformado no rompe la sesión', () => {
  const r = correr(HOOKS, ['mensaje'], '{esto no es json');
  assert.equal(r.codigo, 0);
  assert.equal(r.salida, '');
});

const compilados = existsSync(join(RAIZ_REPO, 'dist', 'cerebro.mjs')) && existsSync(join(RAIZ_REPO, 'dist', 'cerebro-hooks.mjs'));
test('instalar --hooks los agrega sin duplicar y desinstalar los quita', { skip: !compilados && 'falta npm run build' }, () => {
  const casa = tmp('casa-');
  mkdirSync(join(casa, '.claude'));
  const ajenos = { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mio' }] }] } };
  writeFileSync(join(casa, '.claude', 'settings.json'), JSON.stringify(ajenos));
  const instalar = (...args: string[]) => correr(join(RAIZ_REPO, 'scripts', 'instalar.mjs'), args, '', { HOME: casa, USERPROFILE: casa });
  const leer = () => JSON.parse(readFileSync(join(casa, '.claude', 'settings.json'), 'utf8'));
  assert.equal(instalar('--hooks').codigo, 0);
  assert.equal(instalar().codigo, 0, 'reinstalar recuerda la elección');
  const s = leer();
  assert.equal(s.hooks.Stop.length, 2, 'el hook ajeno se conserva y el propio no se duplica');
  assert.equal(s.hooks.UserPromptSubmit.length, 1);
  assert.ok(existsSync(join(casa, '.claude', 'cerebro', 'cerebro-hooks.mjs')));
  assert.equal(correr(join(RAIZ_REPO, 'scripts', 'desinstalar.mjs'), [], '', { HOME: casa, USERPROFILE: casa }).codigo, 0);
  assert.deepEqual(leer().hooks, ajenos.hooks);
});

/* ── Memoria por archivo, errores, subagentes y cerebro personal ───── */

const CEREBROS = env.CEREBRO_RAIZ;
const notaConFuente = `---
titulo: Precios con margen confidencial
tipo: decision
descripcion: El margen comercial nunca viaja al navegador; se calcula en el servidor
fuente: [apps/web/precios.ts]
---
El margen se aplica en \`apps/web/precios.ts\` **porque** el cliente no debe verlo.
`;
const notaTrampa = `---
titulo: Error EADDRINUSE del puerto 4810
tipo: convencion
descripcion: Si el servidor dice EADDRINUSE en el puerto 4810 es que otra instancia sigue viva; ciérrala antes
tags: [gotchas]
---
El síntoma es \`Error: listen EADDRINUSE: address already in use 127.0.0.1:4810\`. La causa es otra instancia.
`;
correr(CLI, ['escribir', 'demo'], notaConFuente);
correr(CLI, ['escribir', 'demo'], notaTrampa);

test('al leer un archivo da las notas que lo citan, una vez por sesión; al editarlo las marca para revisar', () => {
  const archivo = join(proyecto, 'apps', 'web', 'precios.ts');
  const leer = { session_id: 's-archivo', cwd: proyecto, tool_name: 'Read', tool_input: { file_path: archivo } };
  assert.match(contexto(hook('herramienta', leer).salida), /citan apps\/web\/precios\.ts[\s\S]*\[precios-con-margen-confidencial\]/);
  assert.equal(hook('herramienta', leer).salida, '', 'no se repite para el mismo archivo');
  assert.equal(hook('herramienta', { ...leer, tool_input: { file_path: join(proyecto, 'otro.ts') } }).salida, '');

  const editar = { ...leer, tool_name: 'Edit' };
  assert.match(contexto(hook('herramienta', editar).salida), /quedaron marcadas para revisar: precios-con-margen-confidencial/);
  assert.match(correr(CLI, ['leer', 'demo', 'precios-con-margen-confidencial', '--breve']).salida, /se editó un archivo que cita: apps\/web\/precios\.ts/);
  assert.equal(hook('herramienta', editar).salida, '', 'una nota ya marcada no se vuelve a marcar');
});

test('un error conocido trae su nota, y tras varios fallos que se arreglan pide anotar la causa', () => {
  const base = { session_id: 's-fallos', cwd: proyecto, tool_name: 'Bash', tool_input: { command: 'node servidor.ts' } };
  const r = hook('fallo', { ...base, error: 'Error: listen EADDRINUSE: address already in use 127.0.0.1:4810' });
  assert.match(contexto(r.salida), /\[error-eaddrinuse-del-puerto-4810\]/);
  hook('fallo', { ...base, error: 'otra vez falló con algo distinto que no está en el cerebro' });
  assert.match(contexto(hook('herramienta', { ...base, tool_response: { stdout: 'ok' } }).salida), /falló 2 veces antes de funcionar/);
  assert.equal(hook('herramienta', { ...base, tool_response: { stdout: 'ok' } }).salida, '', 'el contador vuelve a cero');
});

test('el subagente sabe que hay cerebro', () => {
  assert.match(contexto(hook('subagente', { session_id: 's-sub', cwd: sub, agent_type: 'Explore' }).salida), /cerebro: \*\*demo\*\*/);
  assert.equal(hook('subagente', { session_id: 's-sub', cwd: sinCerebro }).salida, '');
});

test('el cerebro personal sugiere en cualquier proyecto, y lo sugerido queda medido', () => {
  correr(CLI, ['crear', 'yo', 'Cómo trabaja el usuario', '--personal']);
  correr(
    CLI,
    ['escribir', 'yo'],
    `---
titulo: Prefiere pruebas de extremo a extremo con Playwright
tipo: convencion
descripcion: Para probar interfaces el usuario quiere Playwright con capturas, no solo pruebas unitarias
---
Lo pidió **porque** las unitarias no veían los errores de diseño.
`,
  );
  const r = hook('mensaje', { session_id: 's-personal', cwd: sinCerebro, prompt: 'agrega pruebas de la interfaz con playwright y capturas' });
  assert.match(contexto(r.salida), /Del cerebro personal yo[\s\S]*\[prefiere-pruebas-de-extremo-a-extremo-con-playwright\]/);
  correr(CLI, ['leer', 'yo', 'prefiere-pruebas-de-extremo-a-extremo-con-playwright'], '', { CLAUDE_CODE_SESSION_ID: 's-personal' });
  assert.match(correr(CLI, ['metricas', 'yo']).salida, /Sugeridas por los hooks: 1 notas en 1 sesiones; el agente abrió 1 \(100 %\)/);
});

test('aprende un alias cuando una búsqueda vacía termina en la lectura de una sola nota', () => {
  const ahora = Date.now();
  const ev = (seg: number, accion: string, notas: string[], consulta?: string) =>
    JSON.stringify({ ts: new Date(ahora + seg * 1000).toISOString(), accion, notas, pid: 1, sesion: 'alias-1', ...(consulta ? { consulta } : {}) });
  writeFileSync(
    join(CEREBROS, 'demo', '.actividad.jsonl'),
    `${readFileSync(join(CEREBROS, 'demo', '.actividad.jsonl'), 'utf8')}${[ev(0, 'buscar', [], 'ganancia oculta'), ev(30, 'leer', ['precios-con-margen-confidencial'])].join('\n')}\n`,
  );
  assert.match(correr(CLI, ['aprender', 'demo']).salida, /\[precios-con-margen-confidencial\] ← "ganancia oculta"/);
  assert.match(correr(CLI, ['buscar', 'demo', 'ganancia', 'oculta']).salida, /\[precios-con-margen-confidencial\]/);
  assert.match(correr(CLI, ['aprender', 'demo']).salida, /Nada que aprender/);
});

test('la revisión diaria deja .revision.json y copia los cerebros a un disco con la carpeta Orbis-respaldo', () => {
  const discos = tmp('discos-');
  mkdirSync(join(discos, 'USB', 'Orbis-respaldo'), { recursive: true });
  const r = correr(CLI, ['revision'], '', { CEREBRO_DISCOS: discos });
  assert.equal(r.codigo, 0, r.error);
  assert.match(r.salida, /cerebros copiados a/);
  const revision = JSON.parse(readFileSync(join(CEREBROS, 'demo', '.revision.json'), 'utf8')) as { verificar: string; consolidar: string };
  assert.match(revision.consolidar, /Consolidar demo/);
  // la carpeta del día lleva la fecha de donde está la persona, no la de UTC
  const hoy = fechaDeHoy();
  assert.ok(existsSync(join(discos, 'USB', 'Orbis-respaldo', hoy, 'demo', 'notas', 'precios-con-margen-confidencial.md')));
  assert.match(correr(CLI, ['revision'], '', { CEREBRO_DISCOS: tmp('sin-discos-') }).salida, /Sin disco externo/);
});
