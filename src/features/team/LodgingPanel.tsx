import {Card, Heading} from '../../shared/ui';
import {useTeamAccess} from './access';

export default function LodgingPanel() {
  const access = useTeamAccess();
  const allowed = !!(
    access.value?.coordinator ||
    access.value?.commissions.some((commission) => commission.scope === 'lodging')
  );

  if (access.error) {
    return <main className="page"><p role="alert">No se pudo verificar el acceso a Hospedaje.</p></main>;
  }
  if (!access.value) {
    return <main className="page"><p role="status">Verificando acceso del equipo…</p></main>;
  }
  if (!allowed) {
    return <main className="page"><p role="alert">Sin acceso a Hospedaje.</p></main>;
  }

  return (
    <main className="page stack">
      <Heading title="Hospedaje">Alcance acordado: listas de personas y estado ubicada / no ubicada.</Heading>
      <Card>
        <h2>Lista y estado de ubicación pendientes</h2>
        <p>
          El tipo local declara <code>lodging_assignments</code> con participante, recurso de hospedaje y un campo <code>status</code>,
          pero no hay una migración SQL versionada que defina los estados permitidos, unicidad o permisos para que esta comisión lea
          el padrón y persista una marca ubicada / no ubicada. El vínculo también exige un <code>lodging_id</code> concreto.
        </p>
        <p>
          Hasta validar ese contrato y su acceso backend/RLS, este panel no carga datos personales ni permite guardar una ubicación;
          no se inventa un estado ni se reutiliza la cola de Check-in.
        </p>
      </Card>
    </main>
  );
}
