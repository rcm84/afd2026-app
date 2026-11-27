import {useState} from 'react';
import {Link,useParams} from 'react-router-dom';
import {Action,Card,Heading} from '../../shared/ui';
import {owner,scopeKey,db} from '../../lib/db/offline';
import {event,msg,sb} from '../../lib/supabase/client';
import {useData} from '../../lib/supabase/data';
import {staffUser} from '../../lib/sync/checkin';
import {Fresh,stamp} from '../public/DirectoryPages';
import {SessionControls} from '../auth/LoginPage';
import {useTeamAccess} from '../team/access';
import {useLiveQuery} from 'dexie-react-hooks';
export function Team({coord=false}:{coord?:boolean}){
  const access=useTeamAccess();
  const booksOnly=!!access.value?.booksOnly;
  const booksAdmin=!!access.value?.booksAdmin;
  const booksSell=!!access.value?.booksSell;
  return <main className="page"><Heading title={coord?'Coordinación':'Equipo AFD'}/><div className="grid-cards"><Card><div className="stack">{
    coord?<>
      <Action to="/coordinacion/agenda" tone="staff">Editar agenda</Action>
      <Action to="/coordinacion/participantes" tone="staff">Participantes</Action>
      <Action to="/coordinacion/avisos" tone="staff">Avisos</Action>
      <Action to="/coordinacion/comisiones" tone="secondary">Directorio de comisiones</Action>
      <Action to="/equipo/venta-libros" tone="secondary">Venta de libros</Action>
    </>: 
    booksOnly?<>
      <Action to="/equipo/venta-libros" tone="staff">{booksAdmin && !booksSell ? 'Admin inventario libros' : booksSell && !booksAdmin ? 'Punto de venta libros' : 'Venta de libros'}</Action>
      <Action to="/equipo/sincronizacion" tone="gold">Ver sincronización</Action>
    </>:<>
      <Action to="/equipo/puerta" tone="staff">Abrir puerta</Action>
      <Action to="/equipo/sincronizacion" tone="gold">Ver sincronización</Action>
      <Action to="/equipo/directorio-comisiones" tone="secondary">Directorio de comisiones</Action>
      <Action to="/equipo/participantes" tone="secondary">Participantes</Action>
      <Action to="/equipo/hospedaje" tone="secondary">Hospedaje</Action>
      {(booksAdmin||booksSell)&&<Action to="/equipo/venta-libros" tone="secondary">Venta de libros</Action>}
    </>
  }</div></Card><SessionControls/></div></main>;
}
export function Commissions(){const d=useData(owner()?`private:${owner()}:commissions`:null,async()=>{const ev=await event();await staffUser();const {data,error}=await sb.from('commissions').select('id,name,description').eq('event_id',ev.id).order('name');if(error)throw error;return data;});return <main className="page"><Heading title="Comisiones"/><Fresh data={d}/><div className="grid-cards">{d.value?.map(c=><Card key={c.id}><h2>{c.name}</h2><p>{c.description}</p><Action to={`/equipo/comisiones/${c.id}`} tone="staff">Abrir comisión</Action></Card>)}</div>{d.value?.length===0&&<p>No tienes comisiones asignadas.</p>}</main>;}
function parseRoster(raw:unknown){if(!Array.isArray(raw))throw Error('Padrón no válido');const fields=['id','name','church','province','whatsapp','status'] as const;return raw.map((v:unknown)=>{if(!v||typeof v!=='object')throw Error('Fila no válida');const o=v as Record<string,unknown>;if(fields.some(f=>typeof o[f]!=='string'))throw Error('Fila de padrón no válida');return Object.fromEntries(fields.map(f=>[f,o[f]])) as Record<typeof fields[number],string>;});}
export function Commission({participants=false}:{participants?:boolean}){const {id}=useParams();const [selection,setSelection]=useState('');const [roster,setRoster]=useState<ReturnType<typeof parseRoster>>([]);const [busy,setBusy]=useState(false);const [status,setStatus]=useState('');const d=useData(owner()&&id?`private:${owner()}:commission:${id}`:null,async()=>{const ev=await event();await staffUser();const {data:c,error}=await sb.from('commissions').select('id,name,description').eq('event_id',ev.id).eq('id',id!).maybeSingle();if(error)throw error;if(!c)throw Error('Comisión no encontrada');const {data:tasks,error:te}=await sb.from('commission_tasks').select('id,title,description,status,due_at,assignee_id').eq('event_id',ev.id).eq('commission_id',id!).order('due_at');if(te)throw te;const {data:shifts,error:se}=await sb.from('commission_shifts').select('id,title,starts_at,ends_at,location_text').eq('event_id',ev.id).eq('commission_id',id!).order('starts_at');if(se)throw se;return {commission:c,tasks,shifts};});const local=useLiveQuery(async()=>{if(!owner()||!id)return [];return db.outbox.where('scope').equals(scopeKey('commission',id)).toArray();},[id]);return <main className="page"><Heading title={d.value?.commission.name??'Comisión'}/><Fresh data={d}/>{d.value&&<><p>{d.value.commission.description}</p><h2>Tareas</h2><div className="stack">{d.value.tasks.map(t=><div className="task" key={t.id}><div><h3>{t.title}</h3><p className="muted">{t.description||'Sin detalle'}{t.due_at?` · vence ${stamp(t.due_at)}`:''}</p></div><span className="chip">{t.status}</span></div>)}</div>{!d.value.tasks.length&&<p>No hay tareas.</p>}<h2>Turnos</h2><div className="stack">{d.value.shifts.map(s=><Card key={s.id}><h3>{s.title}</h3><p>{stamp(s.starts_at)} – {stamp(s.ends_at)} · {s.location_text||'Sin lugar'}</p></Card>)}</div>{!d.value.shifts.length&&<p>No hay turnos.</p>}</>}{local&&local.length>0&&<p className="muted">{local.length} cambio(s) en cola offline.</p>}{status&&<p role="alert">{status}</p>}</main>;}
export function SyncStatus(){const items=useLiveQuery(()=>owner()?db.outbox.toArray():[],[]);return <main className="page page-narrow"><Heading title="Sincronización"/><Card><p>{items?.length??0} operaciones pendientes de subir.</p><ul>{items?.map(i=><li key={i.id}>{i.scope} · {i.op} · {stamp(i.created_at)}</li>)}</ul>{!items?.length&&<p>Todo sincronizado.</p>}</Card></main>;}
