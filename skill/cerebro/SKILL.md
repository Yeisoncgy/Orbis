---
name: cerebro
description: La memoria entre sesiones (Orbis). Úsala cuando el usuario diga "recuerda", "guarda esto", "qué sabemos de", "consolida", "siembra" o "crea un cerebro", y para cuidar los cerebros o usarlos desde Bash. Para buscar, leer y guardar notas bastan las herramientas mcp__orbis__buscar, leer, escribir y editar.
---

# Cerebro

Un cerebro es la memoria de un proyecto: notas cortas en Markdown, enlazadas, que sobreviven a la sesión. El de cada proyecto es el de la línea `Cerebro: <nombre>` de su `CLAUDE.md`; el personal guarda cómo trabaja el usuario y vale en todos.

Se usa con las herramientas `mcp__orbis__*`. Lo mismo desde Bash, y ahí están además las órdenes de mantenimiento:

```bash
{{CEREBRO}} <orden> <cerebro> ...
```

Sin argumentos imprime todas las órdenes.

## Leer

- `buscar` con las palabras de la tarea. Admite `"frase exacta"`, `tipo`, `desde` y `todos` (todos los cerebros). Con `abrir: 1` trae completa la mejor.
- `leer` por el id entre corchetes. Una nota muy larga llega hasta donde cabe y dice cómo pedir el resto (`desde`, `seccion`).
- `mapa` muestra lo que importa ahora y los temas; `mapa <cerebro> <tipo>/<tema>` abre uno.

Una nota vale mientras no haya un motivo para dudar, y si lo hay lo dice arriba, en una línea que empieza por «Ojo»: un archivo que cita cambió después, venció, otra la reemplaza o dice lo contrario. Si dos se contradicen, lo decide el usuario. Si una nota no coincide con el código, vale el código, y la nota se corrige en ese momento.

Si una búsqueda no encuentra algo que sí está, un `alias` con esas palabras (`editar`) hace que la próxima lo encuentre.

## Guardar

Va al cerebro lo que otra sesión necesitaría y no puede sacar del repositorio:

- una **decisión y su porqué**, con lo que se descartó;
- algo **que costó descubrir**: una trampa, una causa, un límite;
- una **preferencia o corrección del usuario** (si vale en cualquier proyecto, al personal);
- **en qué quedó** un trabajo que se va a retomar.

Lo que el código, la documentación o `git log` ya dicen se queda donde está. Los secretos no entran: se escribe dónde viven («en `.env.local`»).

**Si ya hay una nota del tema, `editar`:** reemplaza un texto exacto, suma algo al final o a una sección, o corrige la descripción, sin volver a escribirla.

```bash
{{CEREBRO}} editar mi-proyecto cache-de-consultas --seccion "Pendiente" <<'NOTA'
- Falta medirlo con cien usuarios.
NOTA
```

**Si no la hay, `escribir`:** una idea por nota.

```bash
{{CEREBRO}} escribir mi-proyecto <<'NOTA'
---
titulo: Caché de consultas con vencimiento corto
tipo: decision
descripcion: Las consultas se guardan 10 minutos; antes no vencían y servían datos viejos
tags: [rendimiento]
fuente: [src/cache.ts]
---
Qué se decidió y **por qué**. Lo relacionado se enlaza: [[servicio-de-consultas]].
NOTA
```

| Campo | Para qué |
|---|---|
| `titulo` | Corto y concreto: de él sale el id, que se repite en cada búsqueda y en cada enlace. |
| `tipo` | `decision`, `convencion` (cómo se trabaja), `modulo` (una parte del sistema), `estado` (en qué va), `contexto`, `glosario`, `persona`. |
| `descripcion` | Una frase de hasta 140 letras que diga lo esencial. Es lo que se ve al buscar y en el mapa. |
| `tags` | La primera es el tema por el que se agrupa. |
| `alias` | Otras palabras con las que alguien la buscaría. |
| `fuente` | Archivos de los que habla: si cambian después, se avisa al leerla. |
| `valido_hasta` | AAAA-MM-DD, en lo que caduca. |
| `reemplaza`, `contradice`, `depende_de` | Listas de ids. |
| `id` y `version` | Solo para reemplazar entera una que ya existe. La `version` sale al leerla; si otra sesión la cambió entre tanto, se unen los dos cambios. |

La nota con id `reglas-duras` es especial: es la de las reglas que el usuario dio para siempre. Llega completa a cada sesión y a cada ayudante, así que ahí va solo lo que él pidió, en frases cortas y con su porqué.

## Cuidar los cerebros

| El usuario pide | Orden | Qué sigue |
|---|---|---|
| consolidar, poner al día | `consolidar <cerebro>` | Dice qué juntar y qué decidir: notas repetidas, contradictorias, reemplazadas y vencidas. Lo repetido se junta con `editar` y se retira con `estado <cerebro> obsoleta <id> --fusionada-en <id>`; si son distintas, `estado <cerebro> consolidada <id>`. Lo que se contradice se le muestra al usuario. |
| limpiar, podar | `podar <cerebro>` | Informe de lo que sobra. Se retira solo lo que el usuario apruebe. |
| si está al día con el código | `comprobar <cerebro>` | Notas que citan archivos que ya no existen. |
| salud, si sirve | `verificar`, `metricas`, `evaluar` | Enlaces rotos y vencidas; uso real; calidad de la búsqueda. |
| cómo está Orbis | `motor` | Si el motor responde, cuánto tarda y sus últimos errores. |
| crear un cerebro | `crear <nombre> "<descripción>" --repo <ruta>` | Se agrega `Cerebro: <nombre>` al `CLAUDE.md` del proyecto. |
| sembrar, traer de Obsidian o de la memoria de Claude Code | `sembrar`, `importar-obsidian`, `importar-memoria` | Vista previa; con `--aplicar` se escribe. |
| deshacer | `historial <cerebro>` y `deshacer <cerebro> [código]` | Revierte un cambio sin borrar historia. |

Las notas se cambian con estas órdenes y no a mano: validan, enlazan, respaldan y dejan historial.
