import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';

const sourcePath = new URL('../src/features/team/visibleCommissions.ts', import.meta.url);
const source = await readFile(sourcePath, 'utf8');
const {outputText} = ts.transpileModule(source, {
  compilerOptions: {target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext},
});
const moduleUrl = `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`;
const {commissionsForTeamDirectory} = await import(moduleUrl);

test('the team commission directory never surfaces deleted food or transport scopes', () => {
  const rows = [
    {id: 'lodging', scope: 'lodging'},
    {id: 'food', scope: 'food'},
    {id: 'transport', scope: 'transport'},
    {id: 'finance', scope: 'finance_admin'},
  ];

  assert.deepEqual(commissionsForTeamDirectory(rows).map((row) => row.id), ['lodging', 'finance']);
});
