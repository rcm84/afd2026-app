import Dexie,{type Table} from 'dexie';
export type Person={id:string;name:string;registration_number:number;token:string;type:string;status:'active'|'cancelled';wristband_label:string;wristband_color:string;checked_in_at:string|null};
export type Outcome='accepted'|'duplicate'|'unknown'|'cancelled';
export type Scope={key:string;event:string;owner:string;device:string};
export type Manifest=Scope & {snapshot_at:string;participants:Person[]};
export type Op={id:string;scope:string;event:string;owner:string;device:string;token:string;person:string;scanned:string;state:'pending'|'ack'|'review';outcome?:Outcome;attempts:number;next:number;error?:string};
export type Cache={key:string;value:unknown;at:string};
class AfdDB extends Dexie{
 manifests!:Table<Manifest,string>; ops!:Table<Op,string>; cache!:Table<Cache,string>; scopes!:Table<Scope,string>;
 constructor(){super('afd-real-v1');this.version(1).stores({manifests:'key,owner',ops:'id,scope,&[scope+token],[scope+state]',cache:'key',scopes:'key,owner'});}
}
export const db=new AfdDB();
const OWNER='afd-local-owner-v1';
const LEGACY_SCOPE='afd-selected-scope-v1';
const scopeStorageKey=(id:string)=>`${LEGACY_SCOPE}:${id}`;
export const owner=()=>localStorage.getItem(OWNER);
export const scopeKey=()=>{const id=owner();return id?localStorage.getItem(scopeStorageKey(id))??localStorage.getItem(LEGACY_SCOPE):null;};
function migrateLegacyScope(id:string){
 const legacy=localStorage.getItem(LEGACY_SCOPE);
 if(legacy&&!localStorage.getItem(scopeStorageKey(id)))localStorage.setItem(scopeStorageKey(id),legacy);
 if(legacy)localStorage.removeItem(LEGACY_SCOPE);
}
export function rememberOwner(id:string){
 const previous=owner();
 if(previous)migrateLegacyScope(previous);
 else migrateLegacyScope(id);
 localStorage.setItem(OWNER,id);
}
export function selectScope(id:string){
 const activeOwner=owner();
 if(!activeOwner)throw Error('Inicia sesión antes de seleccionar un dispositivo.');
 localStorage.setItem(scopeStorageKey(activeOwner),id);
}
export async function accountQueueSummary(id:string){
 const scopes=await db.scopes.where('owner').equals(id).primaryKeys();
 const operations=scopes.length?await db.ops.where('scope').anyOf(scopes).toArray():[];
 return operations.reduce((summary,operation)=>{
  if(operation.owner===id&&operation.state==='pending')summary.pending++;
  if(operation.owner===id&&operation.state==='review')summary.review++;
  return summary;
 },{pending:0,review:0});
}
export function releaseOwnerForAccountSwitch(id:string){
 if(owner()!==id)throw Error('La cuenta activa cambió; vuelve a cargar la página.');
 migrateLegacyScope(id);
 localStorage.removeItem(OWNER);
}
export async function clearPrivate(id:string){
 await db.transaction('rw',db.manifests,db.ops,db.scopes,db.cache,async()=>{
  const scopes=await db.scopes.where('owner').equals(id).primaryKeys();
  for(const key of scopes){if(await db.ops.where('[scope+state]').anyOf([[key,'pending'],[key,'review']]).count())throw Error('Hay entradas pendientes o en revisión. Resuélvelas antes de cerrar sesión.');await db.ops.where('scope').equals(key).delete();}
  await db.manifests.where('owner').equals(id).delete();await db.scopes.where('owner').equals(id).delete();
  await db.cache.filter(x=>x.key.startsWith(`private:${id}:`)).delete();
 });
 localStorage.removeItem(scopeStorageKey(id));
 if(owner()===id)localStorage.removeItem(LEGACY_SCOPE);
 localStorage.removeItem(OWNER);
}
export async function store(key:string,value:unknown){await db.cache.put({key,value,at:new Date().toISOString()});}
