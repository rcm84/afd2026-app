import test from 'node:test';
import assert from 'node:assert/strict';
import {
  adaptRaifdParticipants,
  matchRaifdPairs,
  matchRaifdPairsWithValidatedDirectory,
  normalizeRaifdName,
  visibleRaifdParticipants,
} from '../src/features/team/raifdMatching.js';

const pair = {id: 'pair-1', pastor_1: 'Águila Uno', pastor_2: 'Beta Dos'};

test('normaliza acentos, mayúsculas y espacios', () => {
  assert.equal(normalizeRaifdName('  ÁGUILA   Uno  '), 'aguila uno');
});

test('adapta full_name de la consulta al name esperado por el cotejador', () => {
  const participants = adaptRaifdParticipants([{id: 'p-aguila', full_name: 'Águila Uno'}]);
  assert.deepEqual(participants, [{id: 'p-aguila', name: 'Águila Uno'}]);
  const result = matchRaifdPairs(participants, [pair]);
  assert.equal(result.pairs[0].status, 'partial');
  assert.equal(result.pairs[0].matches[0].participantId, 'p-aguila');
  assert.deepEqual(result.pairs[0].missingNames, ['Beta Dos']);
});

test('oculta nombres previos ante una autorización fallida o error de carga', () => {
  const previousNames = [{id: 'p-private', name: 'Nombre privado'}];
  assert.deepEqual(visibleRaifdParticipants({authorized: false, participants: previousNames}), []);
  assert.deepEqual(visibleRaifdParticipants({
    authorized: true,
    authorizationError: 'No se pudo verificar',
    participants: previousNames,
  }), []);
  assert.deepEqual(visibleRaifdParticipants({
    authorized: true,
    dataError: 'No se pudo actualizar',
    participants: previousNames,
  }), []);
});

test('reconoce una pareja completa aunque el orden de participantes sea inverso', () => {
  const result = matchRaifdPairs(
    [{id: 'p-beta', name: 'Beta Dos'}, {id: 'p-aguila', name: 'Aguila Uno'}],
    [pair],
  );

  assert.equal(result.pairs[0].status, 'complete');
  assert.deepEqual(result.pairs[0].matches.map((match) => match.participantId), ['p-aguila', 'p-beta']);
  assert.deepEqual(result.pairs[0].missingNames, []);
  assert.equal(result.pairs[0].requiresManualReview, false);
});

test('marca el integrante de la pareja que falta sin depender del orden', () => {
  const result = matchRaifdPairs([{id: 'p-beta', name: ' BETA   DOS '}], [pair]);

  assert.equal(result.pairs[0].status, 'partial');
  assert.deepEqual(result.pairs[0].missingNames, ['Águila Uno']);
  assert.equal(result.pairs[0].matches[1].participantId, 'p-beta');
});

test('una pareja sin coincidencias se reporta para revisión manual', () => {
  const result = matchRaifdPairs([], [pair]);

  assert.equal(result.pairs[0].status, 'absent');
  assert.deepEqual(result.pairs[0].missingNames, ['Águila Uno', 'Beta Dos']);
  assert.equal(result.pairs[0].requiresManualReview, true);
});

test('nombres de participante repetidos son ambiguos y no se asignan', () => {
  const result = matchRaifdPairs(
    [{id: 'p1', name: 'Águila Uno'}, {id: 'p2', name: 'Aguila Uno'}],
    [pair],
  );

  assert.equal(result.pairs[0].status, 'review');
  assert.ok(result.pairs[0].reviewReasons.includes('duplicate_participant_names'));
  assert.equal(result.pairs[0].matches[0].participantId, null);
  assert.deepEqual(result.participantReview.map((item) => item.reason), ['ambiguous_name', 'ambiguous_name']);
});

test('un participante sin coincidencia en el directorio queda para revisión', () => {
  const result = matchRaifdPairs([{id: 'p-other', name: 'Gamma Tres'}], [pair]);

  assert.deepEqual(result.participantReview, [
    {participantId: 'p-other', name: 'Gamma Tres', reason: 'no_directory_match'},
  ]);
  assert.equal(result.pairs[0].status, 'absent');
});

test('un nombre repetido entre registros del directorio es ambiguo', () => {
  const result = matchRaifdPairs(
    [{id: 'p-aguila', name: 'Aguila Uno'}],
    [pair, {id: 'pair-2', pastor_1: 'Águila Uno', pastor_2: 'Delta Cuatro'}],
  );

  assert.equal(result.pairs[0].status, 'review');
  assert.ok(result.pairs[0].reviewReasons.includes('name_in_multiple_directory_entries'));
  assert.equal(result.pairs[0].matches[0].participantId, null);
  assert.deepEqual(result.pairs[0].matches[0].candidateParticipantIds, ['p-aguila']);
  assert.equal(result.participantReview[0].reason, 'ambiguous_name');
});

test('no reporta faltantes cuando el directorio no está disponible o no fue validado', () => {
  const participants = [{id: 'p-other', name: 'Gamma Tres'}];

  assert.equal(matchRaifdPairsWithValidatedDirectory(participants, null), null);
  assert.equal(matchRaifdPairsWithValidatedDirectory(participants, {validated: false, pairs: [pair]}), null);
  assert.equal(matchRaifdPairsWithValidatedDirectory(participants, {validated: true, pairs: []}), null);
});

test('conecta el cotejo solo después de validar un directorio con parejas', () => {
  const result = matchRaifdPairsWithValidatedDirectory(
    [{id: 'p-beta', name: 'Beta Dos'}],
    {validated: true, pairs: [pair]},
  );

  assert.equal(result.pairs[0].status, 'partial');
  assert.deepEqual(result.pairs[0].missingNames, ['Águila Uno']);
});
