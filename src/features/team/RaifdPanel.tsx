// @ts-nocheck
import {BrandActivity, Card, Heading} from '../../shared/ui';
import {msg, sb} from '../../lib/supabase/client';
import {useData} from '../../lib/supabase/data';
import {useTeamAccess} from './access';
import {raifdReportToCsv} from './raifdReportCsv.js';

const PAGE_SIZE = 100;
const statusLabel = {registered: 'Inscrito', missing: 'Falta', review: 'Revisión manual'};
const reviewLabel = {
  directory_source_needs_manual_review: 'Lectura del directorio pendiente de cotejo con la fuente original.',
  ambiguous_directory_alias: 'El nombre coincide con más de una persona del directorio.',
  multiple_active_raifd_participants: 'Hay más de una inscripción activa para esta persona.',
  empty_participant_name: 'La inscripción no tiene nombre cotejable.',
  no_exact_directory_match: 'No hay coincidencia exacta; revisar manualmente antes de concluir que falta.',
  duplicate_or_unreviewed_match: 'La coincidencia es duplicada o la entrada requiere revisión manual.',
};

function downloadReport(report) {
  const generatedAt = report.generated_at || new Date().toISOString();
  const blob = new Blob([`\uFEFF${raifdReportToCsv(report)}`], {type: 'text/csv;charset=utf-8'});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `reporte-raifd-${generatedAt.slice(0, 10)}.csv`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export default function RaifdPanel() {
  const access = useTeamAccess();
  const allowed = !!(
    access.value &&
    (access.value.coordinator || access.value.commissions.some((commission) => commission.scope === 'raifd'))
  );
  const canRead = allowed && !access.error;

  const data = useData(
    canRead ? `raifd-report:${access.value.userId}:${access.value.eventId}` : null,
    async () => {
      if (!canRead || !access.value) throw Error('Sin acceso a RAIFD.');
      let report = null;
      for (let offset = 0; ; offset += PAGE_SIZE) {
        const {data: page, error} = await sb.rpc('get_raifd_report', {
          p_event: access.value.eventId,
          p_offset: offset,
          p_limit: PAGE_SIZE,
        });
        if (error) throw error;
        if (!page || !Array.isArray(page.entries) || !Array.isArray(page.participant_review)) {
          throw Error('El servidor devolvió un reporte RAIFD incompleto.');
        }
        if (!report) report = {...page, entries: [], participant_review: []};
        report.entries.push(...page.entries);
        report.participant_review.push(...page.participant_review);
        if (page.entries.length < PAGE_SIZE && page.participant_review.length < PAGE_SIZE) break;
      }
      return report;
    },
    {cache: false, live: true},
  );

  if (access.error) {
    return <main className="page"><p role="alert">No se pudo verificar el acceso a RAIFD. No se muestran nombres. {access.error}</p></main>;
  }
  if (access.value && !allowed) {
    return <main className="page"><p role="alert">Sin acceso a RAIFD.</p></main>;
  }
  if (!access.value && !access.error) {
    return <main className="page"><p role="status">Verificando acceso del equipo…</p></main>;
  }

  const report = data.value;
  const summary = report?.summary;
  return (
    <main className="page stack">
      <Heading title="Comisión RAIFD">
        Reporte de solo lectura cotejado en el servidor. Lo consultan las membresías de RAIFD y Coordinación activa del evento.
      </Heading>
      <BrandActivity active={data.loading} label={report?'Actualizando reporte RAIFD…':'Cargando reporte RAIFD…'}/>
      {data.error && <Card><p role="alert">No se pudo cargar el reporte del servidor: {msg(data.error)}. No se muestra información guardada anteriormente.</p></Card>}
      {!data.error && !report && <Card><p role="status">Preparando el reporte…</p></Card>}
      {!data.error && report && (
        <>
          <Card>
            <div className="stack">
              <p className="muted">
                {summary?.directory_people ?? 0} personas en {summary?.directory_records ?? 0} registros del directorio · {summary?.active_raifd_registrations ?? 0} inscripciones RAIFD activas · reporte generado {new Date(report.generated_at).toLocaleString('es-ES')}.
              </p>
              <div className="row" style={{gap: 8, flexWrap: 'wrap'}}>
                <button className="btn btn-secondary" type="button" onClick={data.refresh}>Actualizar reporte</button>
                <button className="btn btn-staff" type="button" onClick={() => downloadReport(report)}>Descargar reporte CSV</button>
              </div>
            </div>
          </Card>

          <Card>
            <h2>Resumen</h2>
            <p>{summary?.registered ?? 0} inscritos con coincidencia clara · {summary?.missing_exact_match ?? 0} sin coincidencia exacta · {summary?.review ?? 0} para revisión manual.</p>
            <p className="muted">Las entradas dudosas, las coincidencias ambiguas y las inscripciones duplicadas quedan en revisión; no se marcan automáticamente como inscritos ni faltantes.</p>
          </Card>

          <Card>
            <h2>Pastores y pastoras del directorio</h2>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>Nombre del directorio</th><th>Congregación/ministro</th><th>Geografía</th><th>Estado</th><th>Inscripción coincidente / revisión</th></tr>
                </thead>
                <tbody>
                  {report.entries.map((entry) => (
                    <tr key={`${entry.section}-${entry.printed_number}-${entry.name}`}>
                      <td>{entry.name}</td>
                      <td>{entry.ministry || '—'}</td>
                      <td>{entry.geography || '—'}</td>
                      <td>{statusLabel[entry.status] || 'Revisión manual'}</td>
                      <td>
                        {entry.matched_participant_name || '—'}
                        {entry.review_reason && <p className="muted">{reviewLabel[entry.review_reason] || 'Revisión manual requerida.'}</p>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card>
            <h2>Inscripciones RAIFD pendientes de cotejo</h2>
            {!report.participant_review.length ? <p>No hay inscripciones pendientes de cotejo manual.</p> : (
              <ul>
                {report.participant_review.map((participant) => (
                  <li key={`${participant.registration_number}-${participant.name}`}>
                    {participant.name} · folio {participant.registration_number} — {reviewLabel[participant.reason] || 'Revisión manual requerida.'}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </main>
  );
}
