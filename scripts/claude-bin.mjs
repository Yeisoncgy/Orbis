// Dónde está el `claude` de Claude Code. En el Mac, quien solo usa la app de escritorio no lo tiene en el PATH:
// la app trae el suyo en ~/Library/Application Support/Claude/claude-code/<versión>/<id>/claude.app.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function binarioClaude() {
  if (spawnSync('claude', ['--version'], { encoding: 'utf8', shell: process.platform === 'win32' }).status === 0) return 'claude';
  if (process.platform !== 'darwin') return 'claude';
  const base = join(homedir(), 'Library', 'Application Support', 'Claude', 'claude-code');
  const candidatos = [];
  for (const version of listar(base)) {
    for (const id of listar(join(base, version))) {
      const ruta = join(base, version, id, 'claude.app', 'Contents', 'MacOS', 'claude');
      if (existsSync(ruta)) candidatos.push({ ruta, t: statSync(ruta).mtimeMs });
    }
  }
  // el más reciente: la app guarda una carpeta por versión
  return candidatos.sort((a, b) => b.t - a.t)[0]?.ruta ?? 'claude';
}

function listar(dir) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}
