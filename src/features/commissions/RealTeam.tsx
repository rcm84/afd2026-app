import {Link, useParams} from 'react-router-dom';
import {Action, Card, Heading} from '../../shared/ui';
import {db, owner} from '../../lib/db/offline';
import {event, sb} from '../../lib/supabase/client';
import {useData} from '../../lib/supabase/data';
import {staffUser} from '../../lib/sync/checkin';
import {Fresh, stamp} from '../public/DirectoryPages';
import {SessionControls} from '../auth/LoginPage';
import {useTeamAccess} from '../team/access';
import {useLiveQuery} from 'dexie-react-hooks';
import {commissionsForTeamDirectory, isVisibleCommissionScope} from '../team/visibleCommissions';

export function Team({coord = false}: {coord?: boolean}) {
  const access = useTeamAccess();
  const booksOnly = !!access.value?.booksOnly;
  const booksAdmin = !!access.value?.booksAdmin;
  const booksSell = !!access.value?.booksSell;
  return <main className="page"><Heading title={coord ? 'Coordinación' : 'Equipo AFD'}/><div className="grid-cards"><Card><div className="stack">{coord ? <>
    <Action to="/coordinacion/agenda" tone="staff">Editar agenda</Action>
    <Action to="/coordinacion/participantes" tone="staff">Participantes</Action>
    <Action to="/coordinacion/comisiones" tone="secondary">Directorio de comisiones</Action>
    <Action to="/equipo/venta-libros" tone="secondary">Venta de libros</Action>
  </> : booksOnly ? <>
    <Action to="/equipo/venta-libros" tone="staff">{booksAdmin && !booksSell ? 'Admin inventario libros' : booksSell && !booksAdmin ? 'Punto de venta libros' : 'Venta de libros'}</Action>
    <Action to="/equipo/sincronizacion" tone="gold">Ver sincronización</Action>
  </> : <>
    <Action to="/equipo/puerta" tone="staff">Abrir puerta</Action>
    <Action to="/equipo/sincronizacion" tone="gold">Ver sincronización</Action>
    <Action to="/equipo/directorio-comisiones" tone="secondary">Directorio de comisiones</Action>
    <Action to="/equipo/participantes" tone="secondary">Participantes</Action>
    <Action to="/equipo/hospedaje" tone="secondary">Hospedaje</Action>
    {(booksAdmin || booksSell) && <Action to="/equipo/venta-libros" tone="secondary">Venta de libros</Action>}
  </>}</div></Card><SessionControls/></div></main>;
}

export function Commissions() {
  const d = useData(owner() ? `private:${owner()}:commissions:visible-v1` : null, async () => {
    const ev = await event();
    await staffUser();
    const {data, error} = await sb.from('commissions').select('id,name,description,scope').eq('event_id', ev.id).order('name');
    if (error) throw error;
    return commissionsForTeamDirectory(data ?? []);
  });
  return <main className="page"><Heading title="Comisiones"/><Fresh data={d}/><div className="grid-cards">{d.value?.map((c) => <Card key={c.id}><h2>{c.name}</h2><p>{c.description}</p><Action to={`/equipo/comisiones/${c.id}`} tone="staff">Abrir comisión</Action></Card>)}</div>{d.value?.length === 0 && <p>No hay comisiones visibles para esta cuenta.</p>}</main>;
}

export function Commission({participants = false}: {participants?: boolean}) {
  const {id} = useParams();
  const d = useData(owner() && id ? `private:${owner()}:commission:${id}:visible-v1` : null, async () => {
    const ev = await event();
    await staffUser();
    const {data: commission, error} = await sb.from('commissions').select('id,name,description,scope').eq('event_id', ev.id).eq('id', id!).maybeSingle();
    if (error) throw error;
    if (!commission || !isVisibleCommissionScope(commission.scope)) throw Error('Comisión no encontrada');
    const {data: tasks, error: taskError} = await sb.from('commission_tasks').select('id,title,description,status,due_at,assignee_id').eq('event_id', ev.id).eq('commission_id', id!).order('due_at');
    if (taskError) throw taskError;
    const {data: shifts, error: shiftError} = await sb.from('commission_shifts').select('id,title,starts_at,ends_at,location_text').eq('event_id', ev.id).eq('commission_id', id!).order('starts_at');
    if (shiftError) throw shiftError;
    return {commission, tasks, shifts};
  });
  return <main className="page"><Heading title={d.value?.commission.name ?? (participants ? 'Participantes de comisión' : 'Comisión')}/><Fresh data={d}/>{d.value && <><p>{d.value.commission.description}</p><h2>Tareas</h2><div className="stack">{d.value.tasks.map((task) => <div className="task" key={task.id}><div><h3>{task.title}</h3><p className="muted">{task.description || 'Sin detalle'}{task.due_at ? ` · vence ${stamp(task.due_at)}` : ''}</p></div><span className="chip">{task.status}</span></div>)}</div>{!d.value.tasks.length && <p>No hay tareas.</p>}<h2>Turnos</h2><div className="stack">{d.value.shifts.map((shift) => <Card key={shift.id}><h3>{shift.title}</h3><p>{stamp(shift.starts_at)} – {stamp(shift.ends_at)} · {shift.location_text || 'Sin lugar'}</p></Card>)}</div>{!d.value.shifts.length && <p>No hay turnos.</p>}</>}</main>;
}

export function SyncStatus() {
  const items = useLiveQuery(async () => {
    const activeOwner = owner();
    if (!activeOwner) return [];
    return db.ops.filter((operation) => operation.owner === activeOwner && operation.state !== 'ack').toArray();
  }, []);
  return <main className="page page-narrow"><Heading title="Sincronización"/><Card><p>{items?.length ?? 0} operación(es) de check-in pendientes o en revisión.</p><ul>{items?.map((operation) => <li key={operation.id}>{operation.state} · {stamp(operation.scanned)}{operation.error ? ` · ${operation.error}` : ''}</li>)}</ul>{!items?.length && <p>Todo sincronizado.</p>}</Card></main>;
}
