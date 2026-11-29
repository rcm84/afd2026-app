import test from 'node:test';
import assert from 'node:assert/strict';
import {REGISTRATION_ORIGINS, registrationOriginPayload} from '../src/features/registration/registrationOrigin.js';

test('las opciones de procedencia son una selección única con tres etiquetas', () => {
  assert.deepEqual(REGISTRATION_ORIGINS, [
    {value: 'raifd', label: 'RAIFD'},
    {value: 'iglesia_local', label: 'Local'},
    {value: 'general', label: 'General'},
  ]);
});

test('RAIFD envía solo el origen; el servidor coteja el nombre del participante', () => {
  assert.deepEqual(registrationOriginPayload('raifd'), {
    p_origin: 'raifd',
    p_local_activities: [],
  });
});

test('Local persiste las opciones permitidas sin duplicados', () => {
  assert.deepEqual(registrationOriginPayload('iglesia_local', ['servicios', 'servicios', 'venta_alimento']), {
    p_origin: 'iglesia_local',
    p_local_activities: ['servicios', 'venta_alimento'],
  });
});

test('General no arrastra opciones Local', () => {
  assert.deepEqual(registrationOriginPayload('general', ['servicios']), {
    p_origin: 'general',
    p_local_activities: [],
  });
});

test('rechaza origen u opción Local inválidos', () => {
  assert.throws(() => registrationOriginPayload(''), /Selecciona una sola procedencia/);
  assert.throws(() => registrationOriginPayload('general', ['otra']), /opciones Local válidas/);
});
