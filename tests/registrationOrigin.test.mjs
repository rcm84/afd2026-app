import test from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {REGISTRATION_ORIGINS, registrationOriginPayload} from '../src/features/registration/registrationOrigin.js';

const formSource = readFileSync('src/features/registration/RegistrationForm.tsx', 'utf8');
const inscriptionSource = readFileSync('src/features/team/InscriptionPanel.tsx', 'utf8');

test('las opciones de procedencia son una selección única con tres etiquetas', () => {
  assert.deepEqual(REGISTRATION_ORIGINS, [
    {value: 'raifd', label: 'RAIFD (cobertura directa)'},
    {value: 'iglesia_local', label: 'Local (Iglesia Fuego y Dinámica)'},
    {value: 'general', label: 'Otras redes y congregaciones'},
  ]);
});

test('RAIFD envía solo el origen; el servidor coteja el nombre del participante', () => {
  assert.deepEqual(registrationOriginPayload('raifd'), {
    p_origin: 'raifd',
    p_local_activities: [],
  });
});

test('Local persiste las opciones permitidas sin duplicados en modo de equipo', () => {
  assert.deepEqual(registrationOriginPayload('iglesia_local', ['servicios', 'servicios', 'venta_alimento'], 'team'), {
    p_origin: 'iglesia_local',
    p_local_activities: ['servicios', 'venta_alimento'],
  });
});

test('el modo público no muestra ni envía actividades Local aunque haya estado previo', () => {
  assert.deepEqual(registrationOriginPayload('iglesia_local', ['servicios', 'venta_alimento'], 'public'), {
    p_origin: 'iglesia_local',
    p_local_activities: [],
  });
  assert.match(formSource, /mode === 'team' && originKind === 'iglesia_local'/);
  assert.match(formSource, /registrationOriginPayload\(originKind, localActivities, mode\)/);
});

test('la nota de Inscripción distingue las opciones internas del formulario público', () => {
  assert.match(inscriptionSource, /El formulario público no muestra Servicios ni Venta de alimento/);
  assert.doesNotMatch(inscriptionSource, /mismo formulario público, con exactamente los mismos campos y opciones/i);
});

test('General no arrastra opciones Local', () => {
  assert.deepEqual(registrationOriginPayload('general', ['servicios']), {
    p_origin: 'general',
    p_local_activities: [],
  });
});

test('rechaza origen u opción Local inválidos', () => {
  assert.throws(() => registrationOriginPayload(''), /Selecciona una sola procedencia/);
  assert.throws(() => registrationOriginPayload('general', ['otra'], 'team'), /opciones Local válidas/);
});
