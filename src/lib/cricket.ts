import { ExtraType, WicketType } from '../types/cricket';
import type { MatchResult, PartnershipEntry } from '../types/cricket';

/**
 * Convert legal ball count to overs format. E.g., 87 balls → 14.3.
 */
export function formatOvers(legalBalls: number, ballsPerOver: number = 6): number {
  return Math.floor(legalBalls / ballsPerOver) + (legalBalls % ballsPerOver) / 10;
}

/**
 * Format overs number for display. E.g., 14.3 → '14.3', 15.0 → '15.0'
 */
export function oversToString(overs: number): string {
  return overs.toFixed(1);
}

/**
 * Calculate current run rate (runs per over). Return 0 if no balls bowled.
 */
export function calculateRunRate(runs: number, legalBalls: number): number {
  if (legalBalls === 0) return 0;
  return Number(((runs / legalBalls) * 6).toFixed(2));
}

/**
 * Calculate required run rate. Return null if target already reached or no balls remaining.
 */
export function calculateRequiredRunRate(
  target: number,
  currentRuns: number,
  remainingBalls: number
): number | null {
  if (currentRuns >= target || remainingBalls <= 0) return null;
  return Number((((target - currentRuns) / remainingBalls) * 6).toFixed(2));
}

/**
 * Calculate batting strike rate. Return 0 if no balls faced.
 */
export function calculateStrikeRate(runs: number, balls: number): number {
  if (balls === 0) return 0;
  return Number(((runs / balls) * 100).toFixed(2));
}

/**
 * Calculate bowling economy rate. Return 0 if no balls bowled.
 */
export function calculateEconomyRate(runsConceded: number, legalBalls: number): number {
  if (legalBalls === 0) return 0;
  return Number(((runsConceded / legalBalls) * 6).toFixed(2));
}

/**
 * Determine if strike should rotate after a delivery.
 * Strike rotates on odd runs off the bat.
 * For wides: no strike rotation.
 * For no-balls: rotate if odd runs off bat.
 * For byes/leg-byes: rotate if odd extra runs.
 */
export function shouldRotateStrike(
  runsBat: number,
  extras: { type: ExtraType | null; runs: number }
): boolean {
  if (extras.type === ExtraType.Wide) return false;
  if (extras.type === ExtraType.NoBall) return runsBat % 2 !== 0;
  if (extras.type === ExtraType.Bye || extras.type === ExtraType.LegBye) {
    return extras.runs % 2 !== 0;
  }
  return runsBat % 2 !== 0;
}

/**
 * Wides and no-balls are not legal deliveries.
 */
export function isLegalDelivery(extraType: ExtraType | null): boolean {
  return extraType !== ExtraType.Wide && extraType !== ExtraType.NoBall;
}

/**
 * Format a ball for the 'this over' display.
 * If wicket AND extra, show 'W' as priority.
 */
export function formatBallDisplay(ball: {
  runsBat: number;
  extras: { type: ExtraType | null; runs: number };
  isWicket: boolean;
  totalRuns: number;
}): string {
  if (ball.isWicket) return 'W';
  if (ball.extras.type) {
    if (ball.extras.type === ExtraType.Wide) {
      return ball.totalRuns > 1 ? `Wd+${ball.totalRuns}` : 'Wd';
    }
    if (ball.extras.type === ExtraType.NoBall) {
      return ball.runsBat > 0 ? `Nb+${ball.runsBat}` : 'Nb';
    }
    if (ball.extras.type === ExtraType.Bye) return `B${ball.extras.runs}`;
    if (ball.extras.type === ExtraType.LegBye) return `Lb${ball.extras.runs}`;
  }
  return ball.runsBat === 0 ? '0' : ball.runsBat.toString();
}

/**
 * Generate deterministic ball ID.
 */
export function generateBallId(innings: number, ballSequence: number): string {
  return `inn${innings}_b${ballSequence.toString().padStart(3, '0')}`;
}

/**
 * Determine match result after both innings.
 */
export function determineMatchResult(
  match: {
    team1: { name: string };
    team2: { name: string };
    toss: { winnerTeam: 'team1' | 'team2'; decision: 'bat' | 'bowl' } | null;
    settings: { totalOvers: number; playersPerSide: number };
  },
  innings1: {
    totalRuns: number;
    totalWickets: number;
    totalLegalBalls: number;
    battingTeam?: 'team1' | 'team2';
  },
  innings2: {
    totalRuns: number;
    totalWickets: number;
    totalLegalBalls: number;
    battingTeam?: 'team1' | 'team2';
  }
): MatchResult {
  const { first: batFirstTeam, second: batSecondTeam } = resolveInningsTeams(
    match.toss,
    innings1.battingTeam,
    innings2.battingTeam,
  );

  const batFirstName = batFirstTeam === 'team1' ? match.team1.name : match.team2.name;
  const batSecondName = batSecondTeam === 'team1' ? match.team1.name : match.team2.name;

  if (innings2.totalRuns > innings1.totalRuns) {
    const wicketsLeft = Math.max(1, match.settings.playersPerSide - 1 - innings2.totalWickets);
    const unit = wicketsLeft === 1 ? 'wicket' : 'wickets';
    return {
      winner: batSecondTeam,
      margin: `${wicketsLeft} ${unit}`,
      resultText: `${batSecondName} won by ${wicketsLeft} ${unit}`,
    };
  } else if (innings1.totalRuns > innings2.totalRuns) {
    const runsDiff = innings1.totalRuns - innings2.totalRuns;
    const unit = runsDiff === 1 ? 'run' : 'runs';
    return {
      winner: batFirstTeam,
      margin: `${runsDiff} ${unit}`,
      resultText: `${batFirstName} won by ${runsDiff} ${unit}`,
    };
  } else {
    return {
      winner: 'tie',
      margin: '0',
      resultText: 'Match tied',
    };
  }
}

/**
 * Format dismissal text.
 */
export function normalizePlayerName(name: string): string {
  return name.trim().toLowerCase();
}

/**
 * Format caught dismissal text, collapsing to "c & b <bowler>" when the bowler takes the catch.
 */
export function formatCaughtDismissal(
  bowlerName: string,
  fielderName?: string | null,
): string {
  const trimmedBowler = bowlerName.trim();
  const trimmedFielder = fielderName?.trim() || '';
  if (!trimmedFielder || trimmedFielder.toLowerCase() === trimmedBowler.toLowerCase()) {
    return `c & b ${trimmedBowler}`;
  }
  return `c ${trimmedFielder} b ${trimmedBowler}`;
}

export function formatDismissal(
  wicketType: WicketType,
  bowlerName: string,
  fielderName?: string
): string {
  const fName = fielderName || 'Sub';
  switch (wicketType) {
    case WicketType.Bowled:
      return `b ${bowlerName}`;
    case WicketType.Caught:
      return formatCaughtDismissal(bowlerName, fielderName);
    case WicketType.RunOut:
      return `run out (${fName})`;
    case WicketType.Stumped:
      return `st ${fName} b ${bowlerName}`;
    case WicketType.HitWicket:
      return `hit wicket b ${bowlerName}`;
    default:
      return 'out';
  }
}

/**
 * Maximum wickets = playersPerSide - 1.
 */
export function getMaxWickets(playersPerSide: number): number {
  return playersPerSide - 1;
}

/**
 * Innings is complete when all overs are bowled OR all wickets have fallen.
 */
export function isInningsComplete(
  wickets: number,
  legalBalls: number,
  totalOvers: number,
  playersPerSide: number
): boolean {
  return wickets >= getMaxWickets(playersPerSide) || legalBalls >= totalOvers * 6;
}

/**
 * Match is complete when innings 2 reaches/surpasses the target, or when innings 2 ends (all out / overs finished).
 */
export function isMatchComplete(
  innings1Complete: boolean,
  innings2: {
    totalRuns: number;
    totalWickets?: number;
    totalLegalBalls?: number;
  } | null,
  target: number | null,
  settings?: { totalOvers: number; playersPerSide: number },
): boolean {
  if (!innings1Complete || !innings2 || !target) return false;
  if (innings2.totalRuns >= target) return true;
  if (
    settings &&
    innings2.totalWickets !== undefined &&
    innings2.totalLegalBalls !== undefined
  ) {
    return isInningsComplete(
      innings2.totalWickets,
      innings2.totalLegalBalls,
      settings.totalOvers,
      settings.playersPerSide,
    );
  }
  return false;
}

/**
 * Resolve which team batted 1st vs 2nd, preferring authoritative innings documents over toss fallback.
 */
export function resolveInningsTeams(
  toss: { winnerTeam: 'team1' | 'team2'; decision: 'bat' | 'bowl' } | null,
  innings1BattingTeam?: 'team1' | 'team2' | null,
  innings2BattingTeam?: 'team1' | 'team2' | null,
): { first: 'team1' | 'team2'; second: 'team1' | 'team2' } {
  const tossBatFirst: 'team1' | 'team2' = toss
    ? toss.decision === 'bat'
      ? toss.winnerTeam
      : toss.winnerTeam === 'team1'
      ? 'team2'
      : 'team1'
    : 'team1';

  const first = innings1BattingTeam ?? tossBatFirst;
  const second = innings2BattingTeam ?? (first === 'team1' ? 'team2' : 'team1');
  return { first, second };
}

/**
 * Create a fresh, active partnership entry starting at 0 runs and 0 balls.
 */
export function createPartnershipEntry(params: {
  wicketNumber: number;
  batter1: { id: string; name: string };
  batter2: { id: string; name: string };
  startTeamScore: number;
}): PartnershipEntry {
  return {
    wicketNumber: params.wicketNumber,
    batter1Id: params.batter1.id,
    batter1Name: params.batter1.name,
    batter2Id: params.batter2.id,
    batter2Name: params.batter2.name,
    totalRuns: 0,
    batter1Runs: 0,
    batter2Runs: 0,
    extras: 0,
    batter1Balls: 0,
    batter2Balls: 0,
    totalBalls: 0,
    startTeamScore: params.startTeamScore,
    endTeamScore: null,
    endReason: null,
  };
}

/**
 * Determine whether a batsman has already entered play.
 * Regular innings (1 & 2, non-Super Over) check across both innings to prevent
 * a player from batting twice in the same regular match, while Super Overs scope
 * uniqueness strictly to that Super Over innings.
 */
export function hasBatsmanBatted(params: {
  candidateName: string;
  candidateId?: string;
  currentInnings: {
    inningsNumber: number;
    isSuperOver?: boolean;
    battingCard: Array<{ playerId: string; playerName: string }>;
  };
  innings1?: {
    battingCard: Array<{ playerId: string; playerName: string }>;
  } | null;
  innings2?: {
    battingCard: Array<{ playerId: string; playerName: string }>;
  } | null;
  striker?: { id: string; name: string } | null;
  nonStriker?: { id: string; name: string } | null;
}): boolean {
  const normalized = normalizePlayerName(params.candidateName);
  if (!normalized && !params.candidateId) return false;

  const matchesEntry = (id: string | undefined, name: string | undefined): boolean => {
    if (params.candidateId && id && params.candidateId === id) return true;
    if (normalized && name && normalizePlayerName(name) === normalized) return true;
    return false;
  };

  if (params.striker && matchesEntry(params.striker.id, params.striker.name)) return true;
  if (params.nonStriker && matchesEntry(params.nonStriker.id, params.nonStriker.name)) return true;

  if (params.currentInnings.battingCard.some((b) => matchesEntry(b.playerId, b.playerName))) {
    return true;
  }

  const isRegularMatch = !params.currentInnings.isSuperOver && params.currentInnings.inningsNumber <= 2;
  if (isRegularMatch) {
    if (params.innings1?.battingCard.some((b) => matchesEntry(b.playerId, b.playerName))) {
      return true;
    }
    if (params.innings2?.battingCard.some((b) => matchesEntry(b.playerId, b.playerName))) {
      return true;
    }
  }

  return false;
}
