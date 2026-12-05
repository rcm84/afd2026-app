import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const provinces = [
  ...JSON.parse(readFileSync(new URL('../public/cuba-geo-1.json', import.meta.url), 'utf8')),
  ...JSON.parse(readFileSync(new URL('../public/cuba-geo-2.json', import.meta.url), 'utf8')),
];

const provinceNamed = (name) => provinces.find((province) => province.n === name);

test('las provincias y sus municipios usan los nombres solicitados', () => {
  assert.ok(provinceNamed('Isla de Pinos')?.m.some((municipality) => municipality.n === 'Isla de Pinos'));
  assert.ok(provinceNamed('Vista de Águila')?.m.some((municipality) => municipality.n === 'Vista de Águila'));
  assert.ok(provinceNamed('Villa del Espíritu Santo')?.m.some((municipality) => municipality.n === 'Villa del Espíritu Santo'));
  const victoria = provinceNamed('Victoria de Tunas');
  assert.ok(victoria?.m.some((municipality) => municipality.n === 'Victoria de Tunas'));
  assert.ok(victoria?.m.find((municipality) => municipality.n === 'Victoria de Tunas')?.l.includes('Victoria de Tunas (Ciudad)'));
  assert.equal(provinceNamed('Las Tunas'), undefined);
});

test('Bayamo reemplaza a Granma y conserva todos sus municipios', () => {
  const bayamo = provinceNamed('Bayamo');
  assert.ok(bayamo?.m.some((municipality) => municipality.n === 'Bayamo'));
  assert.equal(provinceNamed('Granma'), undefined);
  assert.deepEqual(bayamo?.m.map((municipality) => municipality.n), [
    'Bartolomé Masó', 'Bayamo', 'Buey Arriba', 'Campechuela', 'Cauto Cristo', 'Guisa',
    'Jiguaní', 'Manzanillo', 'Media Luna', 'Niquero', 'Pilón', 'Río Cauto', 'Yara',
  ]);
});
