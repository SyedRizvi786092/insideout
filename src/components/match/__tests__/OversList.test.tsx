import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, fireEvent, cleanup } from '@testing-library/react';
import OversList from '../OversList';
import { resolveInningsTeams } from '@/lib/cricket';
import { MatchStatus, InningsStatus, TossDecision } from '@/types/cricket';
import type { Match, Innings, Ball } from '@/types/cricket';

let ballsCallback: ((balls: Ball[]) => void) | null = null;
const inningsCallbacks = new Map<1 | 2, (innings: Innings | null) => void>();

vi.mock('@/lib/firestore-service', () => ({
  onInningsSnapshot: vi.fn((_matchId: string, inningsNum: 1 | 2, cb: (inn: Innings | null) => void) => {
    inningsCallbacks.set(inningsNum, cb);
    return vi.fn();
  }),
  onInningsBallsSnapshot: vi.fn((_matchId: string, _inningsNum: 1 | 2, cb: (balls: Ball[]) => void) => {
    ballsCallback = cb;
    return vi.fn();
  }),
}));

function makeMatch(overrides: Partial<Match> = {}): Match {
  return {
    id: 'match_1',
    seriesId: null,
    createdBy: 'u1',
    scorerId: 'u1',
    status: MatchStatus.Live,
    settings: {
      totalOvers: 10,
      playersPerSide: 6,
      extrasConfig: { widesEnabled: true, noBallsEnabled: true, byesEnabled: false, legByesEnabled: false },
    },
    team1: { name: 'Warriors', playerIds: ['p1'] },
    team2: { name: 'Titans', playerIds: ['p2'] },
    toss: null,
    currentInnings: 1,
    score: { runs: 0, wickets: 0, overs: 0, legalBallsCount: 0, currentRunRate: 0, requiredRunRate: null, target: null },
    striker: { id: 'p1', name: 'Batter A', runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0 },
    nonStriker: { id: 'p2', name: 'Batter B', runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0 },
    currentBowler: { id: 'p3', name: 'Bowler X', overs: 0, maidens: 0, runsConceded: 0, wickets: 0, economyRate: 0 },
    recentBalls: [],
    lastBallId: null,
    retiredBatsmen: [],
    result: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeInnings(inningsNumber: 1 | 2, battingTeam: 'team1' | 'team2'): Innings {
  return {
    inningsNumber,
    matchId: 'match_1',
    battingTeam,
    bowlingTeam: battingTeam === 'team1' ? 'team2' : 'team1',
    totalRuns: 0,
    totalWickets: 0,
    totalOvers: 0,
    totalLegalBalls: 0,
    extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, total: 0 },
    battingCard: [],
    bowlingCard: [],
    fallOfWickets: [],
    partnerships: [],
    status: InningsStatus.InProgress,
  };
}

function makeBall(seq: number, runsBat: number, prevRuns = 0, isWicket = false, prevWickets = 0): Ball {
  return {
    id: `inn1_b00${seq}`,
    innings: 1,
    overNumber: 0,
    ballInOver: seq,
    ballSequence: seq,
    batsmanId: 'p1',
    bowlerId: 'p3',
    runsBat,
    extras: { type: null, runs: 0 },
    totalRuns: runsBat,
    isLegalDelivery: true,
    isWicket,
    dismissal: null,
    previousState: {
      runs: prevRuns,
      wickets: prevWickets,
      overs: 0,
      legalBallsCount: seq - 1,
      strikerId: 'p1',
      nonStrikerId: 'p2',
      striker: { id: 'p1', name: 'Batter A', runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0 },
      nonStriker: { id: 'p2', name: 'Batter B', runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0 },
      bowler: { id: 'p3', name: 'Bowler X', overs: 0, maidens: 0, runsConceded: 0, wickets: 0, economyRate: 0 },
      recentBalls: [],
      previousBallId: null,
      battingCard: [],
      bowlingCard: [],
      extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, total: 0 },
      fallOfWickets: [],
    },
    timestamp: new Date(),
  };
}

describe('OversList', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ballsCallback = null;
    inningsCallbacks.clear();
  });

  afterEach(() => {
    cleanup();
  });

  it('resolves dynamic team labels from innings battingTeam even when toss is skipped', () => {
    expect(resolveInningsTeams(null, 'team2', null)).toEqual({ first: 'team2', second: 'team1' });
  });

  it('falls back to toss decision when innings docs are not yet loaded', () => {
    expect(
      resolveInningsTeams({ winnerTeam: 'team1', decision: TossDecision.Bowl }, null, null),
    ).toEqual({ first: 'team2', second: 'team1' });
  });

  it('displays dynamic team labels and updates balls in real time via snapshot', () => {
    const match = makeMatch({
      toss: null,
    });
    render(<OversList matchId="match_1" match={match} />);

    act(() => {
      inningsCallbacks.get(1)?.(makeInnings(1, 'team2'));
      ballsCallback?.([makeBall(1, 4, 0)]);
    });

    expect(screen.getByText('Titans (1st inn)')).toBeTruthy();
    expect(screen.getByText('Warriors (2nd inn)')).toBeTruthy();
    expect(screen.getByText('Ov 1')).toBeTruthy();
    expect(screen.getByText('4-0')).toBeTruthy();
    expect(screen.getByText('Bowler X to Batter A')).toBeTruthy();

    // Real-time update: another ball (6 runs + wicket) arrives without remounting
    act(() => {
      ballsCallback?.([makeBall(1, 4, 0), makeBall(2, 6, 4, true, 0)]);
    });

    expect(screen.getByText('10')).toBeTruthy();
    expect(screen.getByText('10-1')).toBeTruthy();
  });

  it('auto-syncs selectedInnings to 2 when match.currentInnings advances from 1 to 2 while preserving manual switching', async () => {
    const { onInningsBallsSnapshot } = await import('@/lib/firestore-service');
    const inn1Match = makeMatch({ currentInnings: 1, toss: null });
    const { rerender } = render(<OversList matchId="match_1" match={inn1Match} />);

    expect(onInningsBallsSnapshot).toHaveBeenLastCalledWith('match_1', 1, expect.any(Function), expect.any(Function));

    // Advance match to Innings 2 while OversList stays mounted
    const inn2Match = makeMatch({ currentInnings: 2, toss: null });
    rerender(<OversList matchId="match_1" match={inn2Match} />);

    expect(onInningsBallsSnapshot).toHaveBeenLastCalledWith('match_1', 2, expect.any(Function), expect.any(Function));

    // User can still manually toggle back to 1st innings while in Innings 2 without being snapped back
    fireEvent.click(screen.getByRole('button', { name: /1st inn/i }));
    expect(onInningsBallsSnapshot).toHaveBeenLastCalledWith('match_1', 1, expect.any(Function), expect.any(Function));

    rerender(<OversList matchId="match_1" match={makeMatch({ currentInnings: 2, score: { ...inn2Match.score, runs: 6 } })} />);
    expect(onInningsBallsSnapshot).toHaveBeenLastCalledWith('match_1', 1, expect.any(Function), expect.any(Function));
  });
});
