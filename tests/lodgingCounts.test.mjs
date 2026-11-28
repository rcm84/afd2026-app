import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';

const sourcePath = new URL('../src/features/team/lodgingCounts.ts', import.meta.url);
const source = await readFile(sourcePath, 'utf8');
const {outputText} = ts.transpileModule(source, {
  compilerOptions: {target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext},
});
const moduleUrl = `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`;
const {activeParticipantRows, countLodgingRequests, countLodgingRequestsIfReady} = await import(moduleUrl);

const active = (id, carnet, hospedaje, confirmation_status) => ({
  id,
  carnet_identidad: carnet,
  hospedaje,
  confirmation_status,
  status: 'active',
});

test('deduplica por C.I. y suma preinscritos más confirmados una sola vez', () => {
  const result = countLodgingRequests([
    active('r1', '123-456-78901', 'necesito', 'preinscrito'),
    active('r2', '12345678901', 'necesito', 'confirmado'),
    active('r3', '12345678902', 'tengo', 'preinscrito'),
  ]);

  assert.equal(result.totalUnique, 2);
  assert.deepEqual(result.byPreference.necesito, {total: 1, preinscrito: 0, confirmado: 1});
  assert.deepEqual(result.byPreference.tengo, {total: 1, preinscrito: 1, confirmado: 0});
  assert.equal(result.needsIdentityReview, 0);
});

test('no asigna una preferencia contradictoria entre duplicados a un grupo', () => {
  const result = countLodgingRequests([
    active('r1', '12345678901', 'necesito', 'preinscrito'),
    active('r2', '12345678901', 'pago', 'confirmado'),
  ]);

  assert.equal(result.totalUnique, 1);
  assert.equal(result.needsReview, 1);
  assert.equal(result.byPreference.necesito.total, 0);
  assert.equal(result.byPreference.pago.total, 0);
});

test('excluye identidades sin C.I. válida y las marca para revisión', () => {
  const result = countLodgingRequests([
    active('r1', '', 'necesito', 'preinscrito'),
    active('r2', '1234', 'tengo', 'confirmado'),
  ]);

  assert.equal(result.totalUnique, 0);
  assert.equal(result.needsIdentityReview, 2);
  assert.equal(result.byPreference.necesito.total, 0);
  assert.equal(result.byPreference.tengo.total, 0);
});

test('no produce un conteo cero cuando el perfil omite C.I. o la consulta no está lista', () => {
  const rowsWithoutIdentity = [{id: 'r1', hospedaje: 'necesito', confirmation_status: 'preinscrito', status: 'active'}];
  assert.equal(countLodgingRequestsIfReady(rowsWithoutIdentity, {
    identityAvailable: false,
    loaded: true,
    hasError: false,
  }), null);
  assert.equal(countLodgingRequestsIfReady([], {
    identityAvailable: true,
    loaded: false,
    hasError: false,
  }), null);
  assert.equal(countLodgingRequestsIfReady([], {
    identityAvailable: true,
    loaded: true,
    hasError: true,
  }), null);
});

test('ignora filas inactivas y estados ajenos a preinscrito/confirmado', () => {
  const result = countLodgingRequests([
    active('r1', '12345678901', 'necesito', 'preinscrito'),
    {...active('r2', '12345678902', 'tengo', 'confirmado'), status: 'cancelled'},
    active('r3', '12345678903', 'pago', 'cancelado'),
  ]);

  assert.equal(result.totalUnique, 1);
  assert.equal(result.byPreference.necesito.total, 1);
  assert.equal(result.byPreference.tengo.total, 0);
  assert.equal(result.needsIdentityReview, 0);
});

test('el listado y los conteos de hospedaje excluyen los mismos participantes inactivos', () => {
  const rows = [
    active('r1', '12345678901', 'necesito', 'preinscrito'),
    {...active('r2', '12345678902', 'tengo', 'confirmado'), status: 'cancelled'},
    {...active('r3', '12345678903', 'pago', 'confirmado'), status: null},
  ];

  assert.deepEqual(activeParticipantRows(rows).map((row) => row.id), ['r1']);
  assert.equal(countLodgingRequests(rows).totalUnique, activeParticipantRows(rows).length);
});
