import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';

const sourcePath = new URL('../src/features/team/financeExpected.ts', import.meta.url);
const source = await readFile(sourcePath, 'utf8');
const {outputText} = ts.transpileModule(source, {
  compilerOptions: {target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext},
});
const moduleUrl = `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`;
const {expectedRegistrationTotal} = await import(moduleUrl);

const participant = (status, confirmation_status, amount_due) => ({
  status,
  confirmation_status,
  amount_due,
});

test('suma amount_due solo para participantes activos confirmados en puerta', () => {
  const result = expectedRegistrationTotal([
    participant('active', 'confirmado', 125),
    participant('active', 'confirmado', '75.50'),
    participant('active', 'preinscrito', 900),
    participant('cancelled', 'confirmado', 800),
    participant('active', 'cancelado', 700),
  ]);

  assert.deepEqual(result, {amount: 200.5, participants: 2});
});

test('usa el amount_due asignado sin asumir que Local es gratis ni sumar VIP a la tarifa base', () => {
  const result = expectedRegistrationTotal([
    participant('active', 'confirmado', 40), // Local con precio configurado.
    participant('active', 'confirmado', 180), // VIP ya reflejado en amount_due.
  ]);

  assert.deepEqual(result, {amount: 220, participants: 2});
});

test('no convierte un importe inválido en una cantidad esperada', () => {
  const result = expectedRegistrationTotal([
    participant('active', 'confirmado', 'not-a-number'),
    participant('active', 'confirmado', null),
  ]);

  assert.deepEqual(result, {amount: 0, participants: 1});
});
