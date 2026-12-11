// El servidor de la app: solo este equipo; lee con GET y escribe solo desde la propia app.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const PUERTO = 4700 + Math.floor(Math.random() * 200);
const BASE = `http://127.0.0.1:${PUERTO}`;
process.env.CEREBRO_RAIZ = mkdtempSync(join(tmpdir(), 'cerebro-servidor-'));
process.env.CEREBRO_RESPALDO = mkdtempSync(join(tmpdir(), 'cerebro-servidor-respaldo-'));

const { crearCerebro } = await import('../../core/src/almacen.ts');
const { escribir } = await import('../../core/src/consultas.ts');

let servidor: ChildProcess;
const TOKEN = 'token-de-prueba-0123456789abcdef';

before(async () => {
  await crearCerebro('visible', 'Cerebro que la app muestra');
  await escribir('visible', { titulo: 'Nota de ejemplo', tipo: 'contexto', descripcion: 'Una nota para la app', contenido: 'Contenido de ejemplo con [[otra-nota]] que no existe.' });
  servidor = spawn(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), '..', 'servidor.ts')], {
    env: { ...process.env, CEREBRO_PUERTO: String(PUERTO), CEREBRO_TOKEN: TOKEN, CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'sesion-de-agente' },
    stdio: 'ignore',
  });
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${BASE}/api/salud`)).ok) return;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error('el servidor no arrancó');
});

after(() => {
  servidor?.kill();
});

test('entrega cerebros, grafo, nota y búsqueda', async () => {
  const cerebros = (await (await fetch(`${BASE}/api/cerebros`)).json()) as { nombre: string; notas: number; recientes: number }[];
  assert.deepEqual(cerebros.map((c) => [c.nombre, c.notas, c.recientes]), [['visible', 1, 1]]);
  const grafo = (await (await fetch(`${BASE}/api/cerebros/visible/grafo`)).json()) as { nodos: { id: string }[]; rotos: number };
  assert.equal(grafo.nodos[0].id, 'nota-de-ejemplo');
  assert.equal(grafo.rotos, 1);
  const nota = (await (await fetch(`${BASE}/api/cerebros/visible/notas/nota-de-ejemplo`)).json()) as { contenido: string };
  assert.match(nota.contenido, /Contenido de ejemplo/);
  const resultados = (await (await fetch(`${BASE}/api/cerebros/visible/buscar?q=ejemplo`)).json()) as { id: string }[];
  assert.equal(resultados[0].id, 'nota-de-ejemplo');
  assert.equal((await fetch(`${BASE}/api/cerebros/visible/notas/no-existe`)).status, 404);
});

test('no acepta escrituras de afuera, otros nombres de equipo ni rutas fuera de la app', async () => {
  assert.equal((await fetch(`${BASE}/api/cerebros/visible/notas`, { method: 'POST' })).status, 403);
  assert.equal((await fetch(`${BASE}/api/cerebros/visible/notas/nota-de-ejemplo`, { method: 'DELETE' })).status, 405);
  // una página web cualquiera no puede leer los cerebros haciéndose pasar por otro nombre (DNS rebinding)
  const codigo = await new Promise<number>((resolve, reject) => {
    const r = request({ host: '127.0.0.1', port: PUERTO, path: '/api/cerebros', headers: { Host: 'sitio-malo.example' } }, (res) => resolve(res.statusCode ?? 0));
    r.on('error', reject);
    r.end();
  });
  assert.equal(codigo, 403);
  const fuera = await fetch(`${BASE}/..%2f..%2fpackage.json`);
  assert.doesNotMatch(await fuera.text(), /"scripts"/);
});

const CABECERAS = { 'Content-Type': 'application/json', Origin: BASE, 'X-Orbis-Token': TOKEN };
const enviar = (ruta: string, cuerpo: unknown, cabeceras: Record<string, string> = CABECERAS) =>
  fetch(`${BASE}/api/cerebros/visible${ruta}`, { method: 'POST', headers: cabeceras, body: JSON.stringify(cuerpo) });

test('una escritura exige mismo origen, JSON y el token del proceso', async () => {
  const nota = { titulo: 'Nota escrita a mano', tipo: 'decision', descripcion: 'La escribió la persona desde Orbis', contenido: 'Se decidió escribir desde la app **porque** ya no hay otra herramienta.' };
  assert.equal((await enviar('/notas', nota, { ...CABECERAS, Origin: 'http://sitio-malo.example' })).status, 403);
  assert.equal((await enviar('/notas', nota, { ...CABECERAS, 'X-Orbis-Token': 'otro' })).status, 403);
  assert.equal((await enviar('/notas', nota, { ...CABECERAS, 'Content-Type': 'text/plain' })).status, 403);
  assert.equal((await enviar('/notas', nota, { ...CABECERAS, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  // el navegador pregunta antes por una cabecera propia desde otro origen: nunca se le da permiso
  const previo = await fetch(`${BASE}/api/cerebros/visible/notas`, { method: 'OPTIONS', headers: { Origin: 'http://sitio-malo.example', 'Access-Control-Request-Method': 'POST' } });
  assert.equal(previo.headers.get('access-control-allow-origin'), null);
  const r = await enviar('/notas', nota);
  assert.equal(r.status, 200);
  const hecho = (await r.json()) as { id: string; mensaje: string };
  assert.equal(hecho.id, 'nota-escrita-a-mano');
  const leida = (await (await fetch(`${BASE}/api/cerebros/visible/notas/nota-escrita-a-mano`)).json()) as { origen: string; estado: string };
  assert.equal(leida.origen, 'persona', 'aunque el servidor se lance desde Claude Code');
  // las reglas del núcleo valen igual: un secreto no entra
  const secreto = await enviar('/notas', { ...nota, titulo: 'Clave', contenido: 'La clave es sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA para todo.' });
  assert.equal(secreto.status, 422);
  assert.match(((await secreto.json()) as { error: string }).error, /secreto/);
});

test('captura, diario, estado, historial y volver a una versión', async () => {
  const captura = (await (await enviar('/capturar', { texto: 'Llamar a Luis' })).json()) as { id: string };
  assert.equal(captura.id, 'llamar-a-luis');
  const hoy = new Date();
  const fecha = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`;
  assert.equal((await enviar('/diario', { fecha, texto: 'Hoy dejé lista la edición desde Orbis y probé el diario.' })).status, 200);
  const dia = (await (await fetch(`${BASE}/api/cerebros/visible/bitacora?fecha=${fecha}`)).json()) as { diario?: { contenido: string }; sesiones: { persona: boolean }[]; notas: { id: string }[] };
  assert.match(dia.diario?.contenido ?? '', /edición desde Orbis/);
  assert.ok(dia.sesiones.some((s) => s.persona));
  assert.ok(dia.notas.some((n) => n.id === 'llamar-a-luis'));

  assert.equal((await enviar('/estado', { ids: ['llamar-a-luis'], estado: 'consolidada' })).status, 200);
  const nota = { id: 'nota-escrita-a-mano', titulo: 'Nota escrita a mano', tipo: 'decision', descripcion: 'Segunda versión', contenido: 'Texto cambiado en la segunda versión, con más detalle.' };
  assert.equal((await enviar('/notas', nota)).status, 200);
  const versiones = (await (await fetch(`${BASE}/api/cerebros/visible/notas/nota-escrita-a-mano/historial`)).json()) as { hash: string; autor: string }[];
  assert.ok(versiones.length >= 2);
  assert.equal(versiones[0].autor, 'persona');
  const primera = versiones.at(-1)?.hash as string;
  const vieja = (await (await fetch(`${BASE}/api/cerebros/visible/notas/nota-escrita-a-mano/version/${primera}`)).json()) as { descripcion: string };
  assert.equal(vieja.descripcion, 'La escribió la persona desde Orbis');
  assert.equal((await enviar('/notas/nota-escrita-a-mano/restaurar', { hash: primera })).status, 200);
  const actual = (await (await fetch(`${BASE}/api/cerebros/visible/notas/nota-escrita-a-mano`)).json()) as { descripcion: string };
  assert.equal(actual.descripcion, 'La escribió la persona desde Orbis');
  assert.equal((await enviar('/notas/nota-escrita-a-mano/restaurar', { hash: '../../etc' })).status, 422);
});

test('decisiones en el tiempo y resumen de la semana', async () => {
  const lista = (await (await fetch(`${BASE}/api/cerebros/visible/decisiones`)).json()) as { id: string }[];
  assert.ok(lista.some((d) => d.id === 'nota-escrita-a-mano'));
  const resumen = (await (await fetch(`${BASE}/api/cerebros/visible/resumen`)).json()) as { tuyas: { id: string }[]; sinRevisar: unknown[] };
  assert.ok(resumen.tuyas.some((n) => n.id === 'nota-escrita-a-mano'));
  assert.ok(Array.isArray(resumen.sinRevisar));
});
