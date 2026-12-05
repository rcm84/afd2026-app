import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const access = await readFile(new URL('../src/features/team/access.tsx', import.meta.url), 'utf8');
const participants = await readFile(new URL('../src/features/team/TeamParticipants.tsx', import.meta.url), 'utf8');
const app = await readFile(new URL('../src/app/App.tsx', import.meta.url), 'utf8');
const team = await readFile(new URL('../src/features/commissions/RealTeam.tsx', import.meta.url), 'utf8');

test('Inscription admin, ops and Coordinación have a visible read-only Participants link', () => {
  assert.match(access, /if\(a\.coordinator\|\|a\.inscriptionAdmin\|\|a\.inscriptionOps\) links\.push\(\['\/equipo\/participantes','Participantes'\]\)/);
  assert.match(participants, /a\.coordinator\|\|a\.inscriptionAdmin\|\|a\.inscriptionOps\|\|a\.commissions\.some\(c=>c\.scope==='registration'\)/);
  assert.ok(app.includes('<Route path="/equipo/participantes" element={<TeamParticipants/>}/>'));
});

test('the coordinator participant card and its route remain available', () => {
  assert.match(team, /coord && <Card>/);
  assert.match(team, /<Action to="\/coordinacion\/participantes" tone="staff">Participantes<\/Action>/);
  assert.ok(app.includes('<Route path="/coordinacion/participantes" element={<TeamParticipants/>}/>'));
});

test('Participants keeps the existing name-or-folio search and agreed columns without wristbands', () => {
  assert.match(participants, /Buscar por nombre o folio<input/);
  assert.match(participants, /normalize\(x\.name\)\.includes\(q\)\|\|String\(x\.folio\)===q/);
  assert.match(participants, /<th scope="col">Folio<\/th><th scope="col">Nombre<\/th><th scope="col">Rol ministerial<\/th>/);
  assert.doesNotMatch(participants, /manilla|wristband/i);
});
