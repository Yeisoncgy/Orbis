#!/bin/sh
# Las herramientas de Orbis para una sesión de Claude. Cada mensaje (una línea) se le pasa al motor; si el motor no está,
# lo atiende node. Así una sesión abierta gasta un par de megas y no un programa entero con todas las notas.
AQUI="{{DESTINO}}"
aqui="${CLAUDE_PROJECT_DIR:-$PWD}"
while IFS= read -r mensaje || [ -n "$mensaje" ]; do
  [ -n "$mensaje" ] || continue
  respuesta=$(printf '%s' "$mensaje" | /usr/bin/curl -sS --noproxy '*' -m 60 --fail -H 'X-Orbis: 1' -H 'Content-Type: application/json' \
    --url-query "cwd=$aqui" --url-query "sesion=$CLAUDE_CODE_SESSION_ID" --data-binary @- "http://127.0.0.1:{{PUERTO}}/agentes/mcp" 2>/dev/null)
  codigo=$?
  if [ $codigo -ne 0 ]; then
    # 7 (no hay motor) y 22 (no lo aceptó): no se hizo nada, y lo hace node. Con otro fallo quizá alcanzó a guardar, y
    # entonces node solo atiende lo que lee.
    case $codigo in 7 | 22) duda=0 ;; *) duda=1 ;; esac
    respuesta=$(printf '%s\n' "$mensaje" | ORBIS_DUDA=$duda CEREBRO_MOTOR='' "{{NODO}}" "$AQUI/cerebro-mcp.mjs" 2>/dev/null)
  fi
  [ -n "$respuesta" ] && printf '%s\n' "$respuesta"
done
