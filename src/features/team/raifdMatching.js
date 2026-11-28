export function normalizeRaifdName(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function adaptRaifdParticipants(rows) {
  return rows.map((row) => ({id: row.id, name: String(row.full_name ?? '')}));
}

export function visibleRaifdParticipants({authorized, authorizationError, dataError, participants}) {
  if (!authorized || authorizationError || dataError || !Array.isArray(participants)) return [];
  return participants;
}

/**
 * Match a list of RAIFD participants against two-pastor directory records.
 * This function is intentionally pure: it does not persist assignments.
 */
export function matchRaifdPairs(participants, directoryPairs) {
  const participantByName = new Map();
  for (const participant of participants) {
    const key = normalizeRaifdName(participant.name);
    if (!key) continue;
    const entries = participantByName.get(key) ?? [];
    entries.push(participant);
    participantByName.set(key, entries);
  }

  const directoryNameCounts = new Map();
  for (const pair of directoryPairs) {
    for (const name of [pair.pastor_1, pair.pastor_2]) {
      const key = normalizeRaifdName(name);
      if (key) directoryNameCounts.set(key, (directoryNameCounts.get(key) ?? 0) + 1);
    }
  }

  const pairs = directoryPairs.map((pair) => {
    const names = [String(pair.pastor_1 ?? '').trim(), String(pair.pastor_2 ?? '').trim()];
    const keys = names.map(normalizeRaifdName);
    const reasons = new Set();

    if (!keys[0] || !keys[1]) reasons.add('missing_directory_name');
    if (keys[0] && keys[0] === keys[1]) reasons.add('same_name_for_both_pastors');

    for (const key of keys.filter(Boolean)) {
      if ((directoryNameCounts.get(key) ?? 0) > 1) reasons.add('name_in_multiple_directory_entries');
      if ((participantByName.get(key) ?? []).length > 1) reasons.add('duplicate_participant_names');
    }

    const matches = names.map((pastorName, index) => {
      const candidates = keys[index] ? participantByName.get(keys[index]) ?? [] : [];
      return {
        pastorName,
        participantId: candidates.length === 1 ? candidates[0].id : null,
        candidateParticipantIds: candidates.map((candidate) => candidate.id),
      };
    });
    const matchedCount = matches.filter((match) => match.participantId !== null).length;
    const missingNames = matches.filter((match) => match.candidateParticipantIds.length === 0).map((match) => match.pastorName);

    let status;
    if (reasons.size > 0) status = 'review';
    else if (matchedCount === 2) status = 'complete';
    else if (matchedCount === 1) status = 'partial';
    else status = 'absent';

    const resolvedMatches = status === 'review'
      ? matches.map((match) => ({...match, participantId: null}))
      : matches;

    return {
      pairId: pair.id,
      pastorNames: names,
      status,
      matches: resolvedMatches,
      missingNames,
      reviewReasons: [...reasons],
      requiresManualReview: status === 'review' || status === 'absent',
    };
  });

  const participantReview = participants.flatMap((participant) => {
    const key = normalizeRaifdName(participant.name);
    if (!key) return [{participantId: participant.id, name: participant.name, reason: 'empty_participant_name'}];
    const directoryCount = directoryNameCounts.get(key) ?? 0;
    const participantCount = participantByName.get(key)?.length ?? 0;
    if (directoryCount === 0) {
      return [{participantId: participant.id, name: participant.name, reason: 'no_directory_match'}];
    }
    if (directoryCount > 1 || participantCount > 1) {
      return [{participantId: participant.id, name: participant.name, reason: 'ambiguous_name'}];
    }
    return [];
  });

  return {pairs, participantReview};
}

/**
 * Defer matching until a non-empty directory source has been explicitly validated.
 * An absent or empty source is not evidence that participants are missing.
 */
export function matchRaifdPairsWithValidatedDirectory(participants, directory) {
  if (!directory || directory.validated !== true || !Array.isArray(directory.pairs) || directory.pairs.length === 0) {
    return null;
  }
  return matchRaifdPairs(participants, directory.pairs);
}
