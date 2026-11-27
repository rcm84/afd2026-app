import {useEffect} from 'react';
import {Link,Navigate,Outlet,Route,Routes,useLocation} from 'react-router-dom';
import {PublicLayout,StaffLayout} from './layouts';
import {owner} from '../lib/db/offline';
import {event,sb} from '../lib/supabase/client';
import {staffUser} from '../lib/sync/checkin';
import {useData} from '../lib/supabase/data';
import RegistrationPage from '../features/registration/RegistrationPage';
import PassPage from '../features/registration/PassPage';
import LoginPage from '../features/auth/LoginPage';
import CheckinPage from '../features/checkin/CheckinPage';
import {Home,Offline} from '../features/public/DirectoryPages';
import {Team,SyncStatus} from '../features/commissions/RealTeam';
import {ScheduleEditor,NoticeEditor} from '../features/coordination/RealEditors';
import {OnlineTeam} from '../features/team/access';
import {DirectoryPanel} from '../features/team/Directories';
import {TeamCommissions} from '../features/team/TeamCommissions';
import {TeamParticipants} from '../features/team/TeamParticipants';
import BookSales from '../features/team/BookSales';
import InscriptionPanel from '../features/team/InscriptionPanel';
import FinancePanel from '../features/team/FinancePanel';
function LocalTeam(){return owner()?<Outlet/>:<Navigate to="/equipo/ingresar" replace/>;}
function Coordinator(){const d=useData(owner()?`coordinator:${owner()}`:null,async()=>{const [ev,u]=await Promise.all([event(),staffUser()]);const {data,error}=await sb.from('event_memberships').select('role,active').eq('event_id',ev.id).eq('user_id',u.id).maybeSingle();if(error)throw error;return data?.role==='coordinator'&&data.active;},{cache:false});return d.value===true&&!d.error?<Outlet/>:<main className="page"><p role="status">{d.error||(d.value===false?'Solo coordinación.':'Verificando acceso…')}</p><Link className="btn btn-secondary" to="/equipo">Volver al equipo</Link></main>;}
function RaifdPlaceholder(){return <main className="page page-narrow"><h1>Comisión RAIFD</h1><p>Estructura lista. Aquí cargaremos la validación con los datos que proporciones.</p></main>;}
export default function App(){const loc=useLocation();useEffect(()=>{window.scrollTo(0,0);},[loc.pathname]);return <Routes>
 <Route element={<PublicLayout/>}>
  <Route index element={<Home/>}/><Route path="/inscripcion" element={<RegistrationPage/>}/><Route path="/mi-pase" element={<PassPage/>}/><Route path="/sin-conexion" element={<Offline/>}/><Route path="*" element={<Navigate to="/" replace/>}/>
 </Route>
 <Route element={<StaffLayout/>}><Route path="/equipo/ingresar" element={owner()?<Navigate to="/equipo" replace/>:<LoginPage/>}/></Route>
 <Route element={<LocalTeam/>}>
  <Route path="/equipo/puerta" element={<CheckinPage/>}/>
  <Route element={<StaffLayout/>}>
   <Route path="/equipo" element={<Team/>}/><Route path="/equipo/sincronizacion" element={<SyncStatus/>}/>
   <Route element={<OnlineTeam/>}>
    <Route path="/equipo/hospedaje" element={<DirectoryPanel key="lodging" kind="lodging"/>}/>
    <Route path="/equipo/venta-libros" element={<BookSales/>}/>
    <Route path="/equipo/inscripcion-comision" element={<InscriptionPanel/>}/>
    <Route path="/equipo/finanzas" element={<FinancePanel/>}/>
    <Route path="/equipo/raifd" element={<RaifdPlaceholder/>}/>
    <Route path="/equipo/directorio-comisiones" element={<TeamCommissions/>}/>
    <Route path="/equipo/participantes" element={<TeamParticipants/>}/>
    <Route element={<Coordinator/>}>
     <Route path="/coordinacion" element={<Team coord/>}/><Route path="/coordinacion/participantes" element={<TeamParticipants/>}/><Route path="/coordinacion/agenda" element={<ScheduleEditor/>}/><Route path="/coordinacion/avisos" element={<NoticeEditor/>}/><Route path="/coordinacion/comisiones" element={<TeamCommissions/>}/>
    </Route>
   </Route>
  </Route>
 </Route>
 </Routes>;}
