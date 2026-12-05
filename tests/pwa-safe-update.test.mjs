import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const config=readFileSync('vite.config.ts','utf8');
const app=readFileSync('src/app/App.tsx','utf8');
const prompt=readFileSync('src/features/pwa/SafeUpdatePrompt.tsx','utf8');
const checkin=readFileSync('src/lib/sync/checkin.ts','utf8');

test('el registro PWA es manual, en modo prompt y conserva cacheables los assets con hash',()=>{
  assert.match(config,/registerType:'prompt',injectRegister:false/);
  assert.match(config,/globPatterns:\['\*\*\/\*\.{js,css,html,svg,png,ico,woff2}'\]/);
  assert.match(config,/skipWaiting:false/);
  assert.match(config,/clientsClaim:false/);
  assert.match(prompt,/registerSW\(/);
  assert.match(prompt,/onNeedRefresh\(\)/);
  assert.match(prompt,/onRegisteredSW/);
  assert.match(prompt,/registration\.update\(\)/);
  assert.match(app,/<SafeUpdatePrompt\/>/);
});

test('la actualización solo se aplica por una acción explícita tras volver a comprobar pendientes y actividad',()=>{
  assert.equal((prompt.match(/db\.ops\.filter\(op=>op\.state==='pending'\)\.count\(\)/g)||[]).length,2);
  assert.match(prompt,/withExclusiveCheckinUpdate\(async\(\)=>\{/);
  assert.match(prompt,/if\(checkinOperationActive\(\)\)return \{state:'active' as const\}/);
  assert.match(prompt,/await apply\(true\)/);
  assert.match(prompt,/gate==='ready'&&!applying/);
  assert.doesNotMatch(prompt,/location\.reload|skipWaiting\(/);
});

test('si hay pendientes, actividad, error o no hay Web Locks, no se muestra el botón de actualizar',()=>{
  assert.match(prompt,/if\(result\.state==='unsupported'\)\{setGate\('unsupported'\)/);
  assert.match(prompt,/if\(result\.state==='busy'\|\|result\.value\.active\)\{setGate\('active'\)/);
  assert.match(prompt,/setGate\(result\.value\.pending\?'pending':'ready'\)/);
  assert.match(prompt,/setGate\('error'\)/);
  assert.match(prompt,/Este navegador no permite verificar de forma segura otras pestañas/);
  assert.match(prompt,/Sincronízalas antes de actualizar/);
});

test('el trabajo de check-in usa el mismo bloqueo y las operaciones pendientes conservan sus identificadores',()=>{
  assert.match(checkin,/const CHECKIN_ACTIVITY_LOCK='afd2026-checkin-activity'/);
  assert.match(checkin,/mode:'shared'/);
  assert.match(checkin,/mode:'exclusive',ifAvailable:true/);
  assert.match(checkin,/export async function record\([\s\S]*?withCheckinOperation\(/);
  assert.match(checkin,/export async function download\([\s\S]*?withCheckinOperation\(/);
  assert.match(checkin,/export async function sync\([\s\S]*?withCheckinOperation\(/);
  assert.match(checkin,/p_operation:op\.id/);
  assert.match(checkin,/state:'pending'/);
  assert.doesNotMatch(prompt,/db\.ops\.(delete|clear|bulkDelete|bulkPut)|localStorage|caches\./);
});
