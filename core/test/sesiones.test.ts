// Varias sesiones sobre las mismas notas: nadie pisa lo de nadie, y un cambio por partes no obliga a reescribir todo.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, test } from 'node:test';

process.env.CEREBRO_RAIZ = mkdtempSync(join(tmpdir(), 'cerebro-sesiones-'));
process.env.CEREBRO_RESPALDO = mkdtempSync(join(tmpdir(), 'cerebro-sesiones-respaldo-'));

const { conBloqueo, crearCerebro, historialAlDia, encenderMemoriaViva, rutaCerebro } = await import('../src/almacen.ts');
const { abrir, editar, escribir, leer } = await import('../src/consultas.ts');
const { enLlamada } = await import('../src/llamada.ts');

const como = <T>(sesion: string, tarea: () => Promise<T>) => enLlamada({ sesion, cwd: '/tmp/proyecto', origen: 'agente' }, tarea);
const version = (texto: string) => /version: ([0-9a-f]{10})/.exec(texto)?.[1] as string;
const BASE = '# Acuerdo\n\nPrecio base: 100.\n\n## Pagos\nSe paga por mes.\n\n## Entrega\nLa entrega es en enero.';
const nota = (contenido: string, extra = {}) => ({ titulo: 'Acuerdo con el cliente', tipo: 'decision' as const, descripcion: 'Precio, pagos y entrega', contenido, ...extra });

before(async () => {
  await crearCerebro('demo', 'Cerebro de varias sesiones');
});

// lo mismo con un programa por orden y con el motor encendido, que tiene las notas en memoria
for (const modo of ['un programa por orden', 'motor encendido'] as const) {
  const id = modo === 'motor encendido' ? 'acuerdo-en-el-motor' : 'acuerdo-suelto';

  test(`${modo}: dos sesiones cambian partes distintas de una nota y quedan los dos cambios`, async () => {
    if (modo === 'motor encendido') encenderMemoriaViva();
    await como('inicial0', () => escribir('demo', nota(BASE, { titulo: id.replace(/-/g, ' ') })));
    const a = version(await como('sesionAA', () => leer('demo', [id])));
    const b = version(await como('sesionBB', () => leer('demo', [id])));
    assert.equal(a, b);
    await como('sesionAA', () => escribir('demo', nota(BASE.replace('por mes', 'por mes, con factura'), { id, version: a })));
    // sin decir la versión también se sabe: la que esa sesión leyó
    const r = await como('sesionBB', () => escribir('demo', nota(BASE.replace('en enero', 'en febrero'), { id, descripcion: 'Precio, pagos y entrega en febrero' })));
    assert.match(r, /quedaron los dos cambios/);
    const final = (await abrir('demo')).grafo.notas.get(id);
    assert.match(final?.contenido ?? '', /por mes, con factura/);
    assert.match(final?.contenido ?? '', /en febrero/);
    assert.equal(final?.descripcion, 'Precio, pagos y entrega en febrero');
  });

  test(`${modo}: si tocaron los mismos renglones no se guarda, y se devuelve lo que hay`, async () => {
    const v = version(await como('sesionCC', () => leer('demo', [id])));
    const actual = (await abrir('demo')).grafo.notas.get(id)?.contenido as string;
    await como('sesionDD', () => leer('demo', [id]));
    await como('sesionDD', () => escribir('demo', nota(actual.replace('base: 100', 'base: 120'), { id })));
    await assert.rejects(
      () => como('sesionCC', () => escribir('demo', nota(actual.replace('base: 100', 'base: 90'), { id, version: v }))),
      /otra sesión cambió \[acuerdo-[a-z-]+\].*en los mismos renglones[\s\S]*version: [0-9a-f]{10}[\s\S]*base: 120/,
    );
    assert.match((await abrir('demo')).grafo.notas.get(id)?.contenido ?? '', /base: 120/);
  });

  test(`${modo}: reemplazar entera una nota que la sesión no ha leído se detiene`, async () => {
    await assert.rejects(() => como('sesionEE', () => escribir('demo', nota('Texto nuevo que borraría todo lo anterior.', { id }))), /esta sesión no ha leído \[acuerdo-[\s\S]*`editar`[\s\S]*base: 120/);
  });

  test(`${modo}: editar por partes no necesita leer antes, y diez ediciones a la vez quedan todas`, async () => {
    await Promise.all(Array.from({ length: 10 }, (_, i) => como(`edita${i}00`, () => editar('demo', id, { agregar: `- Punto ${i}`, seccion: 'Pagos' }))));
    const texto = readFileSync(join(rutaCerebro('demo'), 'notas', `${id}.md`), 'utf8');
    for (let i = 0; i < 10; i++) assert.match(texto, new RegExp(`- Punto ${i}\\n`));
    assert.ok(texto.indexOf('- Punto 9') < texto.indexOf('## Entrega'), 'van en su sección');
    await assert.rejects(() => editar('demo', id, { cambios: [{ de: 'Punto', a: 'x' }] }), /está 10 veces/);
    await assert.rejects(() => editar('demo', id, { agregar: 'La clave es sk-abcdefghijklmnopqrstuvwxyz123456' }), /secreto/);
    await assert.rejects(() => editar('demo', id, {}), /No hay nada que cambiar/);
  });
}

test('el motor ve al momento una nota cambiada a mano en el disco, y la que se dañó no tumba a las demás', async () => {
  await historialAlDia('demo');
  const ruta = join(rutaCerebro('demo'), 'notas', 'a-mano.md');
  writeFileSync(ruta, '---\ntitulo: A mano\ntipo: contexto\ndescripcion: Escrita con un editor\n---\nPrimera versión.\n');
  await new Promise((r) => setTimeout(r, 400));
  assert.match(await leer('demo', ['a-mano']), /Primera versión/);
  writeFileSync(ruta, '---\ntitulo: "sin cerrar\n---\nrota\n');
  await new Promise((r) => setTimeout(r, 400));
  const { grafo, errores } = await abrir('demo');
  assert.equal(grafo.notas.has('a-mano'), false);
  assert.equal(errores.length, 1);
  assert.ok(grafo.notas.has('acuerdo-suelto'));
});

test('dentro del motor dos tareas distintas hacen fila, y una misma tarea no se espera a sí misma', async () => {
  const orden: string[] = [];
  const tarea = (n: string) =>
    conBloqueo('demo', async () => {
      orden.push(`${n} entra`);
      await conBloqueo('demo', async () => new Promise((r) => setTimeout(r, 30)));
      orden.push(`${n} sale`);
    });
  await Promise.all([tarea('a'), tarea('b')]);
  assert.deepEqual(orden, ['a entra', 'a sale', 'b entra', 'b sale']);
});

test('el candado de un proceso que ya no existe no hace esperar', async () => {
  writeFileSync(join(rutaCerebro('demo'), '.bloqueo'), `999999 ${new Date().toISOString()}\n`);
  const inicio = Date.now();
  assert.equal(await conBloqueo('demo', async () => 'paso'), 'paso');
  assert.ok(Date.now() - inicio < 3000);
});
