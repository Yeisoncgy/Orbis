#!/bin/bash
# Pone Orbis como aplicación del Mac, con su logo: ~/Applications/Orbis.app (se abre desde Spotlight, Launchpad
# o el Dock) y el comando `orbis` en ~/.local/bin. Idempotente.
#   npm run instalar:mac                 la app y el comando
#   npm run instalar:mac -- --revision   además, la revisión diaria de los cerebros (launchd, 8:00)
#   npm run instalar:mac -- --quitar     lo deshace (no toca los cerebros)
set -euo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP="$HOME/Applications/Orbis.app"
COMANDO="$HOME/.local/bin/orbis"
LOGO="$RAIZ/docs/orbis-logo.png"
AGENTE="$HOME/Library/LaunchAgents/com.orbis.revision.plist"

quitar_revision() {
  [ -f "$AGENTE" ] || return 0
  launchctl bootout "gui/$(id -u)" "$AGENTE" >/dev/null 2>&1 || true
  rm -f "$AGENTE"
}

if [ "${1:-}" = "--quitar" ]; then
  quitar_revision
  rm -rf "$APP"
  rm -f "$COMANDO"
  echo "- Orbis quitado de Aplicaciones (los cerebros no se tocan)."
  exit 0
fi

chmod +x "$RAIZ/scripts/orbis-mac.sh"

# La app es un guion mínimo de AppleScript que llama al lanzador: así macOS la trata como una aplicación de verdad.
mkdir -p "$HOME/Applications"
rm -rf "$APP"
osacompile -o "$APP" -e "do shell script quoted form of \"$RAIZ/scripts/orbis-mac.sh\" & \" >/dev/null 2>&1 &\""
# Logo en los tamaños que pide un .icns
ICONOS="$(mktemp -d)/orbis.iconset"
mkdir -p "$ICONOS"
for t in 16 32 128 256 512; do
  sips -z "$t" "$t" "$LOGO" --out "$ICONOS/icon_${t}x${t}.png" >/dev/null
  sips -z "$((t * 2))" "$((t * 2))" "$LOGO" --out "$ICONOS/icon_${t}x${t}@2x.png" >/dev/null
done
iconutil -c icns "$ICONOS" -o "$APP/Contents/Resources/applet.icns"
rm -rf "$(dirname "$ICONOS")"
# Sin icono propio en el Dock mientras corre: la ventana es la de Chrome y el guion termina enseguida
/usr/libexec/PlistBuddy -c "Add :LSUIElement bool true" "$APP/Contents/Info.plist" >/dev/null 2>&1 || /usr/libexec/PlistBuddy -c "Set :LSUIElement true" "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleName Orbis" "$APP/Contents/Info.plist" >/dev/null 2>&1 || true
codesign --force --sign - "$APP" >/dev/null 2>&1 || true
touch "$APP"
echo "- Orbis.app en ~/Applications"

mkdir -p "$(dirname "$COMANDO")"
printf '%s\n' '#!/bin/bash' "exec \"$RAIZ/scripts/orbis-mac.sh\" \"\$@\"" >"$COMANDO"
chmod +x "$COMANDO"
echo "- Comando orbis en ~/.local/bin"

# Revisión diaria de los cerebros (alias, rutas, verificar, consolidar, podar y copia a discos externos con una
# carpeta Orbis-respaldo). Si el Mac dormía a las 8:00, launchd la corre al despertar.
if [ "${1:-}" = "--revision" ]; then
  NODE="$(command -v node)"
  CLI="$HOME/.claude/cerebro/cerebro.mjs"
  [ -f "$CLI" ] || { echo "Falta $CLI: corre antes npm run instalar"; exit 1; }
  quitar_revision
  mkdir -p "$(dirname "$AGENTE")"
  cat >"$AGENTE" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.orbis.revision</string>
  <key>ProgramArguments</key>
  <array><string>$NODE</string><string>$CLI</string><string>revision</string></array>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>8</integer><key>Minute</key><integer>0</integer></dict>
  <key>ProcessType</key><string>Background</string>
  <key>LowPriorityIO</key><true/>
  <key>Nice</key><integer>10</integer>
  <key>StandardOutPath</key><string>$HOME/Library/Logs/Orbis-revision.log</string>
  <key>StandardErrorPath</key><string>$HOME/Library/Logs/Orbis-revision.log</string>
</dict>
</plist>
PLIST
  launchctl bootstrap "gui/$(id -u)" "$AGENTE"
  echo "- Revisión diaria programada (8:00, o al despertar el Mac)"
fi

echo
echo "Listo. Abre Orbis desde Spotlight (⌘ Espacio, «Orbis») o arrástrala al Dock desde ~/Applications."
