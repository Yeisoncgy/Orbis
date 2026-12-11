#!/usr/bin/env bash
# Abre Orbis en Linux sin terminal (lo usa el icono del dock; lo instala scripts/instalar-linux.sh).
# Si el servidor ya corre, solo trae la ventana; si no, lo levanta, abre una ventana propia de Firefox con el icono
# de Orbis y el servidor se apaga solo 3 minutos después de cerrar la última pestaña.
# Con una terminal a la vista: npm run app:abrir
#
# Variables (opcionales): CEREBRO_PUERTO (4810), CEREBRO_RAIZ, ORBIS_NAVEGADOR (firefox | xdg-open)
set -uo pipefail

PATH="${PATH:+$PATH:}/usr/local/bin:/usr/bin:/bin"
RAIZ="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/.." && pwd)"
PUERTO="${CEREBRO_PUERTO:-4810}"
URL="http://127.0.0.1:$PUERTO"
DATOS="${XDG_STATE_HOME:-$HOME/.local/state}/orbis"
LOG="$DATOS/servidor.log"
PERFIL="$DATOS/ventana-firefox"   # perfil propio: ventana dedicada, separada del Firefox de diario
CLASE="orbis"                     # = nombre del .desktop, así el dock agrupa la ventana bajo el icono de Orbis
ICONO="$RAIZ/docs/orbis-logo.png"
mkdir -p "$DATOS"

avisar() {  # avisar "texto": notificación de escritorio (y por la terminal)
  echo "Orbis: $1" >&2
  command -v notify-send >/dev/null 2>&1 && notify-send -a Orbis -i "$ICONO" --urgency=critical "Orbis no pudo abrir" "$1" >/dev/null 2>&1
  return 0
}

# El dock no carga el perfil de la terminal: si node viene de nvm no está en el PATH.
NODE="$(command -v node 2>/dev/null || true)"
if [ -z "$NODE" ]; then
  NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
  NODE="$(ls -1d "$NVM_DIR"/versions/node/v*/bin/node 2>/dev/null | sort -V | tail -n 1)"
fi
if [ -z "$NODE" ] || [ ! -x "$NODE" ]; then
  avisar "No encuentro Node.js. Instala Node 24 o superior."
  exit 1
fi
export PATH="$(dirname "$NODE"):$PATH"
if [ "$("$NODE" -p 'process.versions.node.split(".")[0]')" -lt 24 ]; then
  avisar "Orbis necesita Node.js 24 o superior y este equipo tiene la $("$NODE" -v)."
  exit 1
fi
cd "$RAIZ" || exit 1

sano() { curl -fsS --max-time 2 "$URL/api/salud" 2>/dev/null | grep -q '"cerebro-app"'; }

# Candado: dos clics seguidos en el dock no arrancan dos servidores
exec 9>"$DATOS/arranque.lock"
flock -w 120 9 || { avisar "Otro arranque sigue en curso."; exit 1; }

if ! sano; then
  if [ ! -f node_modules/.package-lock.json ]; then
    notify-send -a Orbis -i "$ICONO" "Orbis" "Primera vez: instalando lo que necesita. Se abre sola al terminar." 2>/dev/null
    npm ci --no-audit --no-fund >"$LOG" 2>&1 || { avisar "No se pudieron instalar las dependencias. Detalle en $LOG"; exit 1; }
  fi
  if [ ! -f dist/app/index.html ]; then
    npm run build:app >>"$LOG" 2>&1 || { avisar "No se pudo compilar la app. Detalle en $LOG"; exit 1; }
  fi
  if curl -fsS --max-time 2 -o /dev/null "$URL" 2>/dev/null; then
    avisar "El puerto $PUERTO lo usa otra aplicación. Ciérrala o cambia CEREBRO_PUERTO."
    exit 1
  fi
  CEREBRO_APAGAR_SIN_PESTANAS_MS=180000 setsid -f "$NODE" servidor/servidor.ts >"$LOG" 2>&1 </dev/null 9>&-
  for _ in $(seq 1 60); do sano && break; sleep 0.25; done
  sano || { avisar "El servidor no arrancó. Detalle en $LOG"; exit 1; }
fi
flock -u 9

ventana_abierta() { pgrep -f -- "--profile $PERFIL" >/dev/null 2>&1; }

preparar_perfil() {  # preferencias de la ventana (se reescriben en cada arranque)
  mkdir -p "$PERFIL/chrome"
  cat >"$PERFIL/user.js" <<'EOF'
// Ventana de Orbis: sin pantallas de bienvenida, sin barras de navegador y sin telemetría.
user_pref("browser.shell.checkDefaultBrowser", false);
user_pref("browser.aboutwelcome.enabled", false);
user_pref("startup.homepage_welcome_url", "");
user_pref("startup.homepage_welcome_url.additional", "");
user_pref("browser.startup.homepage_override.mstone", "ignore");
user_pref("termsofuse.bypassNotification", true);
user_pref("datareporting.policy.dataSubmissionPolicyBypassNotification", true);
user_pref("datareporting.policy.dataSubmissionEnabled", false);
user_pref("datareporting.policy.firstRunURL", "");
user_pref("datareporting.healthreport.uploadEnabled", false);
user_pref("toolkit.telemetry.reportingpolicy.firstRun", false);
user_pref("browser.sessionstore.resume_from_crash", false);
user_pref("browser.tabs.warnOnClose", false);
user_pref("browser.tabs.inTitlebar", 0);
user_pref("toolkit.legacyUserProfileCustomizations.stylesheets", true);
user_pref("sidebar.revamp", false);
user_pref("sidebar.verticalTabs", false);
user_pref("browser.ml.chat.enabled", false);
user_pref("browser.translations.automaticallyPopup", false);
user_pref("browser.toolbars.bookmarks.visibility", "never");
user_pref("extensions.pocket.enabled", false);
user_pref("gfx.webrender.all", true);
user_pref("layers.acceleration.force-enabled", true);
EOF
  cat >"$PERFIL/chrome/userChrome.css" <<'EOF'
/* Ventana tipo aplicación: sin pestañas ni barra de direcciones. F5 recarga, F11 pantalla completa. */
#TabsToolbar, #nav-bar, #PersonalToolbar { visibility: collapse !important; }
EOF
}

NAVEGADOR="${ORBIS_NAVEGADOR:-firefox}"
if [ "$NAVEGADOR" = firefox ] && command -v firefox >/dev/null 2>&1; then
  if ventana_abierta; then
    exit 0  # ya está abierta: GNOME la trae al frente desde el dock
  fi
  preparar_perfil
  setsid -f firefox --class "$CLASE" --name "$CLASE" --profile "$PERFIL" --no-remote "$URL" \
    >/dev/null 2>&1 </dev/null && exit 0
fi
setsid -f xdg-open "$URL" >/dev/null 2>&1 </dev/null && exit 0
avisar "No pude abrir el navegador. Abre esta dirección: $URL"
exit 1
