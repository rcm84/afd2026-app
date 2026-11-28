// @ts-nocheck
import {useMemo} from 'react';
import {Card, Heading} from '../../shared/ui';
import {msg, sb} from '../../lib/supabase/client';
import {useData} from '../../lib/supabase/data';
import {useTeamAccess} from './access';
import {
  adaptRaifdParticipants,
  matchRaifdPairsWithValidatedDirectory,
  visibleRaifdParticipants,
} from './raifdMatching.js';

// No existe aún una fuente segura y validada para el directorio de parejas.
// Se mantiene null para no convertir una fuente vacía en falsos faltantes.
const validatedDirectory = null;

export default function RaifdPanel() {
  const access = useTeamAccess();
  const allowed = !!(
    access.value &&
    (access.value.coordinator || access.value.commissions.some((commission) => commission.scope === 'raifd'))
  );
  const canRead = allowed && !access.error;

  const data = useData(
    canRead ? `raifd-panel:${access.value.userId}:${access.value.eventId}` : null,
    async () => {
      if (!canRead || !access.value) throw Error('Sin acceso a RAIFD.');
      const rows = [];
      for (let offset = 0; ; offset += 500) {
        const {data: page, error} = await sb
          .from('participants')
          .select('id,full_name')
          .eq('event_id', access.value.eventId)
          .eq('origin_kind', 'raifd')
          .eq('status', 'active')
          .order('full_name', {ascending: true})
          .order('id', {ascending: true})
          .range(offset, offset + 499);
        if (error) throw error;
        rows.push(...(page || []));
        if (!page || page.length < 500) break;
      }
      return rows;
    },
    {cache: false},
  );

  const mappedParticipants = useMemo(() => adaptRaifdParticipants(data.value || []), [data.value]);
  const participants = useMemo(
    () => visibleRaifdParticipants({
      authorized: canRead,
      authorizationError: access.error,
      dataError: data.error,
      participants: mappedParticipants,
    }),
    [canRead, access.error, data.error, mappedParticipants],
  );
  const matchResult = useMemo(
    () => matchRaifdPairsWithValidatedDirectory(participants, validatedDirectory),
    [participants],
  );

  if (access.error) {
    return (
      <main className="page">
        <p role="alert">No se pudo verificar el acceso a RAIFD. Los nombres están ocultos. {access.error}</p>
      </main>
    );
  }

  if (access.value && !allowed) {
    return (
      <main className="page">
        <p role="alert">Sin acceso a RAIFD.</p>
      </main>
    );
  }

  if (!access.value && !access.error) {
    return (
      <main className="page">
        <p role="status">Verificando acceso del equipo…</p>
      </main>
    );
  }

  return (
    <main className="page stack">
      <Heading title="Comisión RAIFD">
        Revisión preliminar de nombres; el cotejo no asigna ni cambia inscripciones.
      </Heading>
      {data.error && <p role="alert">{msg(data.error)}. Los nombres cargados previamente están ocultos.</p>}
      {data.value && !data.error && <p className="muted">{participants.length} participante(s) RAIFD activo(s).</p>}

      {matchResult ? (
        <Card>
          <h2>Cotejo del directorio validado</h2>
          <p>
            {matchResult.pairs.filter((pair) => pair.status === 'complete').length} completas ·{' '}
            {matchResult.pairs.filter((pair) => pair.status === 'partial').length} parciales ·{' '}
            {matchResult.pairs.filter((pair) => pair.status === 'absent').length} sin coincidencias ·{' '}
            {matchResult.pairs.filter((pair) => pair.status === 'review').length} para revisión
          </p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Pareja</th><th>Estado</th><th>Nombre(s) por revisar</th></tr>
              </thead>
              <tbody>
                {matchResult.pairs.map((pair) => (
                  <tr key={pair.pairId}>
                    <td>{pair.pastorNames.join(' / ')}</td>
                    <td>{pair.status}</td>
                    <td>{pair.missingNames.join(', ') || (pair.requiresManualReview ? 'Revisión manual' : '—')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : (
        <Card>
          <h2>Directorio pendiente de validación</h2>
          <p>
            No se calculan ni muestran faltantes hasta validar una fuente segura con identificadores y los nombres de ambos pastores. El archivo público actual no se usa para evitar mezclar datos personales.
          </p>
        </Card>
      )}

      <Card>
        <h2>Participantes RAIFD</h2>
        {data.error && <p>No se pudo cargar el padrón.</p>}
        {!data.error && !data.value && <p>Cargando…</p>}
        {!data.error && data.value && participants.length === 0 && <p>No hay participantes RAIFD activos.</p>}
        {!!participants.length && (
          <ul>
            {participants.map((participant) => <li key={participant.id}>{participant.name}</li>)}
          </ul>
        )}
      </Card>
    </main>
  );
}
