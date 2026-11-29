const CSV_HEADERS = [
  'Tipo',
  'Nombre del directorio / participante',
  'Sección',
  'Número impreso',
  'Geografía',
  'Congregación o ministerio',
  'Estado',
  'Nombre inscrito coincidente',
  'Motivo de revisión',
];

function cell(value) {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

export function raifdReportToCsv(report) {
  const rows = [CSV_HEADERS];
  for (const entry of report?.entries ?? []) {
    rows.push([
      'Directorio',
      entry.name,
      entry.section,
      entry.printed_number,
      entry.geography,
      entry.ministry,
      entry.status,
      entry.matched_participant_name,
      entry.review_reason,
    ]);
  }
  for (const participant of report?.participant_review ?? []) {
    rows.push([
      'Inscripción pendiente de cotejo',
      participant.name,
      '',
      participant.registration_number,
      '',
      '',
      'review',
      '',
      participant.reason,
    ]);
  }
  return rows.map((row) => row.map(cell).join(';')).join('\r\n');
}
