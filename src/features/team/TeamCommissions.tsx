import {useState} from 'react';
import {Card, Heading} from '../../shared/ui';
import {msg, sb} from '../../lib/supabase/client';
import {useData} from '../../lib/supabase/data';
import {useTeamAccess} from './access';
import {commissionDirectoryRows, commissionsForTeamDirectory} from './visibleCommissions';

export function TeamCommissions() {
  const {value: access} = useTeamAccess();
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string>();
  const [chosen, setChosen] = useState<Record<string, string>>({});

  const data = useData(
    access ? `commission-directory:${access.userId}:${access.eventId}` : null,
    async () => {
      const eventId = access!.eventId;
      const {data: commissions, error: commissionsError} = await sb
        .from('commissions')
        .select('id,name,description,scope')
        .eq('event_id', eventId)
        .order('name');
      if (commissionsError) throw commissionsError;

      const visibleCommissions = commissionsForTeamDirectory(commissions ?? []);
      let members: {commission_id: string; user_id: string; role: string}[] = [];
      if (visibleCommissions.length) {
        const {data: rows, error: membersError} = await sb
          .from('commission_members')
          .select('commission_id,user_id,role')
          .eq('event_id', eventId)
          .in('commission_id', visibleCommissions.map((commission) => commission.id))
          .order('user_id');
        if (membersError) throw membersError;
        members = rows ?? [];
      }

      const userIds = [...new Set(members.map((member) => member.user_id))];
      const names = new Map<string, string>();
      for (let index = 0; index < userIds.length; index += 100) {
        const {data: profiles, error: profilesError} = await sb
          .from('profiles')
          .select('id,display_name')
          .in('id', userIds.slice(index, index + 100));
        if (profilesError) throw profilesError;
        for (const profile of profiles) names.set(profile.id, profile.display_name);
      }

      return commissionDirectoryRows(visibleCommissions, members, names);
    },
    {cache: false},
  );

  async function save(commissionId: string) {
    const target = chosen[commissionId];
    if (!access?.coordinator || !target || busy) return;
    setBusy(commissionId);
    setStatus('');
    setError('');
    try {
      const {data: updated, error: updateError} = await sb
        .from('commission_members')
        .update({role: 'lead'})
        .eq('event_id', access.eventId)
        .eq('commission_id', commissionId)
        .eq('user_id', target)
        .select('user_id');
      if (updateError) throw updateError;
      if (updated.length !== 1) throw Error('El miembro ya no pertenece a esta comisión.');
      data.refresh();
      setChosen((current) => ({...current, [commissionId]: ''}));
      setStatus('Responsable actualizado.');
    } catch (exception) {
      setError(msg(exception));
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <main className="page stack">
      <Heading title="Directorio de comisiones">
        {access?.coordinator
          ? 'Coordinación puede cambiar el responsable de las comisiones visibles.'
          : 'Solo aparecen tus comisiones autorizadas.'}
      </Heading>
      <div className="row">
        <button className="btn btn-secondary" onClick={data.refresh}>Actualizar</button>
        {data.value && <span>{data.value.length} comisiones visibles</span>}
      </div>
      {(error || data.error) && <p role="alert">{error || data.error}</p>}
      {status && <p role="status">{status}</p>}
      <div className="grid-cards">
        {data.value?.map((commission) => (
          <Card key={commission.id}>
            <h2>{commission.name}</h2>
            <p>{commission.description}</p>
            <p>
              Responsable: {commission.members
                .filter((member) => member.role === 'lead')
                .map((member) => member.name)
                .join(', ') || 'Sin asignar'}
            </p>
            <h3>Miembros</h3>
            {commission.members.length ? (
              <ul>
                {commission.members.map((member) => (
                  <li key={member.user_id}>
                    {member.name}{member.role === 'lead' ? ' · Responsable' : ''}
                  </li>
                ))}
              </ul>
            ) : <p>No hay miembros asignados.</p>}
            {access?.coordinator && commission.members.length > 0 && (
              <form
                className="stack mt-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  void save(commission.id);
                }}
              >
                <label>
                  Nuevo responsable
                  <select
                    required
                    value={chosen[commission.id] ?? ''}
                    onChange={(event) => setChosen((current) => ({...current, [commission.id]: event.target.value}))}
                  >
                    <option value="">Selecciona un miembro</option>
                    {commission.members.map((member) => (
                      <option key={member.user_id} value={member.user_id}>{member.name}</option>
                    ))}
                  </select>
                </label>
                <button className="btn btn-staff" disabled={!!busy || !chosen[commission.id]}>
                  Guardar responsable
                </button>
              </form>
            )}
          </Card>
        ))}
      </div>
      {data.value?.length === 0 && <p>No hay comisiones visibles para esta cuenta.</p>}
    </main>
  );
}
