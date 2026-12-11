import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const offline = await readFile(new URL('../src/lib/db/offline.ts', import.meta.url), 'utf8');
const login = await readFile(new URL('../src/features/auth/LoginPage.tsx', import.meta.url), 'utf8');
const checkin = await readFile(new URL('../src/lib/sync/checkin.ts', import.meta.url), 'utf8');

test('account switch counts only pending and review operations belonging to that account', () => {
  assert.match(offline, /export async function accountQueueSummary\(id:string\)/);
  assert.match(offline, /operation\.owner===id&&operation\.state==='pending'/);
  assert.match(offline, /operation\.owner===id&&operation\.state==='review'/);
  assert.match(login, /const queued=await accountQueueSummary\(id\)/);
  assert.match(login, /No se borrarán: seguirán guardados con su cuenta original/);
});

test('the selected check-in scope is stored per account and legacy scope migrates to its current account', () => {
  assert.match(offline, /scopeStorageKey=\(id:string\)=>`\$\{LEGACY_SCOPE\}:\$\{id\}`/);
  assert.match(offline, /localStorage\.setItem\(scopeStorageKey\(activeOwner\),id\)/);
  assert.match(offline, /function migrateLegacyScope\(id:string\)/);
  assert.match(offline, /if\(previous\)migrateLegacyScope\(previous\)/);
});

test('releasing the active account does not delete or reassign its offline queue', () => {
  const release = offline.match(/export function releaseOwnerForAccountSwitch\(id:string\)\{[\s\S]*?\n\}/)?.[0];
  assert.ok(release);
  assert.match(release, /if\(owner\(\)!==id\)throw Error/);
  assert.match(release, /localStorage\.removeItem\(OWNER\)/);
  assert.doesNotMatch(release, /db\.|clearPrivate|delete\(/);
  assert.match(login, /releaseOwnerForAccountSwitch\(id\)/);
  assert.doesNotMatch(login, /clearPrivate\(/);
});

test('check-in synchronization remains bound to its original owner and never crosses accounts', () => {
  assert.match(checkin, /owner\(\)!==scope\.owner/);
  assert.match(checkin, /user\.id!==scope\.owner\|\|owner\(\)!==scope\.owner/);
});

test('only inscription accounts keep the local account/device switch disabled', () => {
  assert.match(login, /const isInscription=!!\(access\.value\?\.inscriptionAdmin\|\|access\.value\?\.inscriptionOps\)/);
  assert.match(login, /disabled=\{busy\|\|!access\.value\|\|isInscription\}/);
  assert.match(login, /Cuenta de Inscripción fijada a este dispositivo/);
  assert.match(login, /releaseOwnerForAccountSwitch\(id\)/);
});
