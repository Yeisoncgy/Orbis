// Conecta Cerebro a Claude Code. Idempotente. Copia archivos y edita JSON/Markdown; el único proceso que lanza es
// `claude mcp`, y solo con --mcp.
//   npm run instalar                              CLI en ~/.claude/cerebro, skill e instrucciones globales
//   npm run instalar -- --raiz "D:\Cerebros"      dónde viven los cerebros (por defecto, donde ya estén)
//   npm run instalar -- --respaldo "E:\Respaldo"  dónde va la copia diaria (lo ideal: otro disco)
//   npm run instalar -- --apagar-memoria          además apaga la memoria propia de Claude Code
//   npm run instalar -- --hooks                   además instala los hooks (solo donde la cuenta los permite)
//   npm run instalar -- --sin-hooks               quita los hooks y deja solo el CLI
//   npm run instalar -- --mcp                     además registra el servidor MCP "orbis" en Claude Code
//   npm run instalar -- --sin-mcp                 lo quita
//   npm run instalar -- --mcp --escritorio        lo pone también en el chat de la app de Claude (no conviene: ver abajo)
//   npm run instalar -- --sin-motor               en el Mac: sin motor encendido, un programa por cada orden
// Para quitarlo todo: npm run desinstalar
// Por defecto sin hooks ni MCP: la política corporativa (allowManagedHooksOnly) los ignora. Con --hooks (equipos
// personales) se agregan los hooks; la elección queda en config.json.
//
// En el Mac además deja encendido el motor (launchd, com.orbis.motor): un solo proceso con las notas en memoria que
// atiende a todas las sesiones. Los hooks le llegan por http, sin arrancar un programa por cada archivo que se lee, y las
// herramientas y las órdenes por tres guiones livianos (scripts/livianos). Si el motor no está, todo sigue andando con node.
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { binarioClaude } from './claude-bin.mjs';

if (Number(process.versions.node.split('.')[0]) < 24) {
  console.error(`Cerebro necesita Node.js 24 o superior y este equipo tiene la ${process.versions.node}.`);
  process.exit(1);
}

const RAIZ_PROYECTO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLAUDE = join(homedir(), '.claude');
// Ruta sin espacios y fuera del repo: los agentes la escriben en cada comando
const DESTINO = join(CLAUDE, 'cerebro');
const CLI = join(DESTINO, 'cerebro.mjs');
const CONFIG = join(DESTINO, 'config.json');
const SETTINGS = join(CLAUDE, 'settings.json');
const CLAUDE_MD = join(CLAUDE, 'CLAUDE.md');
const INICIO = '<!-- cerebro:inicio -->';
const FIN = '<!-- cerebro:fin -->';
const FIRMAS_HOOKS_VIEJOS = ['recordar.mjs', 'contexto-sesion'];
const HOOKS = join(DESTINO, 'cerebro-hooks.mjs');
const PUERTO_MOTOR = 4810;
/** Un hook propio: el programa de node, el guion liviano o el aviso por http al motor */
const esPropio = (h) => /cerebro-hooks\.mjs|cerebro\/gancho/.test(h.command ?? '') || /127\.0\.0\.1:\d+\/agentes\/gancho\//.test(h.url ?? '');

const barras = (ruta) => ruta.replace(/\\/g, '/');
const comando = `node "${barras(CLI)}"`;
// En el Mac, Claude abierto desde el Dock no carga el PATH de la terminal: sus hooks y su MCP no encontrarían
// `node` a secas, así que ahí van con la ruta completa del node que corre este instalador.
const NODO = process.platform === 'darwin' ? process.execPath : 'node';
const nodoCitado = NODO === 'node' ? 'node' : `"${NODO}"`;

function opcion(nombre) {
  const i = process.argv.indexOf(nombre);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? resolve(process.argv[i + 1]) : undefined;
}

function leerJson(ruta) {
  try {
    return JSON.parse(readFileSync(ruta, 'utf8'));
  } catch {
    return {};
  }
}

function paso(texto) {
  console.log(`- ${texto}`);
}

// Las sesiones abiertas leen estos archivos en cualquier momento: se escriben aparte y se cambian de una
function poner(ruta, contenido, ejecutable = false) {
  const tmp = `${ruta}.nuevo`;
  writeFileSync(tmp, contenido, 'utf8');
  if (ejecutable) chmodSync(tmp, 0o755);
  renameSync(tmp, ruta);
}

const copiar = (origen, destino) => poner(destino, readFileSync(origen));

const cli = join(RAIZ_PROYECTO, 'dist', 'cerebro.mjs');
if (!existsSync(cli)) {
  console.error('Falta dist/cerebro.mjs. Corre primero: npm run build');
  process.exit(1);
}

mkdirSync(DESTINO, { recursive: true });
copiar(cli, CLI);
paso(`CLI copiado a ${CLI}`);

// Dónde viven los cerebros y sus respaldos queda escrito: no depende de adivinar la carpeta Documentos, que en
// equipos de empresa suele estar redirigida a OneDrive. Lo ya configurado se respeta.
const config = leerJson(CONFIG);
const raizPorDefecto = join(homedir(), 'Documents', 'Cerebros');
config.raiz = opcion('--raiz') ?? process.env.CEREBRO_RAIZ ?? config.raiz ?? raizPorDefecto;
config.respaldo = opcion('--respaldo') ?? process.env.CEREBRO_RESPALDO ?? config.respaldo ?? join(dirname(config.raiz), 'Cerebros-respaldo');
const RAIZ_CEREBROS = config.raiz;
if (process.argv.includes('--hooks')) config.hooks = true;
if (process.argv.includes('--sin-hooks')) config.hooks = false;
const conHooks = config.hooks === true;
const hooksCompilados = join(RAIZ_PROYECTO, 'dist', 'cerebro-hooks.mjs');
if (process.argv.includes('--mcp')) config.mcp = true;
if (process.argv.includes('--sin-mcp')) config.mcp = false;
if (process.argv.includes('--escritorio')) config.escritorio = true;
if (process.argv.includes('--sin-escritorio')) config.escritorio = false;
const conMcp = config.mcp === true;
const mcpCompilado = join(RAIZ_PROYECTO, 'dist', 'cerebro-mcp.mjs');
if (conMcp && !existsSync(mcpCompilado)) {
  console.error('Falta dist/cerebro-mcp.mjs. Corre primero: npm run build');
  process.exit(1);
}
if (conHooks && !existsSync(hooksCompilados)) {
  console.error('Falta dist/cerebro-hooks.mjs. Corre primero: npm run build');
  process.exit(1);
}
// El motor es del Mac (launchd). En otros sistemas cada orden es un programa, como siempre.
const motorCompilado = join(RAIZ_PROYECTO, 'dist', 'orbis-motor.mjs');
if (process.argv.includes('--sin-motor')) config.motor = false;
else if (process.platform === 'darwin' && config.motor !== false) config.motor = Number(process.env.CEREBRO_PUERTO) || config.motor || PUERTO_MOTOR;
if (process.argv.includes('--motor')) config.motor ||= PUERTO_MOTOR;
const conMotor = !!config.motor && process.platform === 'darwin';
if (conMotor && !existsSync(motorCompilado)) {
  console.error('Falta dist/orbis-motor.mjs. Corre primero: npm run build');
  process.exit(1);
}
mkdirSync(RAIZ_CEREBROS, { recursive: true });
paso(`Cerebros en ${RAIZ_CEREBROS}`);
paso(`Respaldo diario en ${config.respaldo}`);
if (/onedrive/i.test(RAIZ_CEREBROS)) {
  paso('  Ojo: esa carpeta está en OneDrive. Las notas se sincronizarían a la nube de la empresa y el historial de git sufre.');
  paso('  Para dejarlos solo en este equipo: npm run instalar -- --raiz "C:\\Cerebros"');
}
if (dirname(config.respaldo) === dirname(RAIZ_CEREBROS)) {
  paso('  El respaldo queda en el mismo disco: protege de borrar una nota, no de que falle el disco.');
  paso('  Para otro disco o una memoria USB: npm run instalar -- --respaldo "E:\\Respaldo-cerebros"');
}

/* ── El motor ───────────────────────────────────────────────────────── */

const AGENTE = join(homedir(), 'Library', 'LaunchAgents', 'com.orbis.motor.plist');
// las pruebas instalan en otra carpeta de usuario: ahí se escriben los archivos, pero no se toca launchd
const casaDeVerdad = homedir() === userInfo().homedir;
const launchctl = (...args) => (casaDeVerdad ? spawnSync('launchctl', args, { encoding: 'utf8' }) : { status: 0 });
const dominio = `gui/${process.getuid?.() ?? 0}`;

function xml(texto) {
  return String(texto).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function motorContesta(ms) {
  const hasta = Date.now() + ms;
  while (Date.now() < hasta) {
    try {
      const r = await fetch(`http://127.0.0.1:${config.motor}/agentes/salud`, { headers: { 'X-Orbis': '1' }, signal: AbortSignal.timeout(2000) });
      if (r.ok) return true;
    } catch {
      // todavía no
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

if (conMotor) {
  const MOTOR = join(DESTINO, 'orbis-motor.mjs');
  copiar(motorCompilado, MOTOR);
  const ventana = join(RAIZ_PROYECTO, 'dist', 'app');
  if (existsSync(join(ventana, 'index.html'))) cpSync(ventana, join(DESTINO, 'app'), { recursive: true });
  for (const [guion, nombre] of [['cerebro.sh', 'cerebro'], ['gancho.sh', 'gancho'], ['mcp.sh', 'mcp']]) {
    const texto = readFileSync(join(RAIZ_PROYECTO, 'scripts', 'livianos', guion), 'utf8')
      .replaceAll('{{DESTINO}}', barras(DESTINO))
      .replaceAll('{{NODO}}', NODO)
      .replaceAll('{{PUERTO}}', String(config.motor));
    poner(join(DESTINO, nombre), texto, true);
  }
  const registro = join(homedir(), 'Library', 'Logs', 'Orbis-motor.log');
  const argumentos = [NODO, '--max-semi-space-size=2', '--max-old-space-size=512', '--optimize-for-size', '--expose-gc', MOTOR];
  const variables = { CEREBRO_PUERTO: config.motor, PATH: `${dirname(NODO)}:/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin` };
  mkdirSync(dirname(AGENTE), { recursive: true });
  mkdirSync(dirname(registro), { recursive: true });
  poner(
    AGENTE,
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.orbis.motor</string>
  <key>ProgramArguments</key>
  <array>${argumentos.map((a) => `<string>${xml(a)}</string>`).join('')}</array>
  <key>EnvironmentVariables</key>
  <dict>${Object.entries(variables).map(([k, v]) => `<key>${k}</key><string>${xml(v)}</string>`).join('')}</dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>2</integer>
  <key>ExitTimeOut</key><integer>20</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>SoftResourceLimits</key><dict><key>NumberOfFiles</key><integer>8192</integer></dict>
  <key>StandardOutPath</key><string>${xml(registro)}</string>
  <key>StandardErrorPath</key><string>${xml(registro)}</string>
</dict>
</plist>
`,
  );
  // la configuración con el puerto tiene que estar escrita antes de que alguien lo busque
  poner(CONFIG, `${JSON.stringify(config, null, 2)}\n`);
  const cargado = launchctl('print', `${dominio}/com.orbis.motor`).status === 0 && casaDeVerdad;
  if (cargado) launchctl('bootout', `${dominio}/com.orbis.motor`);
  for (let i = 0; i < 20; i++) {
    // al quitarlo, launchd tarda un momento en soltarlo: mientras tanto no deja cargarlo otra vez
    if (launchctl('bootstrap', dominio, AGENTE).status === 0) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  if (casaDeVerdad && !(await motorContesta(20000))) {
    console.error(`El motor no contestó en 20 segundos (detalle en ${registro}). No se cambió nada en Claude Code: lo que había sigue andando.`);
    process.exit(1);
  }
  paso(`Motor encendido en 127.0.0.1:${config.motor} (arranca con el Mac y se levanta solo si se cae)`);
  const enlace = join(homedir(), '.local', 'bin', 'cerebro');
  if (existsSync(dirname(enlace))) {
    poner(enlace, `#!/bin/sh\nexec "${barras(DESTINO)}/cerebro" "$@"\n`, true);
    paso('Comando `cerebro` en ~/.local/bin');
  }
} else if (existsSync(AGENTE)) {
  launchctl('bootout', `${dominio}/com.orbis.motor`);
  rmSync(AGENTE, { force: true });
  for (const f of ['orbis-motor.mjs', 'cerebro', 'gancho', 'mcp']) rmSync(join(DESTINO, f), { force: true });
  paso('Motor apagado y quitado (para ponerlo: npm run instalar -- --motor)');
}

const dirSkill = join(CLAUDE, 'skills', 'cerebro');
mkdirSync(dirSkill, { recursive: true });
const skill = readFileSync(join(RAIZ_PROYECTO, 'skill', 'cerebro', 'SKILL.md'), 'utf8').replaceAll('{{CEREBRO}}', conMotor ? barras(join(DESTINO, 'cerebro')) : `node "${barras(CLI)}"`);
writeFileSync(join(dirSkill, 'SKILL.md'), skill, 'utf8');
paso('Skill /cerebro instalada');

let memoriaApagada = config.memoriaApagada === true;
if (conHooks && !existsSync(SETTINGS)) writeFileSync(SETTINGS, '{}\n', 'utf8');
if (existsSync(SETTINGS)) {
  const settings = JSON.parse(readFileSync(SETTINGS, 'utf8'));
  if (!existsSync(`${SETTINGS}.antes-de-cerebro`)) copyFileSync(SETTINGS, `${SETTINGS}.antes-de-cerebro`);
  let quitados = 0;
  for (const evento of Object.keys(settings.hooks ?? {})) {
    settings.hooks[evento] = settings.hooks[evento]
      .map((g) => {
        // los propios se quitan siempre y se vuelven a poner abajo si van: así no se duplican
        const hooks = (g.hooks ?? []).filter((h) => !esPropio(h) && !FIRMAS_HOOKS_VIEJOS.some((f) => h.command?.includes(f)));
        quitados += (g.hooks ?? []).filter((h) => FIRMAS_HOOKS_VIEJOS.some((f) => h.command?.includes(f))).length;
        return { ...g, hooks };
      })
      .filter((g) => g.hooks.length > 0);
    if (settings.hooks[evento].length === 0) delete settings.hooks[evento];
  }
  if (conHooks) {
    copiar(hooksCompilados, HOOKS);
    // con motor, el aviso le llega por http y no se arranca nada; SessionStart solo admite programas, y al compactar
    // Claude Code usa lo que el programa escribe: esos dos van por el guion liviano
    const programa = (accion, timeout) => ({ type: 'command', command: conMotor ? `/bin/sh "${barras(DESTINO)}/gancho" ${accion}` : `${nodoCitado} "${barras(HOOKS)}" ${accion}`, timeout });
    const hook = (accion, timeout) =>
      conMotor ? { type: 'http', url: `http://127.0.0.1:${config.motor}/agentes/gancho/${accion}`, headers: { 'X-Orbis': '1' }, timeout: 3 } : programa(accion, timeout);
    const agregar = (evento, grupo) => {
      settings.hooks ??= {};
      (settings.hooks[evento] ??= []).push(grupo);
    };
    agregar('SessionStart', { matcher: 'startup|resume|clear|compact|fork', hooks: [programa('reglas', 8), programa('inicio', 8)] });
    agregar('UserPromptSubmit', { hooks: [hook('mensaje', 5)] });
    agregar('PreToolUse', { matcher: 'Agent|Task', hooks: [hook('encargo', 5)] });
    agregar('PostToolUse', { matcher: 'Read|Edit|Write|MultiEdit|NotebookEdit|Bash', hooks: [hook('herramienta', 5)] });
    agregar('PostToolUseFailure', { matcher: 'Bash', hooks: [hook('fallo', 5)] });
    agregar('SubagentStart', { hooks: [hook('reglas', 5), hook('subagente', 5)] });
    agregar('Stop', { hooks: [hook('cierre', 5)] });
    agregar('PreCompact', { matcher: 'manual|auto', hooks: [programa('compactar', 8)] });
    paso(`Hooks instalados${conMotor ? ' (los atiende el motor)' : ''}: reglas y lo vigente al empezar, notas con cada mensaje y por archivo, errores conocidos, ayudantes, recordar guardar`);
  } else if (existsSync(HOOKS)) {
    rmSync(HOOKS, { force: true });
    paso('Hooks quitados (para ponerlos: npm run instalar -- --hooks)');
  }
  if (settings.hooks && Object.keys(settings.hooks).length === 0) delete settings.hooks;
  if (process.argv.includes('--apagar-memoria') && settings.autoMemoryEnabled !== false) {
    // se anota cómo estaba para que desinstalar lo deje igual
    config.memoriaAntes = settings.autoMemoryEnabled ?? null;
    config.memoriaApagada = true;
    memoriaApagada = true;
    settings.autoMemoryEnabled = false;
    paso('Memoria propia de Claude Code apagada (autoMemoryEnabled: false)');
  }
  poner(SETTINGS, `${JSON.stringify(settings, null, 2)}\n`);
  if (quitados) paso(`Quitados ${quitados} hooks de versiones anteriores (la política los ignora)`);
}
poner(CONFIG, `${JSON.stringify(config, null, 2)}\n`);

// MCP: Claude Code lo registra con su propio comando (no se edita ~/.claude.json a mano: lo reescriben las sesiones
// abiertas), y así cada sesión tiene el suyo, que sabe en qué proyecto está.
//
// El chat de la app lee claude_desktop_config.json, pero la pestaña Code también carga ese archivo, y el de ahí le gana al
// de la sesión: uno solo para todas, abierto en `/`, que no sabe de qué proyecto le hablan ni qué ha leído cada una. Por
// eso ahí solo va si se pide con --escritorio, y si quedó de antes se quita.
const MCP = join(DESTINO, 'cerebro-mcp.mjs');
let claude;
const claudeMcp = (...args) => spawnSync((claude ??= binarioClaude()), ['mcp', ...args], { encoding: 'utf8', shell: process.platform === 'win32' });
const escritorio =
  process.platform === 'win32'
    ? join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'Claude', 'claude_desktop_config.json')
    : process.platform === 'darwin'
      ? join(homedir(), 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
      : join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'Claude', 'claude_desktop_config.json');
function quitarDelChat() {
  if (!existsSync(escritorio)) return false;
  const actual = leerJson(escritorio);
  if (!actual.mcpServers?.orbis) return false;
  delete actual.mcpServers.orbis;
  poner(escritorio, `${JSON.stringify(actual, null, 2)}\n`);
  return true;
}
if (conMcp) {
  copiar(mcpCompilado, MCP);
  const programaMcp = conMotor ? ['/bin/sh', `${barras(DESTINO)}/mcp`] : [NODO, barras(MCP)];
  claudeMcp('remove', '--scope', 'user', 'orbis');
  const r = claudeMcp('add', '--scope', 'user', 'orbis', '--', ...programaMcp);
  if (r.status === 0) paso('Servidor MCP "orbis" registrado en Claude Code (todas tus sesiones)');
  else paso(`No se pudo registrar el MCP en Claude Code. Hazlo a mano: claude mcp add --scope user orbis -- ${programaMcp.map((x) => `"${x}"`).join(' ')}`);
  if (!config.escritorio) {
    // si no quedó registrado arriba, el del chat es el único que hay: no se toca
    if (r.status === 0 && quitarDelChat()) paso('Quitado del chat de la app de Claude: tapaba al de cada sesión (vale al cerrar y volver a abrir la app)');
  } else if (existsSync(dirname(escritorio))) {
    const actual = leerJson(escritorio);
    if (existsSync(escritorio) && !existsSync(`${escritorio}.antes-de-cerebro`)) copyFileSync(escritorio, `${escritorio}.antes-de-cerebro`);
    actual.mcpServers = { ...(actual.mcpServers ?? {}), orbis: conMotor ? { command: '/bin/sh', args: [join(DESTINO, 'mcp')] } : { command: process.execPath, args: [MCP] } };
    poner(escritorio, `${JSON.stringify(actual, null, 2)}\n`);
    paso('Servidor MCP "orbis" agregado al chat de la app de Claude (reiníciala para verlo). Ojo: en la pestaña Code tapa al de cada sesión');
  }
} else if (existsSync(MCP)) {
  claudeMcp('remove', '--scope', 'user', 'orbis');
  quitarDelChat();
  rmSync(MCP, { force: true });
  paso('Servidor MCP quitado (para ponerlo: npm run instalar -- --mcp)');
}

// El mapa del cerebro personal se importa en todas las sesiones (cómo trabaja el usuario)
const personal = existsSync(RAIZ_CEREBROS)
  ? readdirSync(RAIZ_CEREBROS).find((n) => leerJson(join(RAIZ_CEREBROS, n, 'cerebro.json')).personal === true)
  : undefined;
const importPersonal = personal
  ? `\n@${barras(join(RAIZ_CEREBROS, personal, 'MAPA.md'))}\n`
  : '';

// Este bloque se carga en todas las sesiones: cada línea se paga siempre. El detalle vive en la skill.
const comandoCorto = conMotor ? barras(join(DESTINO, 'cerebro')) : comando;
const BLOQUE_GLOBAL = `${INICIO}
## Orbis: la memoria entre sesiones

Cada proyecto tiene un «cerebro»: notas cortas que dejaron las sesiones anteriores y el usuario. Es el de la línea \`Cerebro: <nombre>\` de su \`CLAUDE.md\`; el personal vale en todos. Se usa con las herramientas \`mcp__orbis__*\` o, desde Bash, con \`${comandoCorto} <orden> <cerebro>\` (la skill \`/cerebro\` tiene el detalle).

- Al empezar una tarea, \`buscar\` con sus palabras antes de recorrer el proyecto: ahí están las decisiones con su porqué, las trampas y en qué quedó el trabajo.
- Lo que se decide o se descubre y otra sesión necesitaría, si no está en el código, se guarda en el momento: \`editar\` si ya hay nota del tema, \`escribir\` si no.
- ${
  memoriaApagada
    ? 'La memoria propia de Claude Code está apagada: todo lo que deba recordarse va al cerebro.'
    : 'El cerebro es la memoria que el usuario ve. La memoria propia de Claude Code solo guarda un apuntador a él.'
}
${importPersonal}${FIN}`;

const actual = existsSync(CLAUDE_MD) ? readFileSync(CLAUDE_MD, 'utf8') : '';
if (actual && !existsSync(`${CLAUDE_MD}.antes-de-cerebro`)) copyFileSync(CLAUDE_MD, `${CLAUDE_MD}.antes-de-cerebro`);
const patron = new RegExp(`${INICIO}[\\s\\S]*?${FIN}`);
const nuevo = patron.test(actual) ? actual.replace(patron, () => BLOQUE_GLOBAL) : `${actual.trimEnd()}${actual ? '\n\n' : ''}${BLOQUE_GLOBAL}\n`;
poner(CLAUDE_MD, nuevo);
paso('Instrucciones globales en ~/.claude/CLAUDE.md');
if (personal) paso(`Mapa del cerebro personal "${personal}" importado en todas las sesiones`);
if (personal && !existsSync(join(RAIZ_CEREBROS, personal, 'MAPA.md'))) paso(`Falta su MAPA.md: corre ${comando} regenerar ${personal}`);

console.log('\nListo. Las sesiones nuevas de Claude Code ya lo usan. Comprueba con:');
console.log(`  ${comandoCorto} ${conMotor ? 'motor' : 'listar'}`);
