// Conecta Cerebro a Claude Code. Idempotente. Copia archivos y edita JSON/Markdown; el único proceso que lanza es
// `claude mcp`, y solo con --mcp.
//   npm run instalar                              CLI en ~/.claude/cerebro, skill e instrucciones globales
//   npm run instalar -- --raiz "D:\Cerebros"      dónde viven los cerebros (por defecto, donde ya estén)
//   npm run instalar -- --respaldo "E:\Respaldo"  dónde va la copia diaria (lo ideal: otro disco)
//   npm run instalar -- --apagar-memoria          además apaga la memoria propia de Claude Code
//   npm run instalar -- --hooks                   además instala los hooks (solo donde la cuenta los permite)
//   npm run instalar -- --sin-hooks               quita los hooks y deja solo el CLI
//   npm run instalar -- --mcp                     además registra el servidor MCP "orbis" (Claude Code y app de escritorio)
//   npm run instalar -- --sin-mcp                 lo quita
// Para quitarlo todo: npm run desinstalar
// Por defecto sin hooks ni MCP: la política corporativa (allowManagedHooksOnly) los ignora. Con --hooks (equipos
// personales) se agregan los hooks que llaman a cerebro-hooks.mjs; la elección queda en config.json.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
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
const FIRMA_HOOKS = 'cerebro-hooks.mjs';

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

const cli = join(RAIZ_PROYECTO, 'dist', 'cerebro.mjs');
if (!existsSync(cli)) {
  console.error('Falta dist/cerebro.mjs. Corre primero: npm run build');
  process.exit(1);
}

mkdirSync(DESTINO, { recursive: true });
copyFileSync(cli, CLI);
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

const dirSkill = join(CLAUDE, 'skills', 'cerebro');
mkdirSync(dirSkill, { recursive: true });
const skill = readFileSync(join(RAIZ_PROYECTO, 'skill', 'cerebro', 'SKILL.md'), 'utf8').replaceAll('{{CEREBRO}}', barras(CLI));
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
        const hooks = (g.hooks ?? []).filter((h) => ![...FIRMAS_HOOKS_VIEJOS, FIRMA_HOOKS].some((f) => h.command?.includes(f)));
        quitados += (g.hooks ?? []).filter((h) => FIRMAS_HOOKS_VIEJOS.some((f) => h.command?.includes(f))).length;
        return { ...g, hooks };
      })
      .filter((g) => g.hooks.length > 0);
    if (settings.hooks[evento].length === 0) delete settings.hooks[evento];
  }
  if (conHooks) {
    copyFileSync(hooksCompilados, HOOKS);
    const hook = (accion, timeout) => ({ type: 'command', command: `${nodoCitado} "${barras(HOOKS)}" ${accion}`, timeout });
    const agregar = (evento, grupo) => {
      settings.hooks ??= {};
      (settings.hooks[evento] ??= []).push(grupo);
    };
    agregar('SessionStart', { matcher: 'startup|resume|clear|compact', hooks: [hook('inicio', 15)] });
    agregar('UserPromptSubmit', { hooks: [hook('mensaje', 10)] });
    agregar('PostToolUse', { matcher: 'Read|Edit|Write|MultiEdit|NotebookEdit|Bash', hooks: [hook('herramienta', 10)] });
    agregar('PostToolUseFailure', { matcher: 'Bash', hooks: [hook('fallo', 10)] });
    agregar('SubagentStart', { hooks: [hook('subagente', 10)] });
    agregar('Stop', { hooks: [hook('cierre', 15)] });
    agregar('PreCompact', { matcher: 'manual|auto', hooks: [hook('compactar', 10)] });
    paso('Hooks instalados: mapa al iniciar, notas en cada mensaje, notas por archivo, marcas al editar, errores conocidos, subagentes, recordar guardar');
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
  writeFileSync(SETTINGS, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
  if (quitados) paso(`Quitados ${quitados} hooks de versiones anteriores (la política los ignora)`);
}
writeFileSync(CONFIG, `${JSON.stringify(config, null, 2)}\n`, 'utf8');

// MCP: Claude Code lo registra con su propio comando (no se edita ~/.claude.json a mano: lo reescriben las sesiones
// abiertas). La app de escritorio lee claude_desktop_config.json; ahí node va con ruta completa porque la app,
// abierta desde el menú, no carga el PATH de la terminal.
const MCP = join(DESTINO, 'cerebro-mcp.mjs');
let claude;
const claudeMcp = (...args) => spawnSync((claude ??= binarioClaude()), ['mcp', ...args], { encoding: 'utf8', shell: process.platform === 'win32' });
const escritorio =
  process.platform === 'win32'
    ? join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'Claude', 'claude_desktop_config.json')
    : process.platform === 'darwin'
      ? join(homedir(), 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
      : join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'Claude', 'claude_desktop_config.json');
if (conMcp) {
  copyFileSync(mcpCompilado, MCP);
  claudeMcp('remove', '--scope', 'user', 'orbis');
  const r = claudeMcp('add', '--scope', 'user', 'orbis', '--', NODO, barras(MCP));
  if (r.status === 0) paso('Servidor MCP "orbis" registrado en Claude Code (todas tus sesiones)');
  else paso(`No se pudo registrar el MCP en Claude Code. Hazlo a mano: claude mcp add --scope user orbis -- ${nodoCitado} "${barras(MCP)}"`);
  if (existsSync(dirname(escritorio))) {
    const actual = leerJson(escritorio);
    if (existsSync(escritorio) && !existsSync(`${escritorio}.antes-de-cerebro`)) copyFileSync(escritorio, `${escritorio}.antes-de-cerebro`);
    actual.mcpServers = { ...(actual.mcpServers ?? {}), orbis: { command: process.execPath, args: [MCP] } };
    writeFileSync(escritorio, `${JSON.stringify(actual, null, 2)}\n`, 'utf8');
    paso('Servidor MCP "orbis" agregado a la app de escritorio de Claude (reiníciala para verlo)');
  }
} else if (existsSync(MCP)) {
  claudeMcp('remove', '--scope', 'user', 'orbis');
  if (existsSync(escritorio)) {
    const actual = leerJson(escritorio);
    if (actual.mcpServers?.orbis) {
      delete actual.mcpServers.orbis;
      writeFileSync(escritorio, `${JSON.stringify(actual, null, 2)}\n`, 'utf8');
    }
  }
  rmSync(MCP, { force: true });
  paso('Servidor MCP quitado (para ponerlo: npm run instalar -- --mcp)');
}

// El mapa del cerebro personal se importa en todas las sesiones (cómo trabaja el usuario)
const personal = existsSync(RAIZ_CEREBROS)
  ? readdirSync(RAIZ_CEREBROS).find((n) => leerJson(join(RAIZ_CEREBROS, n, 'cerebro.json')).personal === true)
  : undefined;
const importPersonal = personal
  ? `\nMapa del cerebro personal \`${personal}\` (cómo trabaja el usuario):\n\n@${barras(join(RAIZ_CEREBROS, personal, 'MAPA.md'))}\n`
  : '';

// Este bloque se carga en todas las sesiones: cada línea se paga siempre. El detalle vive en la skill.
const BLOQUE_GLOBAL = `${INICIO}
## Cerebro (memoria entre sesiones)

- Lo aprendido en una sesión vive en un cerebro: \`${comando} <comando> <cerebro>\` desde Bash. El detalle está en la skill \`/cerebro\`.
- **Al empezar una tarea:** si el \`CLAUDE.md\` del proyecto dice \`Cerebro: <nombre>\`, corre \`buscar <nombre> <palabras de la tarea>\` y \`leer\` lo que salga, antes de explorar el repositorio.
- **Antes de terminar** una sesión en la que se decidió o se descubrió algo: \`cerrar <nombre>\`.
- ${
  memoriaApagada
    ? 'La memoria propia de Claude Code está apagada: todo lo que deba recordarse va al cerebro.'
    : 'El cerebro es la memoria que el usuario ve y revisa. En `~/.claude/projects/*/memory/` deja solo un apuntador al cerebro del proyecto; el conocimiento va al cerebro.'
}
${importPersonal}${FIN}`;

const actual = existsSync(CLAUDE_MD) ? readFileSync(CLAUDE_MD, 'utf8') : '';
if (actual && !existsSync(`${CLAUDE_MD}.antes-de-cerebro`)) copyFileSync(CLAUDE_MD, `${CLAUDE_MD}.antes-de-cerebro`);
const patron = new RegExp(`${INICIO}[\\s\\S]*?${FIN}`);
const nuevo = patron.test(actual) ? actual.replace(patron, () => BLOQUE_GLOBAL) : `${actual.trimEnd()}${actual ? '\n\n' : ''}${BLOQUE_GLOBAL}\n`;
writeFileSync(CLAUDE_MD, nuevo, 'utf8');
paso('Instrucciones globales en ~/.claude/CLAUDE.md');
if (personal) paso(`Mapa del cerebro personal "${personal}" importado en todas las sesiones`);
if (personal && !existsSync(join(RAIZ_CEREBROS, personal, 'MAPA.md'))) paso(`Falta su MAPA.md: corre ${comando} regenerar ${personal}`);

console.log('\nListo. Las sesiones nuevas de Claude Code ya lo usan. Comprueba con:');
console.log(`  ${comando} listar`);
