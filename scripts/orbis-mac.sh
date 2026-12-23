#!/bin/bash
# Abre Orbis en el Mac sin terminal (lo usa Orbis.app; la instala scripts/instalar-mac.sh).
# Lo normal es que el motor ya esté encendido (launchd, com.orbis.motor) y solo haya que abrir la ventana, que es una
# propia de Chrome, sin barras. Si no hay motor instalado, levanta un servidor que se apaga solo 3 minutos después de
# cerrarla. Registro: ~/Library/Logs/Orbis-motor.log, o ~/Library/Logs/Orbis.log sin motor.
# Con una terminal a la vista: npm run app:abrir
#
# Variables (opcionales): CEREBRO_PUERTO (4810), CEREBRO_RAIZ, ORBIS_NAVEGADOR (chrome | predeterminado | ninguno)
set -uo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PUERTO="${CEREBRO_PUERTO:-4810}"
URL="http://127.0.0.1:$PUERTO"
LOG="$HOME/Library/Logs/Orbis.log"
mkdir -p "$(dirname "$LOG")"
CANDADO="${TMPDIR:-/tmp}/orbis-arranque.lock"

avisar() {  # avisar "texto": notificación del sistema (y por la terminal)
  echo "Orbis: $1" >&2
  osascript -e 'on run a' -e 'display notification (item 1 of a) with title "Orbis"' -e 'end run' "$1" >/dev/null 2>&1
  return 0
}

# Una app abierta desde el Dock no carga el perfil de la terminal: node puede no estar en el PATH.
NODE=""
for candidato in "$(command -v node 2>/dev/null)" "$HOME/.local/node24/bin/node" /opt/homebrew/bin/node /usr/local/bin/node \
  $(ls -1d "${NVM_DIR:-$HOME/.nvm}"/versions/node/v*/bin/node 2>/dev/null | sort -V | tail -n 1); do
  [ -n "$candidato" ] && [ -x "$candidato" ] || continue
  if [ "$("$candidato" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)" -ge 24 ]; then NODE="$candidato"; break; fi
done
if [ -z "$NODE" ]; then
  avisar "No encuentro Node.js 24 o superior."
  exit 1
fi
export PATH="$(dirname "$NODE"):/usr/bin:/bin:/usr/sbin:/sbin"
cd "$RAIZ" || exit 1

sano() { curl -fsS --max-time 2 "$URL/api/salud" 2>/dev/null | grep -q '"cerebro-app"'; }

# Candado: dos clics seguidos en el Dock no arrancan dos servidores (mkdir es atómico; uno viejo se descarta)
if ! mkdir "$CANDADO" 2>/dev/null; then
  if [ -n "$(find "$CANDADO" -maxdepth 0 -mmin +3 2>/dev/null)" ]; then rmdir "$CANDADO" 2>/dev/null; mkdir "$CANDADO" 2>/dev/null || exit 0; else exit 0; fi
fi
trap 'rmdir "$CANDADO" 2>/dev/null' EXIT

MOTOR="$HOME/Library/LaunchAgents/com.orbis.motor.plist"
if ! sano && [ -f "$MOTOR" ]; then
  launchctl bootstrap "gui/$(id -u)" "$MOTOR" >/dev/null 2>&1 || launchctl kickstart "gui/$(id -u)/com.orbis.motor" >/dev/null 2>&1
  for _ in $(seq 1 60); do sano && break; sleep 0.25; done
fi

if ! sano; then
  if [ ! -f node_modules/.package-lock.json ]; then
    avisar "Primera vez: instalando lo que necesita. Se abre sola al terminar."
    npm ci --no-audit --no-fund >"$LOG" 2>&1 || { avisar "No se pudieron instalar las dependencias. Detalle en $LOG"; exit 1; }
  fi
  if [ ! -f dist/app/index.html ]; then
    npm run build:app >>"$LOG" 2>&1 || { avisar "No se pudo compilar la app. Detalle en $LOG"; exit 1; }
  fi
  if curl -fsS --max-time 2 -o /dev/null "$URL" 2>/dev/null; then
    avisar "El puerto $PUERTO lo usa otra aplicación. Ciérrala o cambia CEREBRO_PUERTO."
    exit 1
  fi
  CEREBRO_APAGAR_SIN_PESTANAS_MS=180000 nohup "$NODE" servidor/servidor.ts >"$LOG" 2>&1 </dev/null &
  disown
  for _ in $(seq 1 60); do sano && break; sleep 0.25; done
  sano || { avisar "El servidor no arrancó. Detalle en $LOG"; exit 1; }
fi

CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
NAVEGADOR="${ORBIS_NAVEGADOR:-chrome}"
if [ "$NAVEGADOR" = ninguno ]; then
  exit 0  # solo el servidor
elif [ "$NAVEGADOR" = chrome ] && [ -x "$CHROME" ]; then
  "$CHROME" --app="$URL" >/dev/null 2>&1 &
  disown
else
  open "$URL"
fi
exit 0
