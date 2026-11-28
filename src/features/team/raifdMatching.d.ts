export type RaifdParticipant = {
  id: string;
  name: string;
};

export type RaifdParticipantRow = {
  id: string;
  full_name: string | null;
};

export type RaifdDirectoryPair = {
  id: string;
  pastor_1: string | null;
  pastor_2: string | null;
};

export type ValidatedRaifdDirectory = {
  validated: true;
  pairs: readonly RaifdDirectoryPair[];
};

export type RaifdPairMatch = {
  pairId: string;
  pastorNames: [string, string];
  status: 'complete' | 'partial' | 'absent' | 'review';
  matches: Array<{
    pastorName: string;
    participantId: string | null;
    candidateParticipantIds: string[];
  }>;
  missingNames: string[];
  reviewReasons: string[];
  requiresManualReview: boolean;
};

export type RaifdParticipantReview = {
  participantId: string;
  name: string;
  reason: 'empty_participant_name' | 'no_directory_match' | 'ambiguous_name';
};

export function normalizeRaifdName(value: unknown): string;
export function adaptRaifdParticipants(rows: readonly RaifdParticipantRow[]): RaifdParticipant[];
export function visibleRaifdParticipants(options: {
  authorized: boolean;
  authorizationError?: unknown;
  dataError?: unknown;
  participants: readonly RaifdParticipant[];
}): RaifdParticipant[];
export function matchRaifdPairs(
  participants: readonly RaifdParticipant[],
  directoryPairs: readonly RaifdDirectoryPair[],
): {pairs: RaifdPairMatch[]; participantReview: RaifdParticipantReview[]};
export function matchRaifdPairsWithValidatedDirectory(
  participants: readonly RaifdParticipant[],
  directory: ValidatedRaifdDirectory | null | undefined,
): {pairs: RaifdPairMatch[]; participantReview: RaifdParticipantReview[]} | null;
