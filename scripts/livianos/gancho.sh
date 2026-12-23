#!/bin/sh
# Los dos avisos de Claude Code que tienen que ser un programa (al empezar y al compactar). Se los pasa al motor de Orbis;
# si el motor no está, los atiende node. Nunca hace esperar más de 3 segundos ni falla hacia afuera.
AQUI="{{DESTINO}}"
entrada=$(cat)
salida=$(printf '%s' "$entrada" | /usr/bin/curl -sS --noproxy '*' -m 3 --fail -H 'X-Orbis: 1' -H 'Content-Type: application/json' \
  --data-binary @- "http://127.0.0.1:{{PUERTO}}/agentes/gancho/$1" 2>/dev/null)
[ $? -eq 7 ] && salida=$(printf '%s' "$entrada" | "{{NODO}}" "$AQUI/cerebro-hooks.mjs" "$1" 2>/dev/null)
[ -n "$salida" ] && printf '%s\n' "$salida"
exit 0
