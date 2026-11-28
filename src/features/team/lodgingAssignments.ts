export type LodgingAssignmentRecord = {
  id: string;
  participant_id: string;
  lodging_id: string;
  status: string;
};

export type LodgingResource = {id: string; name: string};

export type LodgingPlacement = {
  state: 'confirmed' | 'proposed' | 'review';
  lodgingNames: string[];
  assignmentId?: string;
};

/**
 * Interpreta únicamente las asignaciones guardadas. "confirmed" significa que
 * la asignación está confirmada en el registro; no demuestra una estancia física.
 * Si hay varias asignaciones activas, no se escoge una silenciosamente.
 */
export function buildLodgingPlacements(
  assignments: readonly LodgingAssignmentRecord[],
  lodgings: readonly LodgingResource[],
): Record<string, LodgingPlacement> {
  const names = new Map(lodgings.map((lodging) => [lodging.id, lodging.name]));
  const activeByParticipant = new Map<string, LodgingAssignmentRecord[]>();

  for (const assignment of assignments) {
    if (assignment.status === 'cancelled') continue;
    const rows = activeByParticipant.get(assignment.participant_id) ?? [];
    rows.push(assignment);
    activeByParticipant.set(assignment.participant_id, rows);
  }

  return Object.fromEntries([...activeByParticipant].map(([participantId, rows]) => {
    const lodgingNames = rows.map((row) => names.get(row.lodging_id)).filter((name): name is string => !!name);
    if (rows.length !== 1 || lodgingNames.length !== 1) {
      return [participantId, {state: 'review', lodgingNames} satisfies LodgingPlacement];
    }

    const assignment = rows[0];
    const state = assignment.status === 'confirmed'
      ? 'confirmed'
      : assignment.status === 'proposed'
        ? 'proposed'
        : 'review';
    return [participantId, {state, lodgingNames, assignmentId: assignment.id} satisfies LodgingPlacement];
  }));
}
