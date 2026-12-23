// Los hooks tal como los usa Claude Code, en sus dos formas: un programa por evento con el JSON por la entrada estándar, y
// el motor encendido, que los recibe por http. Las dos tienen que decir lo mismo.
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { hoy as fechaDeHoy } from '../../core/src/nota.ts';

const RAIZ_REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = join(RAIZ_REPO, 'cli', 'cerebro.ts');
const HOOKS = join(RAIZ_REPO, 'cli', 'hooks.ts');
const PUERTO = 5100 + Math.floor(Math.random() * 300);
const tmp = (prefijo: string) => mkdtempSync(join(tmpdir(), prefijo));
const { CLAUDECODE: _, CLAUDE_PROJECT_DIR: __, ...ambiente } = process.env;
const env = {
  ...ambiente,
  CEREBRO_RAIZ: tmp('cerebro-hooks-'),
  CEREBRO_RESPALDO: tmp('cerebro-hooks-respaldo-'),
  CEREBRO_HOOKS_ESTADO: tmp('cerebro-hooks-estado-'),
  CEREBRO_ERRORES: join(tmp('cerebro-hooks-errores-'), 'errores.log'),
  CEREBRO_PUERTO: String(PUERTO),
  CLAUDE_CODE_SESSION_ID: '',
};

function correr(archivo: string, args: string[], entrada = '', extra: Record<string, string> = {}) {
  const r = spawnSync(process.execPath, [archivo, ...args], { env: { ...env, ...extra }, input: entrada, encoding: 'utf8' });
  return { salida: r.stdout, error: r.stderr, codigo: r.status };
}

type Hook = (evento: string, datos: Record<string, unknown>) => Promise<string>;
const suelto: Hook = async (evento, datos) => {
  const r = correr(HOOKS, [evento], JSON.stringify(datos), { CEREBRO_HOOKS_DEPURAR: '1' });
  assert.equal(r.codigo, 0, r.error);
  assert.equal(r.error, '');
  return r.salida.trim();
};
const alMotor: Hook = async (evento, datos) => {
  const r = await fetch(`http://127.0.0.1:${PUERTO}/agentes/gancho/${evento}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos) });
  assert.equal(r.status, 200);
  return r.text();
};
const contexto = (salida: string) => (JSON.parse(salida) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext;

const proyecto = tmp('proyecto-');
const sub = join(proyecto, 'apps', 'web');
mkdirSync(sub, { recursive: true });
writeFileSync(join(proyecto, 'CLAUDE.md'), '# Proyecto\n\nCerebro: demo\n');
const sinCerebro = tmp('otro-');

const guardar = (cerebro: string, nota: string) => assert.equal(correr(CLI, ['escribir', cerebro], nota).codigo, 0);
correr(CLI, ['crear', 'demo', 'Cerebro de prueba de los hooks']);
guardar(
  'demo',
  `---
titulo: Tasa de cambio con promedio de treinta días
tipo: decision
descripcion: El dólar se convierte con el promedio de 30 días de la tasa oficial, no con la del día
---
Se usa el promedio **porque** la tasa del día hacía saltar las cotizaciones.
`,
);
guardar(
  'demo',
  `---
titulo: Precios con margen confidencial
tipo: decision
descripcion: El margen comercial nunca viaja al navegador; se calcula en el servidor
fuente: [apps/web/precios.ts]
---
El margen se aplica en \`apps/web/precios.ts\` **porque** el cliente no debe verlo.
`,
);
guardar(
  'demo',
  `---
titulo: Error EADDRINUSE del puerto 4810
tipo: convencion
descripcion: Si el servidor dice EADDRINUSE en el puerto 4810 es que otra instancia sigue viva; ciérrala antes
tags: [gotchas]
---
El síntoma es \`Error: listen EADDRINUSE: address already in use 127.0.0.1:4810\`. La causa es otra instancia.
`,
);
guardar(
  'demo',
  `---
titulo: Reglas duras de la tienda
id: reglas-duras
tipo: convencion
descripcion: Lo que el usuario pidió para siempre en este proyecto
---
1. Nada se publica sin que el usuario lo vea antes.
2. Los textos van en español.
`,
);
correr(CLI, ['crear', 'yo', 'Cómo trabaja el usuario', '--personal']);
guardar(
  'yo',
  `---
titulo: Prefiere pruebas de extremo a extremo con Playwright
tipo: convencion
descripcion: Para probar interfaces el usuario quiere Playwright con capturas, no solo pruebas unitarias
---
Lo pidió **porque** las unitarias no veían los errores de diseño.
`,
);

guardar(
  'yo',
  `---
titulo: Los correos a clientes se firman con el nombre completo
tipo: convencion
descripcion: Un correo a un cliente lleva la firma completa del usuario, nunca solo la marca
---
Lo pidió **porque** la firma corta parecía de una máquina.
`,
);
// un cerebro personal de verdad tiene más notas de las que caben en su mapa
const otras = join(tmp('lote-'), 'notas.json');
writeFileSync(
  otras,
  JSON.stringify(
    Array.from({ length: 60 }, (_, i) => ({ titulo: `Apunte de cocina número ${i}`, tipo: 'glosario', descripcion: `Ingredientes y pasos de la receta ${i}, con sus tiempos de horno`, contenido: `Receta ${i}: se hornea y se sirve caliente.` })),
  ),
);
correr(CLI, ['importar', 'yo', otras]);
correr(CLI, ['ajustar', 'yo', '--presupuesto', '500']);

let motor: ChildProcess;
before(async () => {
  motor = spawn(process.execPath, [join(RAIZ_REPO, 'servidor', 'servidor.ts')], { env, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`http://127.0.0.1:${PUERTO}/api/salud`).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('el motor no arrancó');
});
after(() => motor?.kill());

for (const [forma, hook] of [
  ['programa', suelto],
  ['motor', alMotor],
] as const) {
  const s = (nombre: string) => `${forma}-${nombre}`;

  test(`${forma}: al iniciar, lo vigente del cerebro del proyecto, aunque la sesión empiece en una subcarpeta`, async () => {
    const texto = contexto(await hook('inicio', { session_id: s('inicio'), cwd: sub, source: 'startup' }));
    assert.match(texto, /el cerebro demo de Orbis/);
    assert.match(texto, /tasa-de-cambio-con-promedio-de-treinta-dias/);
    assert.ok(texto.length < 10000);
  });

  test(`${forma}: las reglas del usuario llegan completas a la sesión y a sus ayudantes`, async () => {
    const texto = contexto(await hook('reglas', { session_id: s('reglas'), cwd: proyecto, hook_event_name: 'SessionStart', source: 'compact' }));
    assert.match(texto, /1\. Nada se publica sin que el usuario lo vea antes\.\n2\. Los textos van en español\./);
    const ayudante = JSON.parse(await hook('reglas', { session_id: s('reglas'), cwd: proyecto, hook_event_name: 'SubagentStart', agent_type: 'general-purpose' }));
    assert.equal(ayudante.hookSpecificOutput.hookEventName, 'SubagentStart');
    assert.equal(await hook('reglas', { session_id: s('reglas'), cwd: proyecto, hook_event_name: 'SubagentStart', agent_type: 'Explore' }), '');
    assert.equal(await hook('reglas', { session_id: s('reglas'), cwd: sinCerebro, hook_event_name: 'SessionStart' }), '');
  });

  test(`${forma}: sin cerebro en el proyecto, ningún hook dice nada`, async () => {
    for (const evento of ['inicio', 'reglas', 'mensaje', 'subagente', 'cierre', 'compactar']) {
      assert.equal(await hook(evento, { session_id: s('nada'), cwd: sinCerebro, prompt: 'cambia la tasa de cambio del dólar' }), '', evento);
    }
  });

  test(`${forma}: con cada mensaje sugiere notas una sola vez; no con saludos, comandos ni avisos de máquina`, async () => {
    const datos = { session_id: s('mensaje'), cwd: proyecto, prompt: 'cambia la tasa de cambio del dólar para usar el promedio' };
    assert.match(contexto(await hook('mensaje', datos)), /\[tasa-de-cambio-con-promedio-de-treinta-dias\]/);
    assert.equal(await hook('mensaje', datos), '', 'la misma nota no se vuelve a sugerir en la sesión');
    for (const prompt of ['hola', '/cerebro buscar demo tasa de cambio', '<task-notification>la tasa de cambio del dólar</task-notification>', 'Another Claude session sent a message: tasa de cambio del dólar']) {
      assert.equal(await hook('mensaje', { ...datos, session_id: s('otra'), prompt }), '', prompt);
    }
    // palabras de charla que casi no salen en las notas no convierten cualquier mensaje en una búsqueda
    assert.equal(await hook('mensaje', { ...datos, session_id: s('charla'), prompt: 'listo vamos a dejarlo bien, quiero que quede súper y que funcione perfecto' }), '');
  });

  test(`${forma}: al leer un archivo da las notas que lo citan, una vez por sesión`, async () => {
    const archivo = join(proyecto, 'apps', 'web', 'precios.ts');
    const leer = { session_id: s('archivo'), cwd: proyecto, tool_name: 'Read', tool_input: { file_path: archivo }, tool_response: { file: { content: 'x'.repeat(200000) } } };
    assert.match(contexto(await hook('herramienta', leer)), /citan apps\/web\/precios\.ts:\n- \[precios-con-margen-confidencial\]/);
    assert.equal(await hook('herramienta', leer), '', 'no se repite para el mismo archivo');
    assert.equal(await hook('herramienta', { ...leer, tool_input: { file_path: join(proyecto, 'otro.ts') } }), '');
    // editar no escribe nada en las notas ni interrumpe al agente
    const antes = readFileSync(join(env.CEREBRO_RAIZ, 'demo', 'notas', 'precios-con-margen-confidencial.md'), 'utf8');
    assert.equal(await hook('herramienta', { ...leer, session_id: s('edita'), tool_name: 'Edit' }), '');
    assert.equal(readFileSync(join(env.CEREBRO_RAIZ, 'demo', 'notas', 'precios-con-margen-confidencial.md'), 'utf8'), antes);
  });

  test(`${forma}: un error conocido trae su nota, y tras varios fallos que se arreglan propone anotar la causa`, async () => {
    const base = { session_id: s('fallos'), cwd: proyecto, tool_name: 'Bash', tool_input: { command: 'node servidor.ts' } };
    const r = await hook('fallo', { ...base, error: 'Error: listen EADDRINUSE: address already in use 127.0.0.1:4810' });
    assert.match(contexto(r), /\[error-eaddrinuse-del-puerto-4810\]/);
    await hook('fallo', { ...base, error: 'otra vez falló con algo distinto que no está en el cerebro' });
    await hook('fallo', { ...base, error: 'y una tercera, también distinta de todo lo anterior' });
    assert.match(contexto(await hook('herramienta', { ...base, tool_response: { stdout: 'ok' } })), /Falló 3 veces antes de funcionar/);
    assert.equal(await hook('herramienta', { ...base, tool_response: { stdout: 'ok' } }), '', 'el contador vuelve a cero');
  });

  test(`${forma}: el ayudante empieza con las notas de su encargo`, async () => {
    const pedir = (tipo: string, prompt: string) => hook('encargo', { session_id: s('sub'), cwd: proyecto, tool_name: 'Agent', tool_input: { subagent_type: tipo, prompt } });
    assert.equal(await pedir('Explore', 'busca dónde se calcula el margen comercial de los precios'), '');
    assert.equal(await pedir('general-purpose', 'cambia la conversión del dólar para que use el promedio de la tasa'), '');
    const general = contexto(await hook('subagente', { session_id: s('sub'), cwd: sub, agent_type: 'general-purpose' }));
    assert.match(general, /el cerebro demo[\s\S]*se parecen al encargo:\n- \[tasa-de-cambio/);
    assert.match(contexto(await hook('subagente', { session_id: s('sub'), cwd: sub, agent_type: 'Explore' })), /\[precios-con-margen-confidencial\]/);
    // un encargo se entrega una vez
    assert.doesNotMatch(contexto(await hook('subagente', { session_id: s('sub'), cwd: sub, agent_type: 'Explore' })), /encargo/);
  });

  test(`${forma}: al terminar recuerda guardar, sin leer la conversación y una sola vez`, async () => {
    const editar = (sesion: string, veces: number) =>
      Promise.all(Array.from({ length: veces }, (_, i) => i)).then(async (is) => {
        for (const i of is) await hook('herramienta', { session_id: sesion, cwd: proyecto, tool_name: 'Edit', tool_input: { file_path: join(proyecto, `a${i}.ts`) } });
      });
    // la conversación puede pesar un giga: ni se abre
    const cierre = (sesion: string, extra = {}) => hook('cierre', { session_id: sesion, cwd: proyecto, transcript_path: '/no/existe.jsonl', stop_hook_active: false, ...extra });
    await editar(s('cierre'), 3);
    assert.equal(await cierre(s('cierre')), '', 'tres ediciones son poca cosa');
    await editar(s('cierre'), 2);
    assert.equal(await cierre(s('cierre'), { stop_hook_active: true }), '');
    assert.equal(await cierre(s('cierre'), { background_tasks: [{ id: 'b1' }] }), '', 'todavía hay algo corriendo');
    assert.match(contexto(await cierre(s('cierre'))), /editó 5 archivos y no ha guardado nada en el cerebro demo/);
    assert.equal(await cierre(s('cierre')), '', 'no insiste');

    // si guardó en el cerebro, no hay nada que recordar
    await editar(`${s('g')}uardo-1`, 5);
    correr(CLI, ['editar', 'demo', 'tasa-de-cambio-con-promedio-de-treinta-dias'], `- Lo confirmó ${forma}.`, { CLAUDE_CODE_SESSION_ID: `${s('g')}uardo-1`, CLAUDECODE: '1' });
    assert.equal(await cierre(`${s('g')}uardo-1`), '');
  });

  test(`${forma}: al compactar pide conservar lo pendiente y, al volver, dice que falta guardarlo`, async () => {
    assert.match(await hook('compactar', { session_id: s('compacta'), cwd: proyecto, trigger: 'auto' }), /^Al resumir.*Pendiente de guardar en el cerebro demo/);
    assert.match(contexto(await hook('inicio', { session_id: s('compacta'), cwd: proyecto, source: 'compact' })), /se acaba de compactar/);
  });

  test(`${forma}: el cerebro personal se sugiere en cualquier proyecto cuando es muy claro y no está ya a la vista`, async () => {
    // cada forma usa la suya: una nota que se abre pasa a estar entre lo vigente del mapa
    const [id, prompt] =
      forma === 'programa'
        ? ['prefiere-pruebas-de-extremo-a-extremo-con-playwright', 'agrega pruebas de la interfaz con playwright y capturas']
        : ['los-correos-a-clientes-se-firman-con-el-nombre-completo', 'redacta los correos a los clientes con la firma que toca'];
    // lo que ya va en el mapa personal, que se carga en todas las sesiones, no se repite
    const mapa = correr(CLI, ['mapa', 'yo']).salida;
    const aLaVista = /\[(apunte-de-cocina-numero-(\d+))\]/.exec(mapa);
    assert.ok(aLaVista && !mapa.includes(id), mapa.slice(0, 300));
    assert.equal(await hook('mensaje', { session_id: s('vista'), cwd: sinCerebro, prompt: `cocina el apunte de cocina número ${aLaVista[2]}` }), '');
    assert.match(contexto(await hook('mensaje', { session_id: s('personal'), cwd: sinCerebro, prompt })), new RegExp(`Del cerebro personal yo:\\n- \\[${id}\\]`));
    correr(CLI, ['leer', 'yo', id], '', { CLAUDE_CODE_SESSION_ID: s('personal'), CLAUDECODE: '1' });
  });
}

test('lo que se sugiere queda medido', () => {
  assert.match(correr(CLI, ['metricas', 'yo']).salida, /Sugeridas por los hooks: [12] notas en [12] sesiones?; el agente abrió [12] \(100 %\)/);
});

test('un evento malformado no rompe la sesión, y en el motor queda anotado', async () => {
  const r = correr(HOOKS, ['mensaje'], '{esto no es json');
  assert.equal(r.codigo, 0);
  assert.equal(r.salida, '');
  const m = await fetch(`http://127.0.0.1:${PUERTO}/agentes/gancho/mensaje`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{esto no es json' });
  assert.equal(m.status, 200);
  assert.equal(await m.text(), '');
  assert.match(await (await fetch(`http://127.0.0.1:${PUERTO}/agentes/salud`, { headers: { 'X-Orbis': '1' } })).text(), /Últimos errores[\s\S]*gancho mensaje/);
});

test('una sesión abierta en la carpeta de encima encuentra el único proyecto que hay adentro', async () => {
  const madre = tmp('madre-');
  mkdirSync(join(madre, 'app'));
  writeFileSync(join(madre, 'app', 'CLAUDE.md'), 'Cerebro: adentro\n');
  correr(CLI, ['crear', 'adentro', 'Cerebro de un proyecto metido en otra carpeta', '--repo', '/carpeta/que/ya/no/existe']);
  assert.equal(await suelto('inicio', { session_id: 'madre-1', cwd: madre, source: 'startup' }), '', 'todavía no se sabe dónde quedó');
  // una sesión dentro del proyecto corrige sola la carpeta que se mudó
  assert.match(contexto(await suelto('inicio', { session_id: 'madre-2', cwd: join(madre, 'app'), source: 'startup' })), /cerebro adentro/);
  assert.equal(JSON.parse(readFileSync(join(env.CEREBRO_RAIZ, 'adentro', 'cerebro.json'), 'utf8')).repo, join(madre, 'app'));
  assert.match(contexto(await suelto('inicio', { session_id: 'madre-3', cwd: madre, source: 'startup' })), /cerebro adentro/);
});

const compilados = existsSync(join(RAIZ_REPO, 'dist', 'cerebro.mjs')) && existsSync(join(RAIZ_REPO, 'dist', 'cerebro-hooks.mjs')) && existsSync(join(RAIZ_REPO, 'dist', 'orbis-motor.mjs'));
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
  assert.equal(s.hooks.SessionStart[0].hooks.length, 2, 'las reglas y lo vigente');
  if (process.platform === 'darwin') {
    // en el Mac los atiende el motor: no se arranca un programa por cada aviso
    assert.equal(s.hooks.PostToolUse[0].hooks[0].type, 'http');
    assert.match(s.hooks.SessionStart[0].hooks[0].command, /cerebro\/gancho" reglas$/);
    assert.ok(existsSync(join(casa, 'Library', 'LaunchAgents', 'com.orbis.motor.plist')));
    assert.equal(instalar('--sin-motor').codigo, 0);
    assert.equal(leer().hooks.PostToolUse[0].hooks[0].type, 'command');
    assert.ok(!existsSync(join(casa, 'Library', 'LaunchAgents', 'com.orbis.motor.plist')));
    assert.equal(instalar('--motor').codigo, 0);
  }
  assert.ok(existsSync(join(casa, '.claude', 'cerebro', 'cerebro-hooks.mjs')));
  assert.equal(correr(join(RAIZ_REPO, 'scripts', 'desinstalar.mjs'), [], '', { HOME: casa, USERPROFILE: casa }).codigo, 0);
  assert.deepEqual(leer().hooks, ajenos.hooks);
});

test('aprende un alias cuando una búsqueda vacía termina en la lectura de una sola nota', () => {
  const ahora = Date.now();
  const ev = (seg: number, accion: string, notas: string[], consulta?: string) =>
    JSON.stringify({ ts: new Date(ahora + seg * 1000).toISOString(), accion, notas, pid: 1, sesion: 'alias-1', ...(consulta ? { consulta } : {}) });
  writeFileSync(
    join(env.CEREBRO_RAIZ, 'demo', '.actividad.jsonl'),
    `${readFileSync(join(env.CEREBRO_RAIZ, 'demo', '.actividad.jsonl'), 'utf8')}${[ev(0, 'buscar', [], 'ganancia oculta'), ev(30, 'leer', ['precios-con-margen-confidencial'])].join('\n')}\n`,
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
  const revision = JSON.parse(readFileSync(join(env.CEREBRO_RAIZ, 'demo', '.revision.json'), 'utf8')) as { verificar: string; consolidar: string };
  assert.match(revision.consolidar, /Consolidar demo/);
  // la carpeta del día lleva la fecha de donde está la persona, no la de UTC
  const hoy = fechaDeHoy();
  assert.ok(existsSync(join(discos, 'USB', 'Orbis-respaldo', hoy, 'demo', 'notas', 'precios-con-margen-confidencial.md')));
  assert.match(correr(CLI, ['revision'], '', { CEREBRO_DISCOS: tmp('sin-discos-') }).salida, /Sin disco externo/);
});
