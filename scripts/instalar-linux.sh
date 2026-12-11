#!/usr/bin/env bash
# Pone Orbis en el menú de aplicaciones y en el dock de GNOME, con su logo. Idempotente.
#   npm run instalar:linux              icono, lanzador y dock
#   npm run instalar:linux -- --quitar  lo deshace (no toca los cerebros)
set -euo pipefail

RAIZ="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/.." && pwd)"
APPS="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
ICONOS="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor"
DESKTOP="$APPS/orbis.desktop"
LOGO="$RAIZ/docs/orbis-logo.png"

anclado() { gsettings get org.gnome.shell favorite-apps 2>/dev/null; }

if [ "${1:-}" = "--quitar" ]; then
  rm -f "$DESKTOP"
  if command -v systemctl >/dev/null 2>&1; then
    systemctl --user disable --now orbis-revision.timer >/dev/null 2>&1 || true
    rm -f "${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/orbis-revision.service" "${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/orbis-revision.timer"
    systemctl --user daemon-reload
  fi
  for t in 16 24 32 48 64 128 256 512; do rm -f "$ICONOS/${t}x${t}/apps/orbis.png"; done
  if command -v gsettings >/dev/null 2>&1; then
    nuevas="$(anclado | sed "s/, 'orbis.desktop'//; s/'orbis.desktop', //; s/'orbis.desktop'//")"
    gsettings set org.gnome.shell favorite-apps "$nuevas"
  fi
  update-desktop-database "$APPS" >/dev/null 2>&1 || true
  echo "- Orbis quitado del menú y del dock."
  exit 0
fi

chmod +x "$RAIZ/scripts/orbis.sh"

# Logo en todos los tamaños que pide el tema de iconos
for t in 16 24 32 48 64 128 256 512; do
  mkdir -p "$ICONOS/${t}x${t}/apps"
  if command -v convert >/dev/null 2>&1; then
    convert "$LOGO" -resize "${t}x${t}" "$ICONOS/${t}x${t}/apps/orbis.png"
  else
    cp "$LOGO" "$ICONOS/${t}x${t}/apps/orbis.png"
  fi
done
gtk-update-icon-cache -q -t "$ICONOS" >/dev/null 2>&1 || true
echo "- Logo instalado en $ICONOS"

mkdir -p "$APPS"
cat >"$DESKTOP" <<EOF
[Desktop Entry]
Type=Application
Version=1.5
Name=Orbis
GenericName=Memoria de agentes
Comment=La memoria de tus agentes de Claude Code, a la vista
Exec="$RAIZ/scripts/orbis.sh"
Icon=orbis
Terminal=false
StartupNotify=true
StartupWMClass=orbis
Categories=Development;
Keywords=cerebro;memoria;notas;claude;agentes;
EOF
chmod +x "$DESKTOP"
update-desktop-database "$APPS" >/dev/null 2>&1 || true
echo "- Lanzador en $DESKTOP"

if command -v gsettings >/dev/null 2>&1; then
  actual="$(anclado)"
  if [[ "$actual" != *"'orbis.desktop'"* ]]; then
    if [ "$actual" = "@as []" ] || [ -z "$actual" ]; then nuevas="['orbis.desktop']"; else nuevas="${actual%]}, 'orbis.desktop']"; fi
    gsettings set org.gnome.shell favorite-apps "$nuevas"
  fi
  echo "- Anclado al dock"
fi
# Revisión diaria de los cerebros (alias, rutas, verificar, consolidar, podar y copia a discos externos con una
# carpeta Orbis-respaldo). Persistent=true: si el equipo estaba apagado a la hora, corre al encenderlo.
if command -v systemctl >/dev/null 2>&1; then
  UNIDADES="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
  NODE="$(command -v node)"
  mkdir -p "$UNIDADES"
  printf '%s\n' '[Unit]' 'Description=Orbis: revisión diaria de los cerebros' '' '[Service]' 'Type=oneshot' \
    "ExecStart=\"$NODE\" \"$HOME/.claude/cerebro/cerebro.mjs\" revision" 'Nice=10' >"$UNIDADES/orbis-revision.service"
  printf '%s\n' '[Unit]' 'Description=Orbis: revisión diaria de los cerebros' '' '[Timer]' 'OnCalendar=*-*-* 08:00:00' \
    'OnStartupSec=10min' 'Persistent=true' '' '[Install]' 'WantedBy=timers.target' >"$UNIDADES/orbis-revision.timer"
  systemctl --user daemon-reload
  systemctl --user enable --now orbis-revision.timer >/dev/null 2>&1 && echo "- Revisión diaria programada (8:00 y al encender)"
fi

echo
echo "Listo. Abre Orbis desde el dock o desde el menú de aplicaciones."
