// El servidor MCP tal como lo usa un cliente: JSON-RPC por la entrada estándar, una respuesta por línea.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const RAIZ_REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = join(RAIZ_REPO, 'cli', 'cerebro.ts');
const MCP = join(RAIZ_REPO, 'cli', 'mcp.ts');
const tmp = (prefijo: string) => mkdtempSync(join(tmpdir(), prefijo));
const env = { ...process.env, CEREBRO_RAIZ: tmp('cerebro-mcp-'), CEREBRO_RESPALDO: tmp('cerebro-mcp-respaldo-'), CLAUDE_CODE_SESSION_ID: '' };
const proyecto = tmp('proyecto-mcp-');
writeFileSync(join(proyecto, 'CLAUDE.md'), 'Cerebro: demo\n');

spawnSync(process.execPath, [CLI, 'crear', 'demo', 'Cerebro de prueba del MCP'], { env });

interface Respuesta {
  id: number;
  result?: Record<string, unknown> & { content?: { text: string }[]; isError?: boolean };
  error?: { code: number; message: string };
}

/** Manda los pedidos en una sola sesión y devuelve las respuestas por id. */
function sesion(pedidos: { method: string; params?: unknown; id?: number }[]): Map<number, Respuesta> {
  const entrada = [
    { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'prueba', version: '1' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    ...pedidos.map((p, i) => ({ jsonrpc: '2.0', id: p.id ?? i + 1, ...p })),
  ]
    .map((p) => JSON.stringify(p))
    .join('\n');
  const r = spawnSync(process.execPath, [MCP], { env, cwd: proyecto, input: `${entrada}\n`, encoding: 'utf8' });
  const respuestas = new Map<number, Respuesta>();
  for (const linea of r.stdout.split('\n').filter(Boolean)) {
    const j = JSON.parse(linea) as Respuesta;
    respuestas.set(j.id, j);
  }
  return respuestas;
}

const llamar = (name: string, args: Record<string, unknown>) => ({ method: 'tools/call', params: { name, arguments: args } });
const textoDe = (r?: Respuesta) => r?.result?.content?.[0]?.text ?? '';

test('se presenta con su versión de protocolo, instrucciones y herramientas marcadas como de solo lectura o no', () => {
  const r = sesion([{ method: 'tools/list' }]);
  const inicio = r.get(0)?.result as { protocolVersion: string; instructions: string; serverInfo: { name: string } };
  assert.equal(inicio.protocolVersion, '2025-06-18');
  assert.equal(inicio.serverInfo.name, 'orbis');
  assert.match(inicio.instructions, /buscar/);
  const herramientas = (r.get(1)?.result as { tools: { name: string; annotations: { readOnlyHint: boolean } }[] }).tools;
  const por = new Map(herramientas.map((h) => [h.name, h.annotations.readOnlyHint]));
  for (const n of ['cerebros', 'mapa', 'buscar', 'leer', 'vecinos', 'verificar', 'consolidar']) assert.equal(por.get(n), true, n);
  for (const n of ['escribir', 'editar', 'cerrar', 'estado']) assert.equal(por.get(n), false, n);
  // las de casi toda sesión se cargan de entrada; las demás, cuando hagan falta
  const aLaMano = (herramientas as { name: string; _meta?: Record<string, unknown> }[]).filter((h) => h._meta?.['anthropic/alwaysLoad']).map((h) => h.name);
  assert.deepEqual(aLaMano, ['buscar', 'leer', 'escribir', 'editar']);
  assert.match(inicio.instructions, /el de este proyecto: demo/);
  assert.ok(inicio.instructions.length < 4096);
});

test('escribe, busca y lee usando el cerebro del proyecto sin nombrarlo', () => {
  const nota = `---
titulo: Despliegue desde la rama principal
tipo: decision
descripcion: Cada commit en main se publica solo; las ramas tienen vista previa
---
Se eligió **porque** publicar a mano dejaba versiones viejas en producción.
`;
  const r = sesion([
    llamar('escribir', { nota }),
    llamar('buscar', { consulta: 'publicar commit main' }),
    llamar('leer', { ids: ['despliegue-desde-la-rama-principal'], breve: true }),
    llamar('cerebros', {}),
    { method: 'resources/list' },
  ]);
  assert.match(textoDe(r.get(1)), /Creada \[despliegue-desde-la-rama-principal\] en demo/);
  assert.match(textoDe(r.get(2)), /\[despliegue-desde-la-rama-principal\]/);
  assert.match(textoDe(r.get(3)), /Cada commit en main se publica solo/);
  assert.match(textoDe(r.get(4)), /demo ← este proyecto/);
  assert.deepEqual((r.get(5)?.result as { resources: { uri: string }[] }).resources.map((x) => x.uri), ['cerebro://demo/mapa']);
});

test('los errores de uso vuelven como resultado con isError; lo desconocido, como error del protocolo', () => {
  const r = sesion([
    llamar('buscar', { consulta: 'x', tipo: 'receta' }),
    llamar('leer', { ids: [] }),
    llamar('no-existe', {}),
    { method: 'metodo/raro' },
  ]);
  assert.equal(r.get(1)?.result?.isError, true);
  assert.match(textoDe(r.get(1)), /Tipo no válido: "receta"/);
  assert.match(textoDe(r.get(2)), /Falta `ids`/);
  assert.equal(r.get(3)?.error?.code, -32602);
  assert.equal(r.get(4)?.error?.code, -32601);
});

test('una nota por campos, y luego un cambio por partes', () => {
  const r = sesion([
    llamar('escribir', { titulo: 'Los precios van en pesos', tipo: 'decision', descripcion: 'La web muestra pesos colombianos', contenido: 'Se muestran pesos **porque** los clientes son de Colombia.\n\n## Dónde\n- En la portada', tags: ['precios'] }),
    llamar('editar', { id: 'los-precios-van-en-pesos', agregar: '- En el carrito', seccion: 'Dónde', cambios: [{ de: 'los clientes son', a: 'casi todos los clientes son' }] }),
    llamar('buscar', { consulta: 'precios pesos', abrir: 1 }),
    llamar('editar', { id: 'los-precios-van-en-pesos', cambios: [{ de: 'algo que no está', a: 'x' }] }),
  ]);
  assert.match(textoDe(r.get(1)), /Creada \[los-precios-van-en-pesos\]/);
  assert.match(textoDe(r.get(2)), /Editada \[los-precios-van-en-pesos\]/);
  assert.match(textoDe(r.get(3)), /casi todos los clientes son[\s\S]*- En la portada\n- En el carrito/);
  assert.equal(r.get(4)?.result?.isError, true);
});
