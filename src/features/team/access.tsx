import {Link,Outlet,useLocation} from 'react-router-dom';
import {BrandActivity} from '../../shared/ui';
import {staffUser} from '../../lib/sync/checkin';
import {event,sb} from '../../lib/supabase/client';
import {useAuthId,useData} from '../../lib/supabase/data';
export type Scope='lodging'|'registration'|'books'|'books_admin'|'books_sell'|'inscription_admin'|'inscription_ops'|'finance_admin'|'finance_ops'|'raifd';
export async function teamAccess(){
 const [ev,u]=await Promise.all([event(),staffUser()]);
 const {data:m,error}=await sb.from('event_memberships').select('role,active').eq('event_id',ev.id).eq('user_id',u.id).maybeSingle();
 if(error)throw error;
 if(!m?.active||!['staff','coordinator'].includes(m.role))throw Error('No tienes una membresía de equipo activa.');
 const coordinator=m.role==='coordinator';
 let commissions:{id:string;name:string;scope:string}[]=[];
 if(coordinator){
  const {data,error:ce}=await sb.from('commissions').select('id,name,scope').eq('event_id',ev.id).order('name');
  if(ce)throw ce;
  commissions=data??[];
 } else {
  const {data:mem,error:me}=await sb.from('commission_members').select('commission_id').eq('event_id',ev.id).eq('user_id',u.id);
  if(me)throw me;
  const ids=(mem??[]).map(x=>x.commission_id);
  if(ids.length){
   const {data,error:ce}=await sb.from('commissions').select('id,name,scope').eq('event_id',ev.id).in('id',ids).order('name');
   if(ce)throw ce;
   commissions=data??[];
  }
 }
 const scopes=new Set(commissions.map(c=>c.scope));
 const booksAdmin=!coordinator&&scopes.has('books_admin');
 const booksSell=!coordinator&&scopes.has('books_sell');
 const inscriptionAdmin=!coordinator&&scopes.has('inscription_admin');
 const inscriptionOps=!coordinator&&scopes.has('inscription_ops');
 const financeAdmin=!coordinator&&scopes.has('finance_admin');
 const financeOps=!coordinator&&scopes.has('finance_ops');
 const specialized=new Set(['books_admin','books_sell','inscription_admin','inscription_ops','finance_admin','finance_ops','raifd']);
 const onlySpecialized=!coordinator&&[...scopes].every(s=>specialized.has(s));
 return {
  eventId:ev.id,userId:u.id,coordinator,role:m.role,commissions,
  booksAdmin,booksSell,inscriptionAdmin,inscriptionOps,financeAdmin,financeOps,
  booksOnly:!coordinator&&(booksAdmin||booksSell)&&![...scopes].some(s=>!String(s).startsWith('books')),
  onlySpecialized,
 };
}
export function useTeamAccess(){const id=useAuthId();return useData(id?`team-panels:${id}`:null,teamAccess,{cache:false});}
export function OnlineTeam(){const id=useAuthId();const {value,error,loading}=useTeamAccess();const path=useLocation().pathname;return id&&value?.userId===id&&!error?<Outlet/>:<main className="page"><p role="status">{error||(!id?'Inicia sesión con tu cuenta de equipo.':'Verificando acceso del equipo…')}</p><BrandActivity active={loading} label="Verificando permisos del equipo…"/><Link className="btn btn-secondary" to="/equipo/ingresar" state={{from:path}}>Acceso de equipo</Link></main>;}
export function PanelLinks(){
 const {value:a,error}=useTeamAccess();
 if(!a||error)return null;
 const links=[];
 if(a.coordinator||a.financeAdmin||a.commissions.some(c=>c.scope==='lodging')) links.push(['/equipo/hospedaje','Hospedaje']);
 if(a.coordinator||a.inscriptionAdmin||a.inscriptionOps) links.push(['/equipo/participantes','Participantes']);
 if(a.coordinator||a.inscriptionAdmin||a.inscriptionOps) links.push(['/equipo/inscripcion-comision','Inscripción']);
 if(a.coordinator||a.booksAdmin||a.booksSell) links.push(['/equipo/venta-libros','Venta de libros']);
 if(a.coordinator||a.financeAdmin||a.financeOps) links.push(['/equipo/finanzas','Finanzas']);
 if(a.coordinator||a.commissions.some(c=>c.scope==='raifd')) links.push(['/equipo/raifd','RAIFD']);
 return <nav className="nav" aria-label="Paneles operativos">{links.map(([p,label])=><Link key={p} to={p}>{label}</Link>)}</nav>;
}
