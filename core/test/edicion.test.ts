// Lo que la persona hace desde Orbis: capturar, llevar un diario, editar, ver versiones y ordenar decisiones.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, test } from 'node:test';

process.env.CEREBRO_RAIZ = mkdtempSync(join(tmpdir(), 'cerebro-edicion-'));
process.env.CEREBRO_RESPALDO = mkdtempSync(join(tmpdir(), 'cerebro-edicion-respaldo-'));
delete process.env.CLAUDECODE;
delete process.env.CLAUDE_CODE_SESSION_ID;
// así firma el servidor de la app lo que hace la persona
process.env.CLAUDE_PROJECT_DIR = '/persona';

const { crearCerebro } = await import('../src/almacen.ts');
const { abrir, escribir } = await import('../src/consultas.ts');
const { bitacora, capturar, decisiones, entradaDesdeFormulario, escribirDiario, resumenSemanal, restaurarVersion, versionesDeNota } = await import('../src/edicion.ts');

before(async () => {
  await crearCerebro('mio', 'Cerebro de prueba de la edición', true);
});

test('una captura usa la primera línea de título y lo que sigue de descripción, y queda sin revisar', async () => {
  const r = await capturar('mio', 'Llamar al proveedor de acero\nPreguntar por el precio del P20. Lo demás después.');
  const nota = (await abrir('mio')).grafo.notas.get(r.id);
  assert.equal(nota?.titulo, 'Llamar al proveedor de acero');
  assert.equal(nota?.descripcion, 'Preguntar por el precio del P20.');
  assert.equal(nota?.estado, 'reciente');
  assert.equal(nota?.origen, 'persona');
  // el mismo título otra vez no pisa la primera: se le agrega la hora
  const otra = await capturar('mio', 'Llamar al proveedor de acero');
  assert.notEqual(otra.id, r.id);
});

test('el formulario puede borrar alias y relaciones, y si no los manda los conserva', async () => {
  const base = { titulo: 'Acero P20 para moldes', tipo: 'decision', descripcion: 'Se usa P20 por defecto', contenido: 'Se usa P20 **porque** rinde bien en series medianas.' };
  await escribir('mio', { ...entradaDesdeFormulario({ ...base, alias: ['p20'], relaciones: { depende_de: [] } }), estado: 'consolidada' });
  await escribir('mio', entradaDesdeFormulario({ ...base, id: 'acero-p20-para-moldes' }));
  assert.deepEqual((await abrir('mio')).grafo.notas.get('acero-p20-para-moldes')?.alias, ['p20']);
  await escribir('mio', entradaDesdeFormulario({ ...base, id: 'acero-p20-para-moldes', alias: [] }));
  assert.equal((await abrir('mio')).grafo.notas.get('acero-p20-para-moldes')?.alias?.length ?? 0, 0);
  assert.throws(() => entradaDesdeFormulario({ ...base, tipo: 'receta' }), /Tipo no válido/);
});

test('versiones, volver a una y bitácora del día con el diario', async () => {
  const versiones = await versionesDeNota('mio', 'acero-p20-para-moldes');
  assert.ok(versiones.length >= 3);
  assert.ok(versiones.every((v) => v.autor === 'persona'));
  await restaurarVersion('mio', 'acero-p20-para-moldes', versiones.at(-1)?.hash as string);
  assert.deepEqual((await abrir('mio')).grafo.notas.get('acero-p20-para-moldes')?.alias, ['p20']);

  const d = new Date();
  const fecha = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  await escribirDiario('mio', fecha, 'Hoy probé la edición.');
  const dia = await bitacora('mio', fecha);
  assert.match(dia.diario?.contenido ?? '', /probé la edición/);
  assert.ok(dia.sesiones.some((s) => s.persona && s.escritas.includes('acero-p20-para-moldes')));
  assert.ok(!dia.notas.some((n) => n.id === `diario-${fecha}`), 'el diario no se repite entre las notas del día');
});

test('las decisiones toman la fecha escrita en su id y muestran quién las reemplaza', async () => {
  await escribir('mio', { titulo: 'Corte de precios del 2026-01-15', tipo: 'decision', descripcion: 'Precios congelados desde enero', contenido: 'Se congelaron los precios **porque** el acero subió.', estado: 'consolidada' });
  await escribir('mio', { titulo: 'Precios descongelados', tipo: 'decision', descripcion: 'Vuelven a moverse con el acero', contenido: 'Se descongelan **porque** el acero bajó.', relaciones: { reemplaza: ['corte-de-precios-del-2026-01-15'] } });
  const lista = await decisiones('mio');
  const corte = lista.find((x) => x.id === 'corte-de-precios-del-2026-01-15');
  assert.equal(corte?.fecha, '2026-01-15');
  assert.deepEqual(corte?.reemplazadaPor, ['precios-descongelados']);
  const resumen = await resumenSemanal('mio');
  assert.ok(resumen.tuyas.length >= 2);
  // lo que ya tiene reemplazo sale para retirarlo; lo que nadie confirmó no es un pendiente
  assert.deepEqual(resumen.porDecidir, [], 'la reemplazada la había confirmado la persona ese mismo día');
});
