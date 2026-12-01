import {BrandActivity, Card, Heading} from '../../shared/ui';
import {sb} from '../../lib/supabase/client';
import {useData} from '../../lib/supabase/data';
import {useTeamAccess} from './access';

type ParticipantRow = {
  id: string;
  full_name: string;
  province: string;
  hospedaje: string | null;
  confirmation_status: string;
  status: string;
};

const preferences = [
  {value: 'necesito', label: 'Necesita hospedaje'},
  {value: 'tengo', label: 'Ya tiene hospedaje'},
  {value: 'pago', label: 'Busca hospedaje de pago'},
] as const;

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
      const participants: ParticipantRow[] = [];
      for (let offset = 0; ; offset += 500) {
        const {data: page, error} = await sb
          .from('participants')
          .select('id,full_name,province,hospedaje,confirmation_status,status')
          .eq('event_id', access.value.eventId)
          .eq('status', 'active')
          .in('confirmation_status', ['preinscrito', 'confirmado'])
          .order('full_name', {ascending: true})
          .order('id', {ascending: true})
          .range(offset, offset + 499);
        if (error) throw error;
        participants.push(...(page || []));
        if (!page || page.length < 500) break;
      }
      return {participants};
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

  const participants = data.value?.participants || [];
  const unclassified = participants.filter((participant) => !preferences.some(({value}) => value === participant.hospedaje));

  return (
    <main className="page stack">
      <Heading title="Hospedaje">
        Preferencias registradas en Inscripción. Esta vista es de solo lectura: no se agregan ni gestionan alojamientos o asignaciones.
      </Heading>
      {data.error && <p role="alert">No se pudo cargar la información de Inscripción; no se muestran datos anteriores.</p>}
      {!data.error && !data.value && <BrandActivity active={data.loading} label="Cargando inscripciones…"/>}
      {!data.error && data.value && (
        <>
          <p className="muted">
            {participants.length === 1
              ? '1 inscripción activa, preinscrita o confirmada.'
              : `${participants.length} inscripciones activas, preinscritas o confirmadas.`}
          </p>
          <div className="grid-cards">
            {preferences.map(({value, label}) => {
              const group = participants.filter((participant) => participant.hospedaje === value);
              return (
                <Card key={value}>
                  <h2>{label}</h2>
                  <p className="eyebrow">{group.length} {group.length === 1 ? 'participante' : 'participantes'}</p>
                  {group.length ? (
                    <ul className="stack">
                      {group.map((participant) => (
                        <li key={participant.id}>
                          <strong>{participant.full_name}</strong> · {participant.province || 'Provincia no indicada'} · {confirmationLabel[participant.confirmation_status] || participant.confirmation_status}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="muted">No hay participantes en esta preferencia.</p>
                  )}
                </Card>
              );
            })}
            {unclassified.length > 0 && (
              <Card>
                <h2>Preferencia por revisar</h2>
                <p className="eyebrow">{unclassified.length} {unclassified.length === 1 ? 'participante' : 'participantes'}</p>
                <ul className="stack">
                  {unclassified.map((participant) => (
                    <li key={participant.id}>
                      <strong>{participant.full_name}</strong> · {participant.province || 'Provincia no indicada'} · {confirmationLabel[participant.confirmation_status] || participant.confirmation_status}
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </div>
        </>
      )}
    </main>
  );
}
