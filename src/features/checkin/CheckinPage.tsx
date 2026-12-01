import {useEffect,useMemo,useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import {useLiveQuery} from 'dexie-react-hooks';
import {Html5Qrcode,Html5QrcodeSupportedFormats} from 'html5-qrcode';
import {db,owner,scopeKey,type Op,type Scope} from '../../lib/db/offline';
import {deferPendingForClosedDevice,devices,download,qrToken,record,reopenReview,sync,type LocalResult} from '../../lib/sync/checkin';
import {canManageCheckinDoor,ensureCheckinDevice,setCheckinDeviceOpen} from '../../lib/sync/checkinDevice';
import {useTeamAccess} from '../team/access';
import {BrandActivity} from '../../shared/ui';
import {msg} from '../../lib/supabase/client';

const labels={pending:'Pendiente de sincronizar',accepted:'Entrada correcta',duplicate:'Entrada duplicada',unknown:'Código desconocido',cancelled:'Pase cancelado',review:'Revisión requerida'};
const norm=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();

export default function CheckinPage(){
 const [key,setKey]=useState(scopeKey);
 const [choices,setChoices]=useState<{id:string;label:string;door_open:boolean}[]>([]);
 const [device,setDevice]=useState('');
 const [busy,setBusy]=useState(false);
 const [busyLabel,setBusyLabel]=useState('');
 const [syncing,setSyncing]=useState(false);
 const syncCount=useRef(0);
 const [err,setErr]=useState('');
 const [doorNotice,setDoorNotice]=useState('');
 const [query,setQuery]=useState('');
 const [camera,setCamera]=useState(false);
 const [result,setResult]=useState<LocalResult>();
 const [online,setOnline]=useState(navigator.onLine);
 const [opsOpen,setOpsOpen]=useState(false);
 const opsPanel=useRef<HTMLDivElement>(null);
 const access=useTeamAccess();
 const canUseCheckin=!!(access.value?.inscriptionAdmin||access.value?.inscriptionOps);
 const [coordinatorDoorPermission,setCoordinatorDoorPermission]=useState(false);
 const canManageDoor=canUseCheckin||(access.value?.coordinator===true&&coordinatorDoorPermission);
 const manifest=useLiveQuery(()=>key?db.manifests.get(key):undefined,[key]);
 const scope=canUseCheckin&&manifest?.owner===owner()?manifest:undefined;
 useEffect(()=>setOpsOpen(false),[scope?.key]);
 useEffect(()=>{if(opsPanel.current)opsPanel.current.inert=!opsOpen;},[opsOpen]);
 const ops=useLiveQuery(()=>scope?db.ops.where('scope').equals(scope.key).toArray():[],[scope?.key],[]);
 const activeOwner=owner();
 const deviceOps=useLiveQuery<Op[],Op[]>(()=>device&&activeOwner?db.ops.filter(o=>o.owner===activeOwner&&o.device===device).toArray():Promise.resolve([] as Op[]),[device,activeOwner],[] as Op[]);
 const selectedDevice=choices.find(x=>x.id===device);
 const scopeDevice=choices.find(x=>x.id===scope?.device);
 const checkinLocked=canUseCheckin&&online&&(!selectedDevice||!scope||scope.device!==device||scopeDevice?.door_open!==true);
 const closedPending=(deviceOps??[]).filter(o=>o.state==='pending'&&o.error?.startsWith('Puerta cerrada.')).length;
 const hits=useMemo(()=>{const q=norm(query);return q&&scope?scope.participants.filter(p=>String(p.registration_number)===q||(!/^\d+$/.test(q)&&norm(p.name).includes(q))).slice(0,20):[];},[query,scope]);
 const lock=useRef(false);
 const cameraSerial=useRef<Promise<void>>(Promise.resolve());

 useEffect(()=>{
  let active=true;
  const coordinator=access.value?.coordinator===true;
  if(!coordinator||!access.value?.userId){setCoordinatorDoorPermission(false);return()=>{active=false;};}
  setCoordinatorDoorPermission(false);
  void canManageCheckinDoor().then(allowed=>{if(active)setCoordinatorDoorPermission(allowed);}).catch(e=>{if(active){setCoordinatorDoorPermission(false);setErr(msg(e));}});
  return()=>{active=false;};
 },[access.value?.coordinator,access.value?.userId]);

 async function syncTracked(sc:Scope,force=false){
  const queued=await db.ops.where('[scope+state]').equals([sc.key,'pending']).count();
  if(!queued)return sync(sc,force);
  syncCount.current+=1;
  setSyncing(true);
  try{await sync(sc,force);}finally{syncCount.current=Math.max(0,syncCount.current-1);setSyncing(syncCount.current>0);}
 }

 async function handle(token:string|null,sc:Scope){
  if(canUseCheckin&&online&&(!selectedDevice||sc.device!==device||scopeDevice?.door_open!==true)){
   setDoorNotice('Esta puerta está cerrada o no es el dispositivo del padrón. Ábrela y descarga el padrón correcto antes de registrar entradas.');
   return;
  }
  if(lock.current)return;
  lock.current=true;
  setCamera(false);
  setErr('');
  try{const r=await record(sc,token);setResult(r);if(r.state==='pending')void syncTracked(sc).catch(e=>setErr(msg(e)));}
  catch(e){setErr(msg(e));}
  finally{lock.current=false;}
 }

 useEffect(()=>{
  const status=()=>setOnline(navigator.onLine);
  window.addEventListener('online',status);
  window.addEventListener('offline',status);
  return()=>{window.removeEventListener('online',status);window.removeEventListener('offline',status);};
 },[]);

 useEffect(()=>{
  if(!scope||!online)return;
  const pump=()=>{if(document.visibilityState==='visible')void syncTracked(scope).catch(e=>setErr(msg(e)));};
  pump();
  const timer=window.setInterval(pump,5000);
  window.addEventListener('focus',pump);
  document.addEventListener('visibilitychange',pump);
  return()=>{clearInterval(timer);window.removeEventListener('focus',pump);document.removeEventListener('visibilitychange',pump);};
 },[scope?.key,online]);

 useEffect(()=>{
  if(!scope||!camera)return;
  let done=false,read=false;
  let scanner:Html5Qrcode|undefined;
  const task=cameraSerial.current.then(async()=>{
   if(done)return;
   scanner=new Html5Qrcode('afd-reader',{formatsToSupport:[Html5QrcodeSupportedFormats.QR_CODE],verbose:false});
   await scanner.start({facingMode:{ideal:'environment'}},{fps:8,qrbox:(w,h)=>{const n=Math.floor(Math.min(w,h)*0.72);return {width:n,height:n};}},text=>{
    if(done||read)return;
    read=true;
    void handle(qrToken(text,scope.event),scope);
   },()=>{});
  }).catch(e=>{if(!done){setErr(msg(e));setCamera(false);}});
  return()=>{
   done=true;
   cameraSerial.current=task.then(async()=>{if(scanner?.isScanning)await scanner.stop();scanner?.clear();}).catch(()=>{});
  };
 },[camera,scope?.key]);

 const pending=ops.filter(o=>o.state==='pending');
 const review=ops.filter(o=>o.state==='review');
 const ack=result?.op?ops.find(o=>o.id===result.op):undefined;
 const state=result?.state==='pending'?(ack?.state==='review'?'review':ack?.outcome??'pending'):result?.state;
 const tone=state==='accepted'?'success':state==='duplicate'||state==='pending'||state==='review'?'duplicate':'danger';

 async function action(label:string,f:()=>Promise<unknown>){
  setBusy(true);setBusyLabel(label);setErr('');
  try{await f();}catch(e){setErr(msg(e));}
  finally{setBusy(false);setBusyLabel('');}
 }

 async function changeDoor(open:boolean){
  if(!selectedDevice||!canManageDoor)return;
  await action(open?'Abriendo tu puerta…':'Cerrando tu puerta…',async()=>{
   const currentOwner=owner();
   const pendingCount=canUseCheckin&&currentOwner?await db.ops.filter(o=>o.owner===currentOwner&&o.device===device&&o.state==='pending').count():0;
   const updated=await setCheckinDeviceOpen(device,open);
   setChoices(current=>current.map(x=>x.id===device?{...x,door_open:updated.open}:x));
   setCamera(false);
   if(!canUseCheckin){setDoorNotice(open?'Puerta abierta para este dispositivo.':'Puerta cerrada para este dispositivo.');return;}
   if(!open){
    setDoorNotice(pendingCount?`Puerta cerrada. ${pendingCount} operación(es) pendiente(s) se conservan en este teléfono. Reabre este dispositivo y pulsa Sincronizar para enviarlas.`:'Puerta cerrada para este dispositivo.');
    const preserved=await deferPendingForClosedDevice(device);
    if(preserved&&preserved!==pendingCount)setDoorNotice(`Puerta cerrada. ${preserved} operación(es) pendiente(s) se conservan en este teléfono. Reabre este dispositivo y pulsa Sincronizar para enviarlas.`);
    return;
   }
   if(scope?.device===device&&pendingCount>0){
    setDoorNotice(`Puerta abierta. Reintentando sincronizar ${pendingCount} operación(es) pendiente(s) con sus mismos identificadores.`);
    await syncTracked(scope,true);
    setDoorNotice(`Puerta abierta. Se reintentó la sincronización de ${pendingCount} pendiente(s); si aún aparecen, pulsa Sincronizar.`);
   }else setDoorNotice('Puerta abierta para este dispositivo.');
  });
 }

 return <div className="door">
  <header className="staff-header"><div className="header-inner"><Link className="btn btn-gold" to="/equipo">Equipo</Link><span>{online?'Red disponible (sin verificar)':'Sin conexión'}</span></div></header>
  <main className="page stack">
   <h1 className="door-heading">Control de entrada</h1>
   <p className="door-meta">{scope?`Padrón: ${scope.participants.length} · Descargar de nuevo si hubo cambios · ${new Date(scope.snapshot_at).toLocaleString('es',{timeZone:'America/Havana'})}`:'Sin manifiesto en este dispositivo.'} · {pending.length} pendientes · {review.length} en revisión</p>
   <div className="row">
    {canManageDoor&&<button className="btn btn-secondary" disabled={!online||busy} onClick={()=>void action('Preparando dispositivo…',async()=>{
     setDoorNotice('');
     const d=await devices();
     let available=d.devices;
     if(!available.length){
      const ownDevice=await ensureCheckinDevice();
      const refreshed=await devices();
      available=refreshed.devices;
      if(!available.some(x=>x.id===ownDevice))throw Error('No se pudo confirmar el dispositivo asignado.');
     }
     setChoices(available);
     setDevice(scope?.device&&available.some(x=>x.id===scope.device)?scope.device:available[0]?.id??'');
    })}>Buscar o preparar mi dispositivo</button>}
    {choices.length>0&&<label>Dispositivo<select value={device} onChange={e=>setDevice(e.target.value)}>{choices.map(x=><option key={x.id} value={x.id}>{x.label} · {x.door_open?'abierta':'cerrada'}</option>)}</select></label>}
    {canManageDoor&&selectedDevice&&<button className="btn btn-gold" disabled={!online||busy||syncing} onClick={()=>void changeDoor(!selectedDevice.door_open)}>{selectedDevice.door_open?'Cerrar mi puerta':'Abrir mi puerta'}</button>}
    {canUseCheckin&&<button className="btn btn-secondary" disabled={!device||!online||busy} onClick={()=>void action('Descargando padrón…',async()=>{const s=await download(device);setKey(s.key);setResult(undefined);void navigator.storage?.persist?.().catch(()=>false);})}>Descargar padrón</button>}
    {canUseCheckin&&<button className="btn btn-gold" disabled={!scope||!online||busy||checkinLocked} onClick={()=>scope&&void action('Sincronizando entradas…',()=>syncTracked(scope,true))}>Sincronizar</button>}
    {canUseCheckin&&scope&&review.length>0&&<button className="btn btn-gold" disabled={!online||busy||checkinLocked} onClick={()=>void action('Reintentando operaciones…',()=>reopenReview(scope))}>Reintentar en revisión</button>}
   </div>
   <BrandActivity active={busy||syncing} label={busy?busyLabel:'Sincronizando entradas…'}/>
   {canManageDoor&&selectedDevice&&<p role="status">Tu dispositivo está {selectedDevice.door_open?'abierto':'cerrado'}.</p>}
   {canUseCheckin&&closedPending>0&&<p role="status">{closedPending} operación(es) siguen pendientes y guardadas en este teléfono. Abre tu dispositivo y pulsa Sincronizar para enviarlas.</p>}
   {doorNotice&&<p role="status">{doorNotice}</p>}
   {canManageDoor&&!canUseCheckin&&<p role="status">Puedes abrir o cerrar tu dispositivo personal; los datos de participantes y el registro de entradas están reservados a Inscripción.</p>}
   {canManageDoor&&!online&&<p role="status">Sin conexión: no se puede cambiar ni verificar el estado remoto.</p>}
   {canUseCheckin&&!online&&<p role="status">Puedes seguir trabajando sin conexión; las entradas quedarán pendientes y el servidor las sincronizará cuando el dispositivo esté abierto.</p>}
   {canManageDoor&&checkinLocked&&scope&&<p role="status">{device&&scope.device!==device?'Selecciona el dispositivo del padrón y descárgalo para operar con esa puerta.':'La puerta está cerrada o falta actualizar su estado. Ábrela desde este teléfono para registrar o sincronizar.'}</p>}
   {err&&<p role="alert">{err}</p>}
   {scope&&<>
    <div className="row"><button className="btn btn-gold" disabled={camera||checkinLocked} onClick={()=>{setResult(undefined);setCamera(true);}}>Abrir cámara</button>{camera&&<button className="btn btn-secondary" onClick={()=>setCamera(false)}>Detener cámara</button>}</div>
    <div id="afd-reader" hidden={!camera}/>
    <div aria-live="polite" aria-atomic="true">{state?<section className={`scan-result ${tone}`}><h2 className="result-title">{labels[state]}</h2>{result?.person&&<><p className="attendee-name">{result.person.name}</p><p>Folio {result.person.registration_number}</p><p className="wristband">{result.person.wristband_label}</p></>}{state==='pending'&&<p>Guardada en este teléfono. Todavía no está confirmada por el servidor.</p>}{state==='duplicate'&&<p>No entregar otra manilla sin revisar.</p>}{(state==='unknown'||state==='cancelled'||state==='review')&&<p>No autorizar entrada automáticamente. Enviar a incidencias.</p>}</section>:<p>Esperando QR o búsqueda manual.</p>}</div>
    <label>Buscar por folio o nombre<input value={query} onChange={e=>setQuery(e.target.value)}/></label>
    {hits.map(p=><div key={p.id} className="row"><span>{p.name} · folio {p.registration_number}</span><button className="btn btn-secondary" disabled={checkinLocked} onClick={()=>void handle(p.token,scope)}>Registrar llegada</button></div>)}
    {query.trim()&&!hits.length&&<p>No hay coincidencias en el padrón descargado.</p>}
    <section className="checkin-disclosure">
     <button type="button" className="checkin-disclosure-trigger" aria-expanded={opsOpen} aria-controls="checkin-ops-panel" onClick={()=>setOpsOpen(open=>!open)}>Pendientes, confirmaciones e incidencias de este teléfono<span className="checkin-disclosure-chevron" aria-hidden="true"/></button>
     <div id="checkin-ops-panel" className={`checkin-disclosure-panel${opsOpen?' is-open':''}`} aria-hidden={!opsOpen} ref={opsPanel}>
      <div className="checkin-disclosure-content"><ul>{ops.map(o=><li key={o.id}>{scope.participants.find(p=>p.id===o.person)?.registration_number??o.person} · {labels[o.state==='review'?'review':o.outcome??'pending']}{o.error?` · ${o.error}`:''}</li>)}</ul></div>
     </div>
    </section>
   </>}
  </main>
 </div>;
}
