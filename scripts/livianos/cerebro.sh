#!/bin/sh
# El comando `cerebro`. Le pasa la orden al motor de Orbis, que ya tiene las notas en memoria; si el motor no está, la
# corre node aquí mismo con el mismo código. Lo escribe el instalador (scripts/instalar.mjs).
AQUI="{{DESTINO}}"
NODO="{{NODO}}"
MOTOR="http://127.0.0.1:{{PUERTO}}"

orden="$1"
entrada=""
case "$orden" in escribir | editar | cerrar) [ -t 0 ] || entrada=$(cat) ;; esac

aparte() {
  printf '%s' "$entrada" | "$NODO" "$AQUI/cerebro.mjs" "$@"
  exit $?
}
# con otra carpeta de cerebros (pruebas, una copia) no se usa el motor; los trabajos largos tampoco lo ocupan
[ -n "$CEREBRO_RAIZ$CEREBRO_MOTOR" ] && aparte "$@"
case "$orden" in "" | motor | revision | sembrar | importar*) aparte "$@" ;; esac

pedir() (
  n=$#
  i=0
  while [ $i -lt "$n" ]; do
    a=$1
    shift
    set -- "$@" --url-query "a=$a"
    i=$((i + 1))
  done
  [ -n "$CLAUDECODE" ] && origen=agente || origen=persona
  printf '%s' "$entrada" | /usr/bin/curl -sS --noproxy '*' -m 30 --fail-with-body -H 'X-Orbis: 1' -H 'Content-Type: text/plain' \
    --url-query "sesion=$CLAUDE_CODE_SESSION_ID" --url-query "cwd=${CLAUDE_PROJECT_DIR:-$PWD}" --url-query "origen=$origen" "$@" \
    --data-binary @- "$MOTOR/agentes/orden" 2>/dev/null
)

salida=$(pedir "$@")
case $? in
0) printf '%s\n' "$salida" ;;
22)
  printf '%s\n' "$salida" >&2
  exit 1
  ;;
7) aparte "$@" ;;
*)
  case "$orden" in
  listar | mapa | buscar | leer | vecinos | verificar | consolidar | podar | comprobar | metricas | evaluar | historial) aparte "$@" ;;
  esac
  echo "El motor de Orbis no respondió y no se sabe si alcanzó a guardar: míralo con \`leer\` antes de repetir." >&2
  exit 1
  ;;
esac
