import {Link,Outlet,useLocation} from 'react-router-dom';
import {staffUser} from '../../lib/sync/checkin';
import {event,sb} from '../../lib/supabase/client';
import {useAuthId,useData} from '../../lib/supabase/data';
export type Scope='lodging'|'registration'|'books'|'books_admin'|'books_sell';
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
 const booksAdmin=coordinator||scopes.has('books_admin');
 const booksSell=coordinator||scopes.has('books_sell')||scopes.has('books_admin');
 const booksOnly=!coordinator&&(scopes.has('books_admin')||scopes.has('books_sell'))&&![...scopes].some(s=>!String(s).startsWith('books'));
 return {eventId:ev.id,userId:u.id,coordinator,role:m.role,commissions,booksAdmin,booksSell,booksOnly};
}
export function useTeamAccess(){const id=useAuthId();return useData(id?`team-panels:${id}`:null,teamAccess,{cache:false});}
export function OnlineTeam(){const id=useAuthId();const {value,error}=useTeamAccess();const path=useLocation().pathname;return id&&value?.userId===id&&!error?<Outlet/>:<main className="page"><p role="status">{error||(!id?'Inicia sesión con tu cuenta de equipo.':'Verificando acceso del equipo…')}</p><Link className="btn btn-secondary" to="/equipo/ingresar" state={{from:path}}>Acceso de equipo</Link></main>;}
export function PanelLinks(){
 const {value:a,error}=useTeamAccess();
 if(!a||error)return null;
 if(a.booksOnly){
  return <nav className="nav" aria-label="Paneles operativos"><Link to="/equipo/venta-libros">Venta de libros</Link></nav>;
 }
 const links=[['lodging','/equipo/hospedaje','Hospedaje'],['registration','/equipo/participantes','Participantes']];
 return <nav className="nav" aria-label="Paneles operativos">{links.filter(([scope])=>a.coordinator||a.commissions.some(c=>c.scope===scope)).map(([,p,label])=><Link key={p} to={p}>{label}</Link>)}{(a.booksAdmin||a.booksSell)&&<Link to="/equipo/venta-libros">Venta de libros</Link>}<Link to="/equipo/directorio-comisiones">Directorio de comisiones</Link></nav>;
}
