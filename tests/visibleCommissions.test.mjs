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
const {
  VISIBLE_COMMISSION_SCOPES,
  commissionDirectoryRows,
  commissionsForTeamDirectory,
  isVisibleCommissionScope,
} = await import(moduleUrl);

const expectedScopes = [
  'books_admin',
  'books_sell',
  'finance_admin',
  'finance_ops',
  'inscription_admin',
  'inscription_ops',
  'lodging',
  'raifd',
];

test('the frontend allowlist contains exactly the eight approved commission scopes', () => {
  assert.deepEqual([...VISIBLE_COMMISSION_SCOPES], expectedScopes);
  for (const scope of expectedScopes) assert.equal(isVisibleCommissionScope(scope), true);
  for (const scope of ['general', 'registration', 'books', 'food', 'transport', 'unknown']) {
    assert.equal(isVisibleCommissionScope(scope), false);
  }
});

test('the directory omits all eleven general rows and the registration/Inscripciones row', () => {
  const rows = [
    ...expectedScopes.map((scope, index) => ({id: `allowed-${index}`, scope})),
    ...Array.from({length: 11}, (_, index) => ({id: `general-${index + 1}`, scope: 'general'})),
    {id: 'registration-inscripciones', scope: 'registration', name: 'Inscripciones'},
  ];

  const visible = commissionsForTeamDirectory(rows);
  assert.deepEqual(visible.map((row) => row.id), expectedScopes.map((_, index) => `allowed-${index}`));
  assert.equal(visible.some((row) => row.name === 'Inscripciones'), false);
});

test('directory UI mapping preserves allowed commission data and attaches only its visible members', () => {
  const cards = commissionDirectoryRows(
    [
      {id: 'books-admin', scope: 'books_admin', name: 'Libros · administración', description: 'Inventario'},
      {id: 'hidden-registration', scope: 'registration', name: 'Inscripciones', description: 'No mostrar'},
    ],
    [
      {commission_id: 'books-admin', user_id: 'u-owner', role: 'lead'},
      {commission_id: 'books-admin', user_id: 'missing-user', role: 'member'},
      {commission_id: 'hidden-registration', user_id: 'u-hidden', role: 'lead'},
    ],
    new Map([['u-owner', 'Ana Pérez']]),
  );

  assert.deepEqual(cards, [
    {
      id: 'books-admin',
      scope: 'books_admin',
      name: 'Libros · administración',
      description: 'Inventario',
      members: [
        {commission_id: 'books-admin', user_id: 'u-owner', role: 'lead', name: 'Ana Pérez'},
        {commission_id: 'books-admin', user_id: 'missing-user', role: 'member', name: 'Sin perfil · missing-'},
      ],
    },
  ]);
});
