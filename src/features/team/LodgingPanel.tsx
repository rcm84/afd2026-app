import {useState} from 'react';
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
  hospedaje_confirmado: boolean;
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
  const coordinator = !!access.value?.coordinator;
  const isLodging = !!access.value?.commissions.some((commission) => commission.scope === 'lodging');
  const allowed = !!(coordinator || access.value?.financeAdmin || isLodging);
  const canEdit = !!(access.value && !coordinator && (access.value.financeAdmin || isLodging));
  const [busyId, setBusyId] = useState<string | null>(null);
  const [mutationError, setMutationError] = useState('');
  const [notice, setNotice] = useState('');

  const data = useData(
    access.value && allowed ? `lodging-confirmation:${access.value.userId}:${access.value.eventId}` : null,
    async () => {
      if (!access.value) throw Error('Sin acceso a Hospedaje.');
      const {data: roster, error} = await sb.rpc('get_lodging_confirmation_roster', {
        p_event: access.value.eventId,
      });
      if (error) throw error;
      if (!Array.isArray(roster)) throw Error('La respuesta del padrón de Hospedaje no es válida.');
      return {participants: roster as ParticipantRow[]};
    },
    {cache: false},
  );

  async function changeConfirmation(participant: ParticipantRow) {
    if (!access.value || !canEdit || busyId) return;
    const confirmed = !participant.hospedaje_confirmado;
    const action = confirmed ? 'marcar' : 'desmarcar';
    const prompt = confirmed
      ? `¿Confirmas que ${participant.full_name} ya tiene hospedaje?`
      : `¿Retiras la confirmación de hospedaje de ${participant.full_name}?`;
    if (!window.confirm(prompt)) return;

    setBusyId(participant.id);
    setMutationError('');
    setNotice('');
    try {
      const {data: saved, error} = await sb.rpc('set_lodging_confirmation', {
        p_event: access.value.eventId,
        p_participant: participant.id,
        p_confirmed: confirmed,
      });
      if (error) throw error;
      if (saved !== confirmed) throw Error('El servidor no confirmó el cambio solicitado.');
      data.refresh();
      setNotice(confirmed ? 'Hospedaje marcado como confirmado.' : 'Confirmación de hospedaje retirada.');
    } catch (error) {
      setMutationError(error instanceof Error ? error.message : `No se pudo ${action} la confirmación.`);
    } finally {
      setBusyId(null);
    }
  }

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

  function participantRow(participant: ParticipantRow) {
    const label = participant.hospedaje_confirmado ? 'Hospedaje confirmado' : 'Hospedaje pendiente';
    return (
      <li key={participant.id} className="stack">
        <div>
          <strong>{participant.full_name}</strong> · {participant.province || 'Provincia no indicada'} · {confirmationLabel[participant.confirmation_status] || participant.confirmation_status}
        </div>
        <div className="row between">
          <strong>{label}</strong>
          {canEdit && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busyId !== null}
              onClick={() => void changeConfirmation(participant)}
              aria-label={`${participant.hospedaje_confirmado ? 'Desmarcar' : 'Marcar'} hospedaje confirmado para ${participant.full_name}`}
            >
              {participant.hospedaje_confirmado ? 'Desmarcar confirmación' : 'Marcar hospedaje confirmado'}
            </button>
          )}
        </div>
      </li>
    );
  }

  return (
    <main className="page stack">
      <Heading title="Hospedaje">
        {canEdit
          ? 'Consulta participantes activos y confirma únicamente si ya tienen hospedaje; no se asignan lugares ni se gestionan alojamientos.'
          : 'Coordinación consulta el estado de confirmación en modo de solo lectura.'}
      </Heading>
      {mutationError && <p role="alert">{mutationError}</p>}
      {notice && <p role="status">{notice}</p>}
      {data.error && <p role="alert">No se pudo cargar el padrón de Hospedaje; no se muestran datos anteriores.</p>}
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
                    <ul className="stack">{group.map(participantRow)}</ul>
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
                <ul className="stack">{unclassified.map(participantRow)}</ul>
              </Card>
            )}
          </div>
        </>
      )}
      {busyId && <BrandActivity active label="Guardando confirmación…"/>}
    </main>
  );
}
