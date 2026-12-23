// Quita Cerebro de Claude Code y deja la configuración como estaba. No toca los cerebros ni sus respaldos.
//   npm run desinstalar
// Borra lo que instalar.mjs copió y deshace sus ediciones; si instaló el MCP, lo quita con `claude mcp remove`.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { join } from 'node:path';
import { binarioClaude } from './claude-bin.mjs';

const CLAUDE = join(homedir(), '.claude');
const DESTINO = join(CLAUDE, 'cerebro');
const CONFIG = join(DESTINO, 'config.json');
const SETTINGS = join(CLAUDE, 'settings.json');
const CLAUDE_MD = join(CLAUDE, 'CLAUDE.md');
const INICIO = '<!-- cerebro:inicio -->';
const FIN = '<!-- cerebro:fin -->';

function paso(texto) {
  console.log(`- ${texto}`);
}

let config = {};
try {
  config = JSON.parse(readFileSync(CONFIG, 'utf8'));
} catch {
  // sin configuración: se quita lo que haya
}

if (existsSync(CLAUDE_MD)) {
  const actual = readFileSync(CLAUDE_MD, 'utf8');
  const sinBloque = actual.replace(new RegExp(`\\n*${INICIO}[\\s\\S]*?${FIN}\\n?`), '\n');
  if (sinBloque !== actual) {
    writeFileSync(CLAUDE_MD, sinBloque.trimEnd() ? `${sinBloque.trimEnd()}\n` : '', 'utf8');
    paso('Quitado el bloque de Cerebro de ~/.claude/CLAUDE.md');
  }
}

if (existsSync(SETTINGS)) {
  const settings = JSON.parse(readFileSync(SETTINGS, 'utf8'));
  let quitados = 0;
  for (const evento of Object.keys(settings.hooks ?? {})) {
    settings.hooks[evento] = settings.hooks[evento]
      .map((g) => {
        const propio = (h) => /cerebro-hooks\.mjs|cerebro\/gancho/.test(h.command ?? '') || /127\.0\.0\.1:\d+\/agentes\/gancho\//.test(h.url ?? '');
        const hooks = (g.hooks ?? []).filter((h) => !propio(h));
        quitados += (g.hooks ?? []).length - hooks.length;
        return { ...g, hooks };
      })
      .filter((g) => g.hooks.length > 0);
    if (settings.hooks[evento].length === 0) delete settings.hooks[evento];
  }
  if (quitados) {
    if (Object.keys(settings.hooks).length === 0) delete settings.hooks;
    writeFileSync(SETTINGS, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
    paso(`Quitados ${quitados} hooks de Cerebro de settings.json`);
  }
}

const agente = join(homedir(), 'Library', 'LaunchAgents', 'com.orbis.motor.plist');
if (existsSync(agente)) {
  if (homedir() === userInfo().homedir) spawnSync('launchctl', ['bootout', `gui/${process.getuid()}/com.orbis.motor`]);
  rmSync(agente, { force: true });
  const enlace = join(homedir(), '.local', 'bin', 'cerebro');
  if (existsSync(enlace) && readFileSync(enlace, 'utf8').includes('.claude/cerebro/cerebro')) rmSync(enlace, { force: true });
  paso('Motor apagado y quitado del arranque');
}

if (config.mcp) {
  spawnSync(binarioClaude(), ['mcp', 'remove', '--scope', 'user', 'orbis'], { encoding: 'utf8', shell: process.platform === 'win32' });
  const escritorio =
    process.platform === 'win32'
      ? join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'Claude', 'claude_desktop_config.json')
      : process.platform === 'darwin'
        ? join(homedir(), 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
        : join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'Claude', 'claude_desktop_config.json');
  try {
    const actual = JSON.parse(readFileSync(escritorio, 'utf8'));
    if (actual.mcpServers?.orbis) {
      delete actual.mcpServers.orbis;
      writeFileSync(escritorio, `${JSON.stringify(actual, null, 2)}\n`, 'utf8');
    }
  } catch {
    // sin app de escritorio
  }
  paso('Servidor MCP "orbis" quitado de Claude Code y de la app de escritorio');
}

if (config.memoriaApagada && existsSync(SETTINGS)) {
  const settings = JSON.parse(readFileSync(SETTINGS, 'utf8'));
  if (config.memoriaAntes === null || config.memoriaAntes === undefined) delete settings.autoMemoryEnabled;
  else settings.autoMemoryEnabled = config.memoriaAntes;
  writeFileSync(SETTINGS, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
  paso('Memoria propia de Claude Code devuelta a como estaba');
}

const dirSkill = join(CLAUDE, 'skills', 'cerebro');
if (existsSync(dirSkill)) {
  rmSync(dirSkill, { recursive: true, force: true });
  paso('Skill /cerebro quitada');
}
if (existsSync(DESTINO)) {
  rmSync(DESTINO, { recursive: true, force: true });
  paso(`CLI y ajustes quitados (${DESTINO})`);
}

console.log('\nListo. Lo que NO se tocó:');
console.log(`- tus cerebros${config.raiz ? ` (${config.raiz})` : ''} y sus respaldos${config.respaldo ? ` (${config.respaldo})` : ''};`);
console.log('- las copias settings.json.antes-de-cerebro y CLAUDE.md.antes-de-cerebro, por si quieres comparar;');
console.log('- la línea `Cerebro: <nombre>` y el `@…MAPA.md` que haya en el CLAUDE.md de cada proyecto: quítalas a mano.');
