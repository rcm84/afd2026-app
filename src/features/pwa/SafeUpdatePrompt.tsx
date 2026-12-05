import {useEffect,useState} from 'react';
import {registerSW} from 'virtual:pwa-register';
import {db} from '../../lib/db/offline';
import {checkinOperationActive,subscribeCheckinActivity,withExclusiveCheckinUpdate} from '../../lib/sync/checkin';

type UpdateServiceWorker=(reloadPage?:boolean)=>Promise<void>;
type GateState='checking'|'ready'|'active'|'pending'|'unsupported'|'error'|'applying';

let registrationStarted=false;
let waitingForUpdate=false;
let updateServiceWorker:UpdateServiceWorker|undefined;
const updateListeners=new Set<()=>void>();

function notifyUpdateListeners(){for(const listener of updateListeners)listener();}
function ensureServiceWorkerRegistration(){
 if(registrationStarted||typeof window==='undefined')return;
 registrationStarted=true;
 updateServiceWorker=registerSW({
  immediate:true,
  onNeedRefresh(){waitingForUpdate=true;notifyUpdateListeners();},
  onRegisteredSW(_swUrl,registration){
   if(!registration)return;
   const checkForUpdate=()=>{if(document.visibilityState==='visible'&&navigator.onLine)void registration.update().catch(error=>console.error('No se pudo comprobar una actualización del service worker.',error));};
   window.addEventListener('focus',checkForUpdate);
   window.addEventListener('online',checkForUpdate);
   checkForUpdate();
  },
  onRegisterError(error){console.error('No se pudo registrar el service worker de AFD2026.',error);}
 });
}

export default function SafeUpdatePrompt(){
 const [available,setAvailable]=useState(waitingForUpdate);
 const [gate,setGate]=useState<GateState>('checking');
 const [pendingCount,setPendingCount]=useState(0);
 const [applying,setApplying]=useState(false);

 useEffect(()=>{
  ensureServiceWorkerRegistration();
  const listener=()=>setAvailable(waitingForUpdate);
  updateListeners.add(listener);
  setAvailable(waitingForUpdate);
  return()=>{updateListeners.delete(listener);};
 },[]);

 useEffect(()=>{
  if(!available)return;
  let disposed=false;
  let checking=false;
  const check=async()=>{
   if(checking)return;
   checking=true;
   setGate('checking');
   try{
    const result=await withExclusiveCheckinUpdate(async()=>({
     pending:await db.ops.filter(op=>op.state==='pending').count(),
     active:checkinOperationActive()
    }));
    if(disposed)return;
    if(result.state==='unsupported'){setGate('unsupported');return;}
    if(result.state==='busy'||result.value.active){setGate('active');return;}
    setPendingCount(result.value.pending);
    setGate(result.value.pending?'pending':'ready');
   }catch{
    if(!disposed)setGate('error');
   }finally{checking=false;}
  };
  const unsubscribe=subscribeCheckinActivity(()=>void check());
  const interval=window.setInterval(()=>void check(),2000);
  window.addEventListener('focus',check);
  document.addEventListener('visibilitychange',check);
  void check();
  return()=>{
   disposed=true;
   unsubscribe();
   window.clearInterval(interval);
   window.removeEventListener('focus',check);
   document.removeEventListener('visibilitychange',check);
  };
 },[available]);

 async function applyUpdate(){
  if(applying||!updateServiceWorker)return;
  setApplying(true);
  setGate('checking');
  try{
   const apply=updateServiceWorker;
   const result=await withExclusiveCheckinUpdate(async()=>{
    const pending=await db.ops.filter(op=>op.state==='pending').count();
    if(checkinOperationActive())return {state:'active' as const};
    if(pending)return {state:'pending' as const,count:pending};
    await apply(true);
    return {state:'applying' as const};
   });
   if(result.state==='unsupported'){setGate('unsupported');setApplying(false);return;}
   if(result.state==='busy'){setGate('active');setApplying(false);return;}
   if(result.value.state==='active'){setGate('active');setApplying(false);return;}
   if(result.value.state==='pending'){setPendingCount(result.value.count);setGate('pending');setApplying(false);return;}
   setGate('applying');
  }catch{
   setGate('error');
   setApplying(false);
  }
 }

 if(!available)return null;
 const message={
  checking:'Comprobando la cola local y que no haya trabajo de check-in en curso…',
  ready:'La cola está vacía y no hay operaciones activas. Puedes actualizar cuando te convenga.',
  active:'Hay una operación de check-in activa. La actualización se ofrecerá cuando termine.',
  pending:`Hay ${pendingCount} operación(es) pendiente(s). Sincronízalas antes de actualizar; se conservan en este dispositivo.`,
  unsupported:'Este navegador no permite verificar de forma segura otras pestañas. No se ofrecerá la recarga.',
  error:'No se pudo verificar la cola offline. Por seguridad, no se ofrecerá la recarga.',
  applying:'Aplicando la actualización…'
 }[gate];

 return <aside className="safe-update-banner notice" role="status" aria-live="polite" aria-atomic="true">
  <div><strong>Actualización disponible</strong><p>{message}</p></div>
  {gate==='ready'&&!applying&&<button className="btn btn-gold" type="button" onClick={()=>void applyUpdate()}>Actualizar ahora</button>}
 </aside>;
}
