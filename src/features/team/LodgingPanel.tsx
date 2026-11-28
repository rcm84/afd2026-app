import {Card, Heading} from '../../shared/ui';
import {sb} from '../../lib/supabase/client';
import {useData} from '../../lib/supabase/data';
import {useTeamAccess} from './access';
import {buildLodgingPlacements} from './lodgingAssignments';

type ParticipantRow = {
  id: string;
  full_name: string;
  province: string;
  hospedaje: string;
  confirmation_status: string;
  status: string;
};

const preferenceLabel: Record<string, string> = {
  necesito: 'Necesita hospedaje',
  tengo: 'Ya tiene hospedaje',
  pago: 'Busca hospedaje de pago',
};

const confirmationLabel: Record<string, string> = {
  preinscrito: 'Preinscrito',
  confirmado: 'Confirmado',
};

export default function LodgingPanel() {
  const access = useTeamAccess();
  const allowed = !!(
    access.value?.coordinator ||
    access.value?.commissions.some((commission) => commission.scope === 'lodging')
  );

  const data = useData(
    access.value && allowed ? `lodging-roster:${access.value.userId}:${access.value.eventId}` : null,
    async () => {
      if (!access.value) throw Error('Sin acceso a Hospedaje.');
      const eventId = access.value.eventId;
      const commission = access.value.commissions.find((item) => item.scope === 'lodging');
      if (!commission) throw Error('No se encontró la comisión de Hospedaje para este evento.');

      const participants: ParticipantRow[] = [];
      for (let offset = 0; ; offset += 500) {
        const {data: page, error} = await sb
          .from('participants')
          .select('id,full_name,province,hospedaje,confirmation_status,status')
          .eq('event_id', eventId)
          .eq('status', 'active')
          .in('confirmation_status', ['preinscrito', 'confirmado'])
          .order('full_name', {ascending: true})
          .order('id', {ascending: true})
          .range(offset, offset + 499);
        if (error) throw error;
        participants.push(...(page || []));
        if (!page || page.length < 500) break;
      }

      const assignments = [];
      for (let offset = 0; ; offset += 500) {
        const {data: page, error} = await sb
          .from('lodging_assignments')
          .select('participant_id,lodging_id,status')
          .eq('event_id', eventId)
          .eq('commission_id', commission.id)
          .neq('status', 'cancelled')
          .order('participant_id', {ascending: true})
          .order('id', {ascending: true})
          .range(offset, offset + 499);
        if (error) throw error;
        assignments.push(...(page || []));
        if (!page || page.length < 500) break;
      }

      const {data: lodgings, error: lodgingError} = await sb
        .from('lodgings')
        .select('id,name')
        .eq('event_id', eventId)
        .eq('commission_id', commission.id)
        .order('name', {ascending: true});
      if (lodgingError) throw lodgingError;

      return {
        participants,
        placements: buildLodgingPlacements(assignments, lodgings || []),
      };
    },
    {cache: false},
  );

  if (access.error) {
    return <main className="page"><p role="alert">No se pudo verificar el acceso a Hospedaje.</p></main>;
  }
  if (!access.value) {
    return <main className="page"><p role="status">Verificando acceso del equipo…</p></main>;
  }
  if (!allowed) {
    return <main className="page"><p role="alert">Sin acceso a Hospedaje.</p></main>;
  }

  return (
    <main className="page stack">
      <Heading title="Hospedaje">
        Participantes activos, preinscritos o confirmados, y su estado de ubicación guardado.
      </Heading>
      <div className="row">
        <button type="button" className="btn btn-secondary" onClick={data.refresh}>Actualizar</button>
        {data.value && !data.error && <span>{data.value.participants.length} registro(s) visibles</span>}
      </div>
      {data.error && <p role="alert">No se pudo cargar la lista de Hospedaje; no se muestran datos anteriores.</p>}
      {!data.error && !data.value && <p role="status">Cargando participantes…</p>}
      {!data.error && data.value && (
        <Card>
          <p className="muted">
            “Ubicado” requiere una asignación guardada como confirmada. Una propuesta sigue pendiente;
            sin asignación activa (incluida una cancelada) se muestra “No ubicado”. Este panel es de solo lectura.
          </p>
          {data.value.participants.length ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Participante</th>
                    <th scope="col">Provincia</th>
                    <th scope="col">Preferencia</th>
                    <th scope="col">Inscripción</th>
                    <th scope="col">Ubicación guardada</th>
                  </tr>
                </thead>
                <tbody>
                  {data.value.participants.map((participant) => {
                    const placement = data.value!.placements[participant.id];
                    const lodgingNames = placement?.lodgingNames.join(', ');
                    let locationLabel = 'No ubicado';
                    if (placement?.state === 'placed') locationLabel = `Ubicado · ${lodgingNames}`;
                    else if (placement?.state === 'proposed') locationLabel = `Propuesta pendiente · ${lodgingNames}`;
                    else if (placement?.state === 'review') {
                      locationLabel = lodgingNames
                        ? `Revisar asignaciones · ${lodgingNames}`
                        : 'Revisar asignación';
                    }

                    return (
                      <tr key={participant.id}>
                        <td>{participant.full_name}</td>
                        <td>{participant.province}</td>
                        <td>{preferenceLabel[participant.hospedaje] || 'Preferencia por revisar'}</td>
                        <td>{confirmationLabel[participant.confirmation_status] || participant.confirmation_status}</td>
                        <td>{locationLabel}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p>No hay participantes activos preinscritos o confirmados.</p>
          )}
        </Card>
      )}
    </main>
  );
}
