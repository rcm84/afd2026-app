import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';

const sourcePath = new URL('../src/features/team/lodgingAssignments.ts', import.meta.url);
const source = await readFile(sourcePath, 'utf8');
const {outputText} = ts.transpileModule(source, {
  compilerOptions: {target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext},
});
const moduleUrl = `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`;
const {buildLodgingPlacements} = await import(moduleUrl);

test('confirmed assignment is persistent located; proposed remains pending', () => {
  const result = buildLodgingPlacements([
    {participant_id: 'p1', lodging_id: 'l1', status: 'confirmed'},
    {participant_id: 'p2', lodging_id: 'l2', status: 'proposed'},
  ], [
    {id: 'l1', name: 'Casa Norte'},
    {id: 'l2', name: 'Hostal Centro'},
  ]);

  assert.deepEqual(result.p1, {state: 'placed', lodgingNames: ['Casa Norte']});
  assert.deepEqual(result.p2, {state: 'proposed', lodgingNames: ['Hostal Centro']});
  assert.equal(result.p3, undefined);
});

test('cancelled assignment does not count as located', () => {
  const result = buildLodgingPlacements([
    {participant_id: 'p1', lodging_id: 'l1', status: 'cancelled'},
  ], [{id: 'l1', name: 'Casa Norte'}]);

  assert.equal(result.p1, undefined);
});

test('conflicting active assignments or missing resource names require review', () => {
  const result = buildLodgingPlacements([
    {participant_id: 'p1', lodging_id: 'l1', status: 'confirmed'},
    {participant_id: 'p1', lodging_id: 'l2', status: 'proposed'},
    {participant_id: 'p2', lodging_id: 'missing', status: 'confirmed'},
  ], [{id: 'l1', name: 'Casa Norte'}, {id: 'l2', name: 'Hostal Centro'}]);

  assert.deepEqual(result.p1, {state: 'review', lodgingNames: ['Casa Norte', 'Hostal Centro']});
  assert.deepEqual(result.p2, {state: 'review', lodgingNames: []});
});
