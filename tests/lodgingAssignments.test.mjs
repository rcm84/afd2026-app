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

test('confirmed assignment is reported as confirmed; proposed remains pending and actionable', () => {
  const result = buildLodgingPlacements([
    {id: 'a1', participant_id: 'p1', lodging_id: 'l1', status: 'confirmed'},
    {id: 'a2', participant_id: 'p2', lodging_id: 'l2', status: 'proposed'},
  ], [
    {id: 'l1', name: 'Casa Norte'},
    {id: 'l2', name: 'Hostal Centro'},
  ]);

  assert.deepEqual(result.p1, {state: 'confirmed', lodgingNames: ['Casa Norte'], assignmentId: 'a1'});
  assert.deepEqual(result.p2, {state: 'proposed', lodgingNames: ['Hostal Centro'], assignmentId: 'a2'});
  assert.equal(result.p3, undefined);
});

test('cancelled assignment is not treated as an active assignment', () => {
  const result = buildLodgingPlacements([
    {id: 'a1', participant_id: 'p1', lodging_id: 'l1', status: 'cancelled'},
  ], [{id: 'l1', name: 'Casa Norte'}]);

  assert.equal(result.p1, undefined);
});

test('conflicting active assignments or missing resource names require review and are not actionable', () => {
  const result = buildLodgingPlacements([
    {id: 'a1', participant_id: 'p1', lodging_id: 'l1', status: 'confirmed'},
    {id: 'a2', participant_id: 'p1', lodging_id: 'l2', status: 'proposed'},
    {id: 'a3', participant_id: 'p2', lodging_id: 'missing', status: 'confirmed'},
  ], [{id: 'l1', name: 'Casa Norte'}, {id: 'l2', name: 'Hostal Centro'}]);

  assert.deepEqual(result.p1, {state: 'review', lodgingNames: ['Casa Norte', 'Hostal Centro']});
  assert.deepEqual(result.p2, {state: 'review', lodgingNames: []});
  assert.equal(result.p1.assignmentId, undefined);
  assert.equal(result.p2.assignmentId, undefined);
});
