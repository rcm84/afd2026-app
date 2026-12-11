import {useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {BrandActivity,Card,Heading} from '../../shared/ui';
import {event,msg,sb} from '../../lib/supabase/client';
import {accountQueueSummary,owner,rememberOwner,releaseOwnerForAccountSwitch} from '../../lib/db/offline';
import {teamAccess,useTeamAccess} from '../team/access';

export default function LoginPage(){
 const [error,setError]=useState('');
 const [busy,setBusy]=useState(false);
 const go=useNavigate();
 return <main className="page page-narrow"><Heading title="Acceso del equipo"/><Card><form className="stack" onSubmit={async e=>{
  e.preventDefault();
  const f=new FormData(e.currentTarget);
  setBusy(true);setError('');
  try{
   if(owner())throw Error('Cierra primero la sesión de equipo para cambiar de cuenta.');
   const {data,error}=await sb.auth.signInWithPassword({email:String(f.get('email')).trim(),password:String(f.get('password'))});
   if(error)throw error;
   try{
    const ev=await event();
    const {data:m,error:me}=await sb.from('event_memberships').select('role,active').eq('event_id',ev.id).eq('user_id',data.user.id).maybeSingle();
    if(me)throw me;
    if(!m?.active||!['staff','coordinator'].includes(m.role))throw Error('No tienes una membresía activa de equipo.');
   }catch(e){await sb.auth.signOut({scope:'local'});throw e;}
   rememberOwner(data.user.id);
   go('/equipo');
  }catch(e){setError(msg(e));}
  finally{setBusy(false);}
 }}><label>Correo<input name="email" type="email" autoComplete="username" required/></label><label>Contraseña<input name="password" type="password" autoComplete="current-password" required/></label><button className="btn btn-staff" disabled={busy}>Ingresar</button><BrandActivity active={busy} label="Verificando acceso…"/>{error&&<p role="alert">{error}</p>}</form></Card></main>;
}

export function SessionControls(){
 const [status,setStatus]=useState('');
 const [busy,setBusy]=useState(false);
 const access=useTeamAccess();
 const isInscription=!!(access.value?.inscriptionAdmin||access.value?.inscriptionOps);
 const go=useNavigate();
 return <Card><h2>Sesión de equipo</h2><form className="stack" onSubmit={async e=>{
  e.preventDefault();
  const f=new FormData(e.currentTarget);
  setBusy(true);setStatus('');
  try{
   const id=owner();
   if(!id)throw Error('Ingresa primero desde Acceso del equipo.');
   const email=String(f.get('email')).trim();
   const {data:cached}=await sb.auth.getSession();
   if(cached.session?.user.id===id&&cached.session.user.email?.toLowerCase()!==email.toLowerCase())throw Error('Usa el correo de la cuenta que está abierta en este dispositivo.');
   const {data,error}=await sb.auth.signInWithPassword({email,password:String(f.get('password'))});
   if(error)throw error;
   if(data.user.id!==id){await sb.auth.signOut({scope:'local'});throw Error('Cuenta distinta. Para cambiarla, usa «Cerrar sesión y cambiar de cuenta»; tus pendientes permanecerán con la cuenta original.');}
   setStatus('Sesión renovada. Vuelve a Puerta y pulsa Sincronizar.');
  }catch(e){setStatus(msg(e));}
  finally{setBusy(false);}
 }}><label>Correo de la cuenta activa<input type="email" name="email" autoComplete="username" required/></label><label>Contraseña<input type="password" name="password" autoComplete="current-password" required/></label><button className="btn btn-staff" disabled={busy}>Renovar sesión para sincronizar</button></form><button className="btn btn-secondary mt-4" onClick={async()=>{
  const id=owner();
  if(!id){setStatus('No hay una cuenta de equipo activa en este dispositivo.');return;}
  setBusy(true);setStatus('');
  try{
   const current=await teamAccess();
   if(current.userId!==id)throw Error('La sesión no coincide con la cuenta local. Recarga y vuelve a entrar.');
   const queued=await accountQueueSummary(id);
   const total=queued.pending+queued.review;
   const warning=total
    ? `Hay ${queued.pending} check-in(s) pendiente(s) y ${queued.review} en revisión. No se borrarán: seguirán guardados con su cuenta original. ¿Cerrar sesión para cambiar de cuenta?`
    : 'Se cerrará esta sesión local. No se borrarán los datos de esta cuenta. ¿Continuar?';
   if(!window.confirm(warning))return;
   const {error}=await sb.auth.signOut({scope:'local'});
   if(error)throw error;
   releaseOwnerForAccountSwitch(id);
   go('/equipo/ingresar',{replace:true});
  }catch(e){setStatus(msg(e));}
  finally{setBusy(false);}
 }} disabled={busy||!access.value||isInscription}>{isInscription?'Cuenta de Inscripción fijada a este dispositivo':'Cerrar sesión y cambiar de cuenta'}</button>{isInscription&&<p role="status">Renueva arriba con la misma cuenta de Inscripción. Los check-ins pendientes permanecen guardados y ligados a esa cuenta.</p>}{access.error&&<p role="alert">No se pudo verificar el tipo de cuenta: {access.error}</p>}{status&&<p role="status">{status}</p>}</Card>;
}
