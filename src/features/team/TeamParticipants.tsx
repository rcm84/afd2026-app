import {useEffect,useMemo,useState} from 'react';
import {Card,Heading} from '../../shared/ui';
import {sb} from '../../lib/supabase/client';
import {useData} from '../../lib/supabase/data';
import {useTeamAccess} from './access';
import {BrandActivity} from '../../shared/ui';

const codes=['miembro','lider','pastor','evangelista','profeta','apostol'];
type Row={id:string;name:string;folio:number;code:string};

function fromManifest(raw:unknown):Row[]{
 if(!raw||typeof raw!=='object'||!('participants' in raw)||!Array.isArray(raw.participants))throw Error('El manifiesto no tiene el formato esperado.');
 return raw.participants.map((x:unknown)=>{if(!x||typeof x!=='object'||!('id' in x)||typeof x.id!=='string'||!('name' in x)||typeof x.name!=='string'||!('registration_number' in x)||typeof x.registration_number!=='number'||!('type' in x)||typeof x.type!=='string')throw Error('Fila de manifiesto no válida.');return {id:x.id,name:x.name,folio:x.registration_number,code:x.type};});
}

const normalize=(s:string)=>s.normalize('NFD').replace(/\p{Diacritic}/gu,'').trim().toLowerCase();

export function TeamParticipants(){
 const {value:a}=useTeamAccess();
 const allowed=a&&(a.coordinator||a.inscriptionAdmin||a.inscriptionOps||a.commissions.some(c=>c.scope==='registration'));
 const [query,setQuery]=useState('');
 const [page,setPage]=useState(0);
 const d=useData(allowed?`participant-panel:${a!.userId}:${a!.eventId}`:null,async()=>{
  const event=a!.eventId;
  const {data:roles,error}=await sb.from('participant_types').select('code,label').eq('event_id',event).in('code',codes);
  if(error)throw error;
  let rows:Row[]=[];
  if(a!.coordinator){
   let cursor=0;
   for(;;){
    const {data,error:e}=await sb.from('participants').select('id,full_name,registration_number,approved_type').eq('event_id',event).gt('registration_number',cursor).order('registration_number').limit(500);
    if(e)throw e;
    if(!data.length)break;
    rows.push(...data.map(x=>({id:x.id,name:x.full_name,folio:x.registration_number,code:x.approved_type})));
    cursor=data[data.length-1].registration_number;
   }
  }else{
   const {data,error:e}=await sb.rpc('get_checkin_manifest',{p_event:event});
   if(e)throw e;
   rows=fromManifest(data);
  }
  rows.sort((x,y)=>x.folio-y.folio);
  return {roles,rows};
 },{cache:false});
 const roles=useMemo(()=>d.value?.roles??[],[d.value]);
 const filtered=useMemo(()=>{
  const q=normalize(query);
  return (d.value?.rows??[]).filter(x=>!q||normalize(x.name).includes(q)||String(x.folio)===q);
 },[d.value,query]);
 const max=Math.max(0,Math.ceil(filtered.length/50)-1);
 const display=Math.min(page,max);
 useEffect(()=>{setPage(0);},[a?.eventId,a?.userId]);

 return <main className="page stack">
  <Heading title="Participantes">Folio, nombre y rol ministerial.</Heading>
  {a&&!allowed&&<p>No tienes acceso al padrón de Inscripciones.</p>}
  {d.error&&<p role="alert">{d.error}</p>}
  <BrandActivity active={d.loading} label={d.value?'Actualizando participantes…':'Cargando participantes…'}/>
  {allowed&&<>
   <div className="row">
    <button className="btn btn-secondary" onClick={d.refresh}>Actualizar</button>
    {d.value&&<span>{d.value.rows.length} participantes</span>}
   </div>
   <Card>
    <label>Buscar por nombre o folio<input value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}}/></label>
    <div className="table-wrap mt-4">
     <table>
      <thead><tr><th scope="col">Folio</th><th scope="col">Nombre</th><th scope="col">Rol ministerial</th></tr></thead>
      <tbody>{filtered.slice(display*50,display*50+50).map(p=>{
       const role=roles.find(x=>x.code===p.code);
       return <tr key={p.id}><td>{p.folio}</td><td>{p.name}</td><td>{role?.label??'Sin rol ministerial reconocido'}</td></tr>;
      })}</tbody>
     </table>
    </div>
    {!filtered.length&&d.value&&<p>No hay resultados.</p>}
    {max>0&&<div className="row mt-4">
     <button className="btn btn-secondary" disabled={display===0} onClick={()=>setPage(display-1)}>Anterior</button>
     <span>{display+1} de {max+1}</span>
     <button className="btn btn-secondary" disabled={display===max} onClick={()=>setPage(display+1)}>Siguiente</button>
    </div>}
   </Card>
  </>}
 </main>;
}
