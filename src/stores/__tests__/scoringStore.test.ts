import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useScoringStore } from '../scoringStore';
import { useMatchStore } from '../matchStore';
import {
  MatchStatus,
  InningsStatus,
  ExtraType,
  WicketType,
  TossDecision,
} from '@/types/cricket';
import type { Match, Innings } from '@/types/cricket';

// Mock firestore-service
vi.mock('@/lib/firestore-service', () => ({
  recordBallWithUpdates: vi.fn().mockResolvedValue(undefined),
  undoBallWithUpdates: vi.fn().mockResolvedValue(undefined),
  getLastBall: vi.fn().mockResolvedValue(null),
  getInningsBalls: vi.fn().mockResolvedValue([]),
  updateMatch: vi.fn().mockResolvedValue(undefined),
  updateInnings: vi.fn().mockResolvedValue(undefined),
  createInnings: vi.fn().mockResolvedValue(undefined),
  getInnings: vi.fn().mockResolvedValue(null),
}));

describe('Scoring Store', () => {
  let mockMatch: Match;
  let mockInnings: Innings;

  beforeEach(() => {
    vi.clearAllMocks();
    useScoringStore.getState().reset();
    useMatchStore.getState().clear();

    mockMatch = {
      id: 'match_123',
      seriesId: null,
      createdBy: 'user_1',
      scorerId: 'user_1',
      status: MatchStatus.Live,
      settings: {
        totalOvers: 10,
        playersPerSide: 6,
        extrasConfig: {
          widesEnabled: true,
          noBallsEnabled: true,
          byesEnabled: false,
          legByesEnabled: false,
        },
      },
      team1: { name: 'Warriors', playerIds: ['p1', 'p2'] },
      team2: { name: 'Titans', playerIds: ['p3', 'p4'] },
      toss: null,
      currentInnings: 1,
      score: {
        runs: 0,
        wickets: 0,
        overs: 0,
        legalBallsCount: 0,
        currentRunRate: 0,
        requiredRunRate: null,
        target: null,
      },
      striker: {
        id: 'p1',
        name: 'Batsman 1',
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
      },
      nonStriker: {
        id: 'p2',
        name: 'Batsman 2',
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
      },
      currentBowler: {
        id: 'p3',
        name: 'Bowler 1',
        overs: 0,
        maidens: 0,
        runsConceded: 0,
        wickets: 0,
        economyRate: 0,
      },
      recentBalls: [],
      lastBallId: null,
      retiredBatsmen: [],
      result: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    mockInnings = {
      inningsNumber: 1,
      matchId: 'match_123',
      battingTeam: 'team1',
      bowlingTeam: 'team2',
      totalRuns: 0,
      totalWickets: 0,
      totalOvers: 0,
      totalLegalBalls: 0,
      extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, total: 0 },
      battingCard: [
        {
          playerId: 'p1',
          playerName: 'Batsman 1',
          runs: 0,
          balls: 0,
          fours: 0,
          sixes: 0,
          strikeRate: 0,
          isOut: false,
          howOut: 'not out',
          battingPosition: 1,
        },
      ],
      bowlingCard: [
        {
          playerId: 'p3',
          playerName: 'Bowler 1',
          overs: 0,
          maidens: 0,
          runsConceded: 0,
          wickets: 0,
          economyRate: 0,
        },
      ],
      fallOfWickets: [],
      partnerships: [],
      status: InningsStatus.InProgress,
    };
  });

  // ─── Existing Tests ─────────────────────────────────────────────────────────

  it('throws an error if striker, nonStriker, or currentBowler is missing', async () => {
    mockMatch.striker = null;

    await expect(
      useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: mockMatch,
        innings: mockInnings,
        runsBat: 1,
        extras: { type: null, runs: 0 },
        isWicket: false,
        dismissal: null,
      })
    ).rejects.toThrow('Missing active players');
  });

  it('records a dot ball (0 runs) correctly', async () => {
    const { recordBallWithUpdates } = await import('@/lib/firestore-service');

    await useScoringStore.getState().recordBall({
      matchId: 'match_123',
      match: mockMatch,
      innings: mockInnings,
      runsBat: 0,
      extras: { type: null, runs: 0 },
      isWicket: false,
      dismissal: null,
    });

    expect(recordBallWithUpdates).toHaveBeenCalledTimes(1);
    const payload = (recordBallWithUpdates as any).mock.calls[0][0];

    expect(payload.ball.runsBat).toBe(0);
    expect(payload.ball.totalRuns).toBe(0);
    expect(payload.ball.isLegalDelivery).toBe(true);
    expect(payload.matchUpdate.score.runs).toBe(0);
    expect(payload.matchUpdate.score.legalBallsCount).toBe(1);
    expect(payload.matchUpdate.score.overs).toBe(0.1);
  });

  it('records runs and handles strike rotation on odd runs', async () => {
    const { recordBallWithUpdates } = await import('@/lib/firestore-service');

    await useScoringStore.getState().recordBall({
      matchId: 'match_123',
      match: mockMatch,
      innings: mockInnings,
      runsBat: 1,
      extras: { type: null, runs: 0 },
      isWicket: false,
      dismissal: null,
    });

    const payload = (recordBallWithUpdates as any).mock.calls[0][0];
    expect(payload.matchUpdate.score.runs).toBe(1);
    // Strike should rotate: p2 becomes striker, p1 becomes nonStriker
    expect(payload.matchUpdate.striker.id).toBe('p2');
    expect(payload.matchUpdate.nonStriker.id).toBe('p1');
  });

  it('records a wide without incrementing legal balls or rotating strike', async () => {
    const { recordBallWithUpdates } = await import('@/lib/firestore-service');

    await useScoringStore.getState().recordBall({
      matchId: 'match_123',
      match: mockMatch,
      innings: mockInnings,
      runsBat: 0,
      extras: { type: ExtraType.Wide, runs: 1 },
      isWicket: false,
      dismissal: null,
    });

    const payload = (recordBallWithUpdates as any).mock.calls[0][0];
    expect(payload.ball.isLegalDelivery).toBe(false);
    expect(payload.matchUpdate.score.runs).toBe(1);
    expect(payload.matchUpdate.score.legalBallsCount).toBe(0);
    expect(payload.matchUpdate.score.overs).toBe(0);
    expect(payload.matchUpdate.striker.id).toBe('p1');
  });

  it('records a wicket, increments total wickets, and closes wicket modal', async () => {
    const { recordBallWithUpdates } = await import('@/lib/firestore-service');
    useScoringStore.setState({ showWicketModal: true });

    await useScoringStore.getState().recordBall({
      matchId: 'match_123',
      match: mockMatch,
      innings: mockInnings,
      runsBat: 0,
      extras: { type: null, runs: 0 },
      isWicket: true,
      dismissal: {
        type: WicketType.Bowled,
        batsmanOutId: 'p1',
        fielderId: null,
        newBatsmanId: null,
      },
    });
    useScoringStore.getState().closeWicketModal();

    const payload = (recordBallWithUpdates as any).mock.calls[0][0];
    expect(payload.ball.isWicket).toBe(true);
    expect(payload.matchUpdate.score.wickets).toBe(1);
    expect(payload.matchUpdate.striker).toBeNull(); // Out batsman cleared to prompt new batsman
    expect(useScoringStore.getState().showWicketModal).toBe(false);
    expect(useScoringStore.getState().showNewBatsmanModal).toBe(true);
  });

  // ─── Phase I: New Tests ─────────────────────────────────────────────────────

  describe('Bowler overs calculation (Bug #9 fix)', () => {
    it('increments bowler overs correctly for consecutive balls: 0→0.1→0.2→…→1.0', async () => {
      const { recordBallWithUpdates } = await import('@/lib/firestore-service');

      const expectedOvers = [0.1, 0.2, 0.3, 0.4, 0.5, 1.0];

      for (let i = 0; i < 6; i++) {
        const state = useScoringStore.getState();
        // Update match with current bowler overs from previous call
        const prevPayload = i === 0 ? null : (recordBallWithUpdates as any).mock.calls[i - 1][0];
        const currentBowler = prevPayload ? prevPayload.matchUpdate.currentBowler : mockMatch.currentBowler;
        const currentScore = prevPayload ? prevPayload.matchUpdate.score : mockMatch.score;

        await state.recordBall({
          matchId: 'match_123',
          match: { ...mockMatch, currentBowler, score: currentScore },
          innings: mockInnings,
          runsBat: 0,
          extras: { type: null, runs: 0 },
          isWicket: false,
          dismissal: null,
        });

        const payload = (recordBallWithUpdates as any).mock.calls[i][0];
        expect(payload.matchUpdate.currentBowler.overs).toBe(expectedOvers[i]);
      }
    });

    it('does NOT use double formatOvers — 2.4 overs → next ball → 2.5', async () => {
      const { recordBallWithUpdates } = await import('@/lib/firestore-service');

      // Simulate bowler at 2.4 (=16 legal balls)
      const bowlerAt2_4 = { ...mockMatch.currentBowler!, overs: 2.4 };

      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: { ...mockMatch, currentBowler: bowlerAt2_4 },
        innings: mockInnings,
        runsBat: 0,
        extras: { type: null, runs: 0 },
        isWicket: false,
        dismissal: null,
      });

      const payload = (recordBallWithUpdates as any).mock.calls[0][0];
      // rawBowlerBalls(2.4) = 2*6 + 4 = 16, +1 = 17, formatOvers(17) = 2.5
      expect(payload.matchUpdate.currentBowler.overs).toBe(2.5);
    });
  });

  describe('Over lifecycle (Bug #10 fix)', () => {
    it('shows showNewBowlerModal after 6th legal ball', async () => {
      const store = useScoringStore.getState();
      // Manually set currentOverBalls to 5 (about to bowl 6th)
      useScoringStore.setState({ currentOverBalls: 5, ballSequence: 6 });

      await store.recordBall({
        matchId: 'match_123',
        match: { ...mockMatch, score: { ...mockMatch.score, legalBallsCount: 5 } },
        innings: mockInnings,
        runsBat: 0,
        extras: { type: null, runs: 0 },
        isWicket: false,
        dismissal: null,
      });

      expect(useScoringStore.getState().showNewBowlerModal).toBe(true);
      expect(useScoringStore.getState().currentOverBalls).toBe(0);
    });

    it('assigns 6th legal ball to current over (overNumber 0) and 7th to next over (overNumber 1)', async () => {
      const { recordBallWithUpdates } = await import('@/lib/firestore-service');
      useScoringStore.setState({ currentOverBalls: 5, ballSequence: 6 });

      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: { ...mockMatch, score: { ...mockMatch.score, legalBallsCount: 5 } },
        innings: mockInnings,
        runsBat: 1,
        extras: { type: null, runs: 0 },
        isWicket: false,
        dismissal: null,
      });

      const sixthBallPayload = (recordBallWithUpdates as any).mock.calls[0][0];
      expect(sixthBallPayload.ball.overNumber).toBe(0);

      // Bowler confirmed before next over begins
      useScoringStore.setState({ showNewBowlerModal: false });

      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: { ...mockMatch, score: { ...mockMatch.score, legalBallsCount: 6 } },
        innings: mockInnings,
        runsBat: 1,
        extras: { type: null, runs: 0 },
        isWicket: false,
        dismissal: null,
      });

      const seventhBallPayload = (recordBallWithUpdates as any).mock.calls[1][0];
      expect(seventhBallPayload.ball.overNumber).toBe(1);
    });

    it('does NOT show showNewBowlerModal after 5th legal ball (not end of over)', async () => {
      useScoringStore.setState({ currentOverBalls: 4, ballSequence: 5 });

      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: { ...mockMatch, score: { ...mockMatch.score, legalBallsCount: 4 } },
        innings: mockInnings,
        runsBat: 0,
        extras: { type: null, runs: 0 },
        isWicket: false,
        dismissal: null,
      });

      expect(useScoringStore.getState().showNewBowlerModal).toBe(false);
    });

    it('sets pendingNewBowler=true when wicket falls on last ball of over', async () => {
      useScoringStore.setState({ currentOverBalls: 5, ballSequence: 6 });

      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: { ...mockMatch, score: { ...mockMatch.score, legalBallsCount: 5 } },
        innings: mockInnings,
        runsBat: 0,
        extras: { type: null, runs: 0 },
        isWicket: true,
        dismissal: {
          type: WicketType.Bowled,
          batsmanOutId: 'p1',
          fielderId: null,
          newBatsmanId: null,
        },
      });

      const state = useScoringStore.getState();
      expect(state.showNewBatsmanModal).toBe(true);
      expect(state.pendingNewBowler).toBe(true);
      expect(state.showNewBowlerModal).toBe(false); // Not shown yet — awaits batsman first
    });
  });

  describe('Strike rotation', () => {
    it('does NOT rotate on even runs (2)', async () => {
      const { recordBallWithUpdates } = await import('@/lib/firestore-service');

      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: mockMatch,
        innings: mockInnings,
        runsBat: 2,
        extras: { type: null, runs: 0 },
        isWicket: false,
        dismissal: null,
      });

      const payload = (recordBallWithUpdates as any).mock.calls[0][0];
      expect(payload.matchUpdate.striker.id).toBe('p1'); // No rotation
    });

    it('rotates strike at end of over regardless of runs scored', async () => {
      const { recordBallWithUpdates } = await import('@/lib/firestore-service');
      useScoringStore.setState({ currentOverBalls: 5, ballSequence: 6 });

      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: { ...mockMatch, score: { ...mockMatch.score, legalBallsCount: 5 } },
        innings: mockInnings,
        runsBat: 2, // Even — no bat rotation, but end-of-over always rotates
        extras: { type: null, runs: 0 },
        isWicket: false,
        dismissal: null,
      });

      const payload = (recordBallWithUpdates as any).mock.calls[0][0];
      // End of over: batsmen swap so p2 faces next over
      expect(payload.matchUpdate.striker.id).toBe('p2');
    });
  });

  describe('swapBatsmen action (Bug #14)', () => {
    it('swaps striker and nonStriker correctly', async () => {
      const { updateMatch } = await import('@/lib/firestore-service');

      await useScoringStore.getState().swapBatsmen('match_123', mockMatch);

      expect(updateMatch).toHaveBeenCalledWith('match_123', {
        striker: mockMatch.nonStriker,
        nonStriker: mockMatch.striker,
      });
    });

    it('does nothing if striker or nonStriker is null', async () => {
      const { updateMatch } = await import('@/lib/firestore-service');
      mockMatch.striker = null;

      await useScoringStore.getState().swapBatsmen('match_123', mockMatch);

      expect(updateMatch).not.toHaveBeenCalled();
    });
  });

  describe('dismissal text formatting (Bug #9)', () => {
    it('formats Bowled howOut as "b BowlerName"', async () => {
      const { recordBallWithUpdates } = await import('@/lib/firestore-service');

      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: mockMatch,
        innings: mockInnings,
        runsBat: 0,
        extras: { type: null, runs: 0 },
        isWicket: true,
        dismissal: {
          type: WicketType.Bowled,
          batsmanOutId: 'p1',
          fielderId: null,
          newBatsmanId: null,
        },
      });

      const payload = (recordBallWithUpdates as any).mock.calls[0][0];
      const strikerCard = payload.inningsUpdate.battingCard.find((b: any) => b.playerId === 'p1');
      expect(strikerCard.isOut).toBe(true);
      expect(strikerCard.howOut).toBe('b Bowler 1');
    });

    it('formats Caught howOut as "c FielderName b BowlerName"', async () => {
      const { recordBallWithUpdates } = await import('@/lib/firestore-service');

      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: mockMatch,
        innings: mockInnings,
        runsBat: 0,
        extras: { type: null, runs: 0 },
        isWicket: true,
        dismissal: {
          type: WicketType.Caught,
          batsmanOutId: 'p1',
          fielderId: 'Ali',
          newBatsmanId: null,
        },
      });

      const payload = (recordBallWithUpdates as any).mock.calls[0][0];
      const strikerCard = payload.inningsUpdate.battingCard.find((b: any) => b.playerId === 'p1');
      expect(strikerCard.isOut).toBe(true);
      expect(strikerCard.howOut).toBe('c Ali b Bowler 1');
    });

    it('formats Caught without fielder as "c & b BowlerName"', async () => {
      const { recordBallWithUpdates } = await import('@/lib/firestore-service');

      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: mockMatch,
        innings: mockInnings,
        runsBat: 0,
        extras: { type: null, runs: 0 },
        isWicket: true,
        dismissal: {
          type: WicketType.Caught,
          batsmanOutId: 'p1',
          fielderId: null,
          newBatsmanId: null,
        },
      });

      const payload = (recordBallWithUpdates as any).mock.calls[0][0];
      const strikerCard = payload.inningsUpdate.battingCard.find((b: any) => b.playerId === 'p1');
      expect(strikerCard.howOut).toBe('c & b Bowler 1');
    });

    it('formats Run Out howOut as "Run Out (FielderName)"', async () => {
      const { recordBallWithUpdates } = await import('@/lib/firestore-service');

      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: mockMatch,
        innings: mockInnings,
        runsBat: 0,
        extras: { type: null, runs: 0 },
        isWicket: true,
        dismissal: {
          type: WicketType.RunOut,
          batsmanOutId: 'p1',
          fielderId: 'Rashid',
          newBatsmanId: null,
        },
      });

      const payload = (recordBallWithUpdates as any).mock.calls[0][0];
      const strikerCard = payload.inningsUpdate.battingCard.find((b: any) => b.playerId === 'p1');
      expect(strikerCard.howOut).toBe('Run Out (Rashid)');
    });
  });

  describe('multi-undo chain (Bugs #7 + #10)', () => {
    /** Build a fake Ball document with a full PreviousState snapshot */
    function makeFakeBall(ballId: string, previousBallId: string | null) {
      return {
        id: ballId,
        innings: 1,
        overNumber: 0,
        ballInOver: 1,
        ballSequence: 1,
        isLegalDelivery: true,
        isWicket: false,
        dismissal: null,
        previousState: {
          runs: 0,
          wickets: 0,
          overs: 0,
          legalBallsCount: 0,
          strikerId: 'p1',
          nonStrikerId: 'p2',
          striker: mockMatch.striker,
          nonStriker: mockMatch.nonStriker,
          bowler: mockMatch.currentBowler,
          recentBalls: [],
          previousBallId,
          battingCard: [],
          bowlingCard: [],
          extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, total: 0 },
          fallOfWickets: [],
        },
      };
    }

    it('undoDepth increments by 1 on each undo call', async () => {
      const { getLastBall } = await import('@/lib/firestore-service');
      (getLastBall as any).mockResolvedValueOnce(makeFakeBall('ball_2', 'ball_1'));

      // Give match a lastBallId so undo can run
      const matchWithBall = { ...mockMatch, lastBallId: 'ball_2' };

      expect(useScoringStore.getState().undoDepth).toBe(0);
      await useScoringStore.getState().undoLastBall('match_123', matchWithBall);
      expect(useScoringStore.getState().undoDepth).toBe(1);
    });

    it('undo is blocked when undoDepth reaches 3', async () => {
      const { undoBallWithUpdates } = await import('@/lib/firestore-service');
      // Manually set undoDepth to 3
      useScoringStore.setState({ undoDepth: 3 });

      const matchWithBall = { ...mockMatch, lastBallId: 'ball_1' };
      await useScoringStore.getState().undoLastBall('match_123', matchWithBall);

      // undoBallWithUpdates should NOT have been called
      expect(undoBallWithUpdates).not.toHaveBeenCalled();
    });

    it('undoDepth resets to 0 when a new ball is recorded', async () => {
      useScoringStore.setState({ undoDepth: 2 });

      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: mockMatch,
        innings: mockInnings,
        runsBat: 1,
        extras: { type: null, runs: 0 },
        isWicket: false,
        dismissal: null,
      });

      expect(useScoringStore.getState().undoDepth).toBe(0);
    });

    it('previousState.previousBallId is stored as the current match.lastBallId', async () => {
      const { recordBallWithUpdates } = await import('@/lib/firestore-service');
      const matchWithLastBall = { ...mockMatch, lastBallId: 'ball_existing' };

      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: matchWithLastBall,
        innings: mockInnings,
        runsBat: 0,
        extras: { type: null, runs: 0 },
        isWicket: false,
        dismissal: null,
      });

      const payload = (recordBallWithUpdates as any).mock.calls[0][0];
      expect(payload.ball.previousState.previousBallId).toBe('ball_existing');
    });
  });

  describe('retired hurt score preservation (Bug #12)', () => {
    it('retireHurt preserves stats, marks battingCard as "retired hurt", and opens new batsman modal', async () => {
      const { updateMatch, updateInnings } = await import('@/lib/firestore-service');
      const matchWithRuns: Match = {
        ...mockMatch,
        striker: {
          id: 'p1',
          name: 'Batsman 1',
          runs: 24,
          balls: 15,
          fours: 3,
          sixes: 1,
          strikeRate: 160,
        },
      };

      await useScoringStore.getState().retireHurt('match_123', matchWithRuns, 'p1', mockInnings);

      expect(updateMatch).toHaveBeenCalledWith('match_123', {
        retiredBatsmen: ['p1'],
        striker: null,
        nonStriker: mockMatch.nonStriker,
      });
      expect(updateInnings).toHaveBeenCalledWith(
        'match_123',
        1,
        expect.objectContaining({
          battingCard: [
            expect.objectContaining({
              playerId: 'p1',
              runs: 24,
              balls: 15,
              fours: 3,
              sixes: 1,
              strikeRate: 160,
              isOut: false,
              howOut: 'retired hurt',
            }),
          ],
        }),
      );
      expect(useScoringStore.getState().showNewBatsmanModal).toBe(true);
    });

    it('bringInBatsman restores a retired hurt batter with their previous runs, balls, boundaries, and SR', async () => {
      const { updateMatch, updateInnings } = await import('@/lib/firestore-service');
      const matchWithRetired: Match = {
        ...mockMatch,
        striker: null,
        retiredBatsmen: ['p1'],
      };
      const inningsWithRetired: Innings = {
        ...mockInnings,
        battingCard: [
          {
            playerId: 'p1',
            playerName: 'Batsman 1',
            runs: 24,
            balls: 15,
            fours: 3,
            sixes: 1,
            strikeRate: 160,
            isOut: false,
            howOut: 'retired hurt',
            battingPosition: 1,
          },
        ],
      };

      await useScoringStore.getState().bringInBatsman({
        matchId: 'match_123',
        match: matchWithRetired,
        innings: inningsWithRetired,
        player: { id: 'p1', name: 'Batsman 1' },
      });

      expect(updateMatch).toHaveBeenCalledWith(
        'match_123',
        expect.objectContaining({
          striker: {
            id: 'p1',
            name: 'Batsman 1',
            runs: 24,
            balls: 15,
            fours: 3,
            sixes: 1,
            strikeRate: 160,
          },
          retiredBatsmen: [],
        }),
      );
      expect(updateInnings).toHaveBeenCalledWith(
        'match_123',
        1,
        expect.objectContaining({
          battingCard: [
            expect.objectContaining({
              playerId: 'p1',
              runs: 24,
              balls: 15,
              howOut: 'not out',
              isOut: false,
            }),
          ],
        }),
      );
    });

    it('bringInBatsman adds a new batter at 0 when not previously in battingCard', async () => {
      const { updateMatch, updateInnings } = await import('@/lib/firestore-service');
      const matchWaitingBatter: Match = {
        ...mockMatch,
        nonStriker: null,
      };

      await useScoringStore.getState().bringInBatsman({
        matchId: 'match_123',
        match: matchWaitingBatter,
        innings: mockInnings,
        player: { id: 'p4', name: 'Batsman 4' },
      });

      expect(updateMatch).toHaveBeenCalledWith(
        'match_123',
        expect.objectContaining({
          nonStriker: {
            id: 'p4',
            name: 'Batsman 4',
            runs: 0,
            balls: 0,
            fours: 0,
            sixes: 0,
            strikeRate: 0,
          },
          team1: {
            name: 'Warriors',
            playerIds: ['p1', 'p2', 'p4'],
          },
        }),
      );
      expect(updateInnings).toHaveBeenCalledWith(
        'match_123',
        1,
        expect.objectContaining({
          battingCard: [
            ...mockInnings.battingCard,
            {
              playerId: 'p4',
              playerName: 'Batsman 4',
              runs: 0,
              balls: 0,
              fours: 0,
              sixes: 0,
              strikeRate: 0,
              isOut: false,
              howOut: 'not out',
              battingPosition: 2,
            },
          ],
        }),
      );
    });
  });

  describe('run out end strike placement (Phase 5 Batch 1)', () => {
    const inningsWithTwoBatters = (base: Innings): Innings => ({
      ...base,
      battingCard: [
        ...base.battingCard,
        {
          playerId: 'p2',
          playerName: 'Batsman 2',
          runs: 0,
          balls: 0,
          fours: 0,
          sixes: 0,
          strikeRate: 0,
          isOut: false,
          howOut: 'not out',
          battingPosition: 2,
        },
      ],
    });

    it('puts new batsman on strike when non-striker is run out at batting end (even with 0 runs)', async () => {
      const { recordBallWithUpdates } = await import('@/lib/firestore-service');

      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: mockMatch,
        innings: inningsWithTwoBatters(mockInnings),
        runsBat: 0,
        extras: { type: null, runs: 0 },
        isWicket: true,
        dismissal: {
          type: WicketType.RunOut,
          batsmanOutId: 'p2',
          fielderId: 'Jadeja',
          newBatsmanId: null,
          runOutEnd: 'batting',
        },
      });

      const payload = (recordBallWithUpdates as any).mock.calls[0][0];
      expect(payload.matchUpdate.striker).toBeNull();
      expect(payload.matchUpdate.nonStriker.id).toBe('p1');
      const p2Card = payload.inningsUpdate.battingCard.find((b: any) => b.playerId === 'p2');
      expect(p2Card.isOut).toBe(true);
      expect(p2Card.howOut).toBe('Run Out (Jadeja)');
    });

    it('keeps survivor on strike when striker is run out at bowling end after 1 run', async () => {
      const { recordBallWithUpdates } = await import('@/lib/firestore-service');

      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: mockMatch,
        innings: inningsWithTwoBatters(mockInnings),
        runsBat: 1,
        extras: { type: null, runs: 0 },
        isWicket: true,
        dismissal: {
          type: WicketType.RunOut,
          batsmanOutId: 'p1',
          fielderId: 'Kohli',
          newBatsmanId: null,
          runOutEnd: 'bowling',
        },
      });

      const payload = (recordBallWithUpdates as any).mock.calls[0][0];
      expect(payload.matchUpdate.striker.id).toBe('p2');
      expect(payload.matchUpdate.nonStriker).toBeNull();
      const p1Card = payload.inningsUpdate.battingCard.find((b: any) => b.playerId === 'p1');
      expect(p1Card.isOut).toBe(true);
      expect(p1Card.runs).toBe(1);
      expect(p1Card.howOut).toBe('Run Out (Kohli)');
    });

    it('marks non-striker out on battingCard even when odd runs completed before run out', async () => {
      const { recordBallWithUpdates } = await import('@/lib/firestore-service');

      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: mockMatch,
        innings: inningsWithTwoBatters(mockInnings),
        runsBat: 1,
        extras: { type: null, runs: 0 },
        isWicket: true,
        dismissal: {
          type: WicketType.RunOut,
          batsmanOutId: 'p2',
          fielderId: 'Ali',
          newBatsmanId: null,
          runOutEnd: 'bowling',
        },
      });

      const payload = (recordBallWithUpdates as any).mock.calls[0][0];
      expect(payload.matchUpdate.striker.id).toBe('p1');
      expect(payload.matchUpdate.striker.runs).toBe(1);
      expect(payload.matchUpdate.nonStriker).toBeNull();
      const p2Card = payload.inningsUpdate.battingCard.find((b: any) => b.playerId === 'p2');
      expect(p2Card.isOut).toBe(true);
      expect(p2Card.howOut).toBe('Run Out (Ali)');
    });

    it('swaps ends at end of over after placing runOutEnd', async () => {
      const { recordBallWithUpdates } = await import('@/lib/firestore-service');
      useScoringStore.setState({ currentOverBalls: 5, ballSequence: 6 });

      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: { ...mockMatch, score: { ...mockMatch.score, legalBallsCount: 5 } },
        innings: inningsWithTwoBatters(mockInnings),
        runsBat: 1,
        extras: { type: null, runs: 0 },
        isWicket: true,
        dismissal: {
          type: WicketType.RunOut,
          batsmanOutId: 'p2',
          fielderId: null,
          newBatsmanId: null,
          runOutEnd: 'batting',
        },
      });

      const payload = (recordBallWithUpdates as any).mock.calls[0][0];
      // Out at batting end on ball 6 => end-of-over swap puts survivor (p1) on strike and new batsman at non-striker
      expect(payload.matchUpdate.striker.id).toBe('p1');
      expect(payload.matchUpdate.nonStriker).toBeNull();
      expect(useScoringStore.getState().pendingNewBowler).toBe(true);
    });
  });

  describe('event-driven batting partnerships (Phase 5 Batch 2)', () => {
    it('tracks runs, extras (wide, no-ball+4, bye), and balls faced accurately with invariant', async () => {
      const { recordBallWithUpdates } = await import('@/lib/firestore-service');
      const { createPartnershipEntry } = await import('@/lib/cricket');

      let currentMatch: Match = { ...mockMatch };
      let currentInnings: Innings = {
        ...mockInnings,
        partnerships: [
          createPartnershipEntry({
            wicketNumber: 1,
            batter1: { id: 'p1', name: 'Batsman 1' },
            batter2: { id: 'p2', name: 'Batsman 2' },
            startTeamScore: 0,
          }),
        ],
      };

      const applyPayload = (callIndex: number) => {
        const payload = (recordBallWithUpdates as any).mock.calls[callIndex][0];
        currentMatch = { ...currentMatch, ...payload.matchUpdate };
        currentInnings = { ...currentInnings, ...payload.inningsUpdate };
      };

      // 1. Wide (1 run, 0 batter balls, 0 legal balls)
      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: currentMatch,
        innings: currentInnings,
        runsBat: 0,
        extras: { type: ExtraType.Wide, runs: 1 },
        isWicket: false,
        dismissal: null,
      });
      applyPayload(0);

      // 2. No-Ball + 4 off bat by p1 (5 total runs, 4 bat + 1 extra, 1 batter1Ball, 0 totalBalls)
      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: currentMatch,
        innings: currentInnings,
        runsBat: 4,
        extras: { type: ExtraType.NoBall, runs: 1 },
        isWicket: false,
        dismissal: null,
      });
      applyPayload(1);

      // 3. Bye 1 (1 extra, rotates strike to p2, 1 batter1Ball, 1 totalBall)
      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: currentMatch,
        innings: currentInnings,
        runsBat: 0,
        extras: { type: ExtraType.Bye, runs: 1 },
        isWicket: false,
        dismissal: null,
      });
      applyPayload(2);

      // 4. Legal 2 off bat by p2 (2 bat runs, 1 batter2Ball, 1 totalBall)
      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: currentMatch,
        innings: currentInnings,
        runsBat: 2,
        extras: { type: null, runs: 0 },
        isWicket: false,
        dismissal: null,
      });
      applyPayload(3);

      expect(currentInnings.partnerships).toHaveLength(1);
      const stand = currentInnings.partnerships[0];
      expect(stand.batter1Runs).toBe(4);
      expect(stand.batter2Runs).toBe(2);
      expect(stand.extras).toBe(3); // 1 wide + 1 nb + 1 bye
      expect(stand.totalRuns).toBe(9);
      expect(stand.batter1Runs + stand.batter2Runs + stand.extras).toBe(stand.totalRuns);
      expect(stand.batter1Balls).toBe(2); // nb + bye (excl. wide)
      expect(stand.batter2Balls).toBe(1);
      expect(stand.totalBalls).toBe(2); // bye + legal 2
      expect(stand.endReason).toBeNull();
    });

    it('closes partnership on wicket and starts a fresh partnership when new batter enters', async () => {
      const { recordBallWithUpdates, updateInnings } = await import('@/lib/firestore-service');
      const { createPartnershipEntry } = await import('@/lib/cricket');

      const startInnings: Innings = {
        ...mockInnings,
        partnerships: [
          {
            ...createPartnershipEntry({
              wicketNumber: 1,
              batter1: { id: 'p1', name: 'Batsman 1' },
              batter2: { id: 'p2', name: 'Batsman 2' },
              startTeamScore: 0,
            }),
            totalRuns: 18,
            batter1Runs: 10,
            batter2Runs: 7,
            extras: 1,
            batter1Balls: 5,
            batter2Balls: 5,
            totalBalls: 10,
          },
        ],
      };
      const matchAt18: Match = {
        ...mockMatch,
        score: { ...mockMatch.score, runs: 18, legalBallsCount: 10, overs: 1.4 },
      };

      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: matchAt18,
        innings: startInnings,
        runsBat: 0,
        extras: { type: null, runs: 0 },
        isWicket: true,
        dismissal: {
          type: WicketType.Bowled,
          batsmanOutId: 'p1',
          fielderId: null,
          newBatsmanId: null,
        },
      });

      const wicketPayload = (recordBallWithUpdates as any).mock.calls[0][0];
      expect(wicketPayload.inningsUpdate.partnerships[0].endReason).toBe('wicket');
      expect(wicketPayload.inningsUpdate.partnerships[0].endTeamScore).toBe(18);
      expect(wicketPayload.inningsUpdate.partnerships[0].totalBalls).toBe(11);

      // Bring in p4
      const afterWicketMatch: Match = { ...matchAt18, ...wicketPayload.matchUpdate };
      const afterWicketInnings: Innings = { ...startInnings, ...wicketPayload.inningsUpdate };

      await useScoringStore.getState().bringInBatsman({
        matchId: 'match_123',
        match: afterWicketMatch,
        innings: afterWicketInnings,
        player: { id: 'p4', name: 'Batsman 4' },
      });

      expect(updateInnings).toHaveBeenCalledWith(
        'match_123',
        1,
        expect.objectContaining({
          partnerships: expect.arrayContaining([
            expect.objectContaining({ wicketNumber: 1, endReason: 'wicket', endTeamScore: 18 }),
            expect.objectContaining({
              wicketNumber: 2,
              batter1Id: 'p4',
              batter2Id: 'p2',
              totalRuns: 0,
              totalBalls: 0,
              startTeamScore: 18,
              endReason: null,
            }),
          ]),
        }),
      );
    });

    it('closes stand on retireHurt and creates a brand-new stand when retired batter returns with same partner', async () => {
      const { updateInnings, recordBallWithUpdates } = await import('@/lib/firestore-service');
      const { createPartnershipEntry } = await import('@/lib/cricket');

      const stand1 = {
        ...createPartnershipEntry({
          wicketNumber: 1,
          batter1: { id: 'p1', name: 'Batsman 1' },
          batter2: { id: 'p2', name: 'Batsman 2' },
          startTeamScore: 0,
        }),
        totalRuns: 30,
        batter1Runs: 20,
        batter2Runs: 10,
        totalBalls: 18,
        batter1Balls: 10,
        batter2Balls: 8,
      };
      const match1: Match = {
        ...mockMatch,
        score: { ...mockMatch.score, runs: 30, legalBallsCount: 18, overs: 3.0 },
        striker: { id: 'p1', name: 'Batsman 1', runs: 20, balls: 10, fours: 2, sixes: 1, strikeRate: 200 },
        nonStriker: { id: 'p2', name: 'Batsman 2', runs: 10, balls: 8, fours: 1, sixes: 0, strikeRate: 125 },
      };
      const inn1: Innings = {
        ...mockInnings,
        totalRuns: 30,
        partnerships: [stand1],
      };

      // 1. p1 retires hurt
      await useScoringStore.getState().retireHurt('match_123', match1, 'p1', inn1);
      const retireInningsCall = (updateInnings as any).mock.calls[0][2];
      expect(retireInningsCall.partnerships).toHaveLength(1);
      expect(retireInningsCall.partnerships[0].endReason).toBe('retired_hurt');
      expect(retireInningsCall.partnerships[0].endTeamScore).toBe(30);

      // 2. p4 replaces p1, starting stand #2
      const match2: Match = { ...match1, striker: null, retiredBatsmen: ['p1'] };
      const inn2: Innings = { ...inn1, ...retireInningsCall };
      await useScoringStore.getState().bringInBatsman({
        matchId: 'match_123',
        match: match2,
        innings: inn2,
        player: { id: 'p4', name: 'Batsman 4' },
      });
      const bringP4Call = (updateInnings as any).mock.calls[1][2];
      expect(bringP4Call.partnerships).toHaveLength(2);
      expect(bringP4Call.partnerships[1]).toEqual(
        expect.objectContaining({
          wicketNumber: 1,
          batter1Id: 'p4',
          batter2Id: 'p2',
          totalRuns: 0,
          totalBalls: 0,
          startTeamScore: 30,
          endReason: null,
        }),
      );

      // 3. p4 gets out on ball 19 (team score 30)
      const match3: Match = {
        ...match2,
        retiredBatsmen: ['p1'],
        striker: { id: 'p4', name: 'Batsman 4', runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0 },
      };
      const inn3: Innings = { ...inn2, ...bringP4Call };
      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: match3,
        innings: inn3,
        runsBat: 0,
        extras: { type: null, runs: 0 },
        isWicket: true,
        dismissal: { type: WicketType.Bowled, batsmanOutId: 'p4', fielderId: null, newBatsmanId: null },
      });
      const wicketPayload = (recordBallWithUpdates as any).mock.calls[0][0];

      // 4. p1 returns to pair with p2 again — must create a brand-new 3rd partnership entry at 0/0!
      const match4: Match = { ...match3, ...wicketPayload.matchUpdate };
      const inn4: Innings = { ...inn3, ...wicketPayload.inningsUpdate };
      await useScoringStore.getState().bringInBatsman({
        matchId: 'match_123',
        match: match4,
        innings: inn4,
        player: { id: 'p1', name: 'Batsman 1' },
      });

      const returnP1Call = (updateInnings as any).mock.calls[2][2];
      expect(returnP1Call.partnerships).toHaveLength(3);
      expect(returnP1Call.partnerships[0].totalRuns).toBe(30); // original stand untouched
      expect(returnP1Call.partnerships[2]).toEqual(
        expect.objectContaining({
          wicketNumber: 2,
          batter1Id: 'p1',
          batter2Id: 'p2',
          totalRuns: 0,
          batter1Runs: 0,
          batter2Runs: 0,
          extras: 0,
          batter1Balls: 0,
          batter2Balls: 0,
          totalBalls: 0,
          startTeamScore: 30,
          endReason: null,
        }),
      );
    });

    it('closes active partnership with innings_end when overs finish and restores on undo', async () => {
      const { recordBallWithUpdates, getLastBall, undoBallWithUpdates } = await import('@/lib/firestore-service');
      const { createPartnershipEntry } = await import('@/lib/cricket');

      const oneOverMatch: Match = {
        ...mockMatch,
        settings: { ...mockMatch.settings, totalOvers: 1 },
        score: { ...mockMatch.score, runs: 10, legalBallsCount: 5, overs: 0.5 },
      };
      const initialStand = {
        ...createPartnershipEntry({
          wicketNumber: 1,
          batter1: { id: 'p1', name: 'Batsman 1' },
          batter2: { id: 'p2', name: 'Batsman 2' },
          startTeamScore: 0,
        }),
        totalRuns: 10,
        batter1Runs: 10,
        totalBalls: 5,
        batter1Balls: 5,
      };
      const inn: Innings = {
        ...mockInnings,
        totalRuns: 10,
        totalLegalBalls: 5,
        partnerships: [initialStand],
      };

      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: oneOverMatch,
        innings: inn,
        runsBat: 4,
        extras: { type: null, runs: 0 },
        isWicket: false,
        dismissal: null,
      });

      const payload = (recordBallWithUpdates as any).mock.calls[0][0];
      expect(payload.inningsUpdate.partnerships[0].endReason).toBe('innings_end');
      expect(payload.inningsUpdate.partnerships[0].endTeamScore).toBe(14);
      expect(payload.ball.previousState.partnerships[0].endReason).toBeNull();
      expect(payload.ball.previousState.partnerships[0].totalRuns).toBe(10);

      // Undo restores partnerships back to active (endReason: null, totalRuns: 10)
      (getLastBall as any).mockResolvedValueOnce(payload.ball);
      await useScoringStore.getState().undoLastBall('match_123', {
        ...oneOverMatch,
        lastBallId: payload.ball.id,
      });
      expect(undoBallWithUpdates).toHaveBeenCalledWith(
        'match_123',
        payload.ball.id,
        1,
        expect.any(Object),
        expect.objectContaining({
          partnerships: [expect.objectContaining({ totalRuns: 10, endReason: null, endTeamScore: null })],
        }),
      );
    });
  });

  describe('rapid consecutive taps & race condition fix (Phase 5 Batch 3)', () => {
    it('processes 6 rapid concurrent taps sequentially without losing balls or corrupting over progression', async () => {
      const { recordBallWithUpdates } = await import('@/lib/firestore-service');
      (recordBallWithUpdates as any).mockImplementation(
        () => new Promise((resolve) => setTimeout(resolve, 10)),
      );

      const store = useScoringStore.getState();
      const runsBurst = [1, 4, 0, 6, 2, 1]; // 14 runs, 6 legal balls

      // Fire all 6 taps in the exact same tick with the SAME stale mockMatch/mockInnings
      await Promise.all(
        runsBurst.map((runsBat) =>
          store.recordBall({
            matchId: 'match_123',
            match: mockMatch,
            innings: mockInnings,
            runsBat,
            extras: { type: null, runs: 0 },
            isWicket: false,
            dismissal: null,
          }),
        ),
      );

      expect(recordBallWithUpdates).toHaveBeenCalledTimes(6);

      const payloads = (recordBallWithUpdates as any).mock.calls.map((c: any) => c[0]);
      expect(payloads.map((p: any) => p.ball.id)).toEqual([
        'inn1_b001',
        'inn1_b002',
        'inn1_b003',
        'inn1_b004',
        'inn1_b005',
        'inn1_b006',
      ]);
      expect(payloads.map((p: any) => p.ball.ballInOver)).toEqual([1, 2, 3, 4, 5, 6]);
      expect(payloads.every((p: any) => p.ball.overNumber === 0)).toBe(true);

      // Verify chain links and final score after 6th ball
      expect(payloads[1].ball.previousState.previousBallId).toBe('inn1_b001');
      expect(payloads[5].ball.previousState.previousBallId).toBe('inn1_b005');
      expect(payloads[5].matchUpdate.score.runs).toBe(14);
      expect(payloads[5].matchUpdate.score.legalBallsCount).toBe(6);
      expect(payloads[5].matchUpdate.score.overs).toBe(1.0);
      expect(payloads[5].matchUpdate.currentBowler.overs).toBe(1.0);
      expect(useScoringStore.getState().showNewBowlerModal).toBe(true);
      expect(useScoringStore.getState().currentOverBalls).toBe(0);
    });

    it('blocks a 7th rapid tap in the same burst once the 6-ball over completes', async () => {
      const { recordBallWithUpdates } = await import('@/lib/firestore-service');
      (recordBallWithUpdates as any).mockImplementation(
        () => new Promise((resolve) => setTimeout(resolve, 5)),
      );

      const store = useScoringStore.getState();
      const sevenTaps = [0, 1, 0, 2, 0, 1, 6];

      await Promise.all(
        sevenTaps.map((runsBat) =>
          store.recordBall({
            matchId: 'match_123',
            match: mockMatch,
            innings: mockInnings,
            runsBat,
            extras: { type: null, runs: 0 },
            isWicket: false,
            dismissal: null,
          }),
        ),
      );

      expect(recordBallWithUpdates).toHaveBeenCalledTimes(6);
      const lastPayload = (recordBallWithUpdates as any).mock.calls[5][0];
      expect(lastPayload.matchUpdate.score.runs).toBe(4);
      expect(lastPayload.matchUpdate.score.legalBallsCount).toBe(6);
      expect(useScoringStore.getState().showNewBowlerModal).toBe(true);
    });

    it('handles mixed rapid taps (wide, no-ball+4, runs, wicket) and halts trailing tap after wicket', async () => {
      const { recordBallWithUpdates } = await import('@/lib/firestore-service');
      (recordBallWithUpdates as any).mockImplementation(
        () => new Promise((resolve) => setTimeout(resolve, 5)),
      );

      const store = useScoringStore.getState();
      await Promise.all([
        // 1. Wide (1 run, 0 legal balls)
        store.recordBall({
          matchId: 'match_123',
          match: mockMatch,
          innings: mockInnings,
          runsBat: 0,
          extras: { type: ExtraType.Wide, runs: 1 },
          isWicket: false,
          dismissal: null,
        }),
        // 2. NoBall + 4 (5 runs, 0 legal balls)
        store.recordBall({
          matchId: 'match_123',
          match: mockMatch,
          innings: mockInnings,
          runsBat: 4,
          extras: { type: ExtraType.NoBall, runs: 1 },
          isWicket: false,
          dismissal: null,
        }),
        // 3. 1 run (1 legal ball, rotates strike to p2)
        store.recordBall({
          matchId: 'match_123',
          match: mockMatch,
          innings: mockInnings,
          runsBat: 1,
          extras: { type: null, runs: 0 },
          isWicket: false,
          dismissal: null,
        }),
        // 4. Wicket of p2? Bowled p2 (since strike rotated to p2!)
        store.recordBall({
          matchId: 'match_123',
          match: mockMatch,
          innings: mockInnings,
          runsBat: 0,
          extras: { type: null, runs: 0 },
          isWicket: true,
          dismissal: {
            type: WicketType.Bowled,
            batsmanOutId: 'p2',
            fielderId: null,
            newBatsmanId: null,
          },
        }),
        // 5. Trailing tap in same burst after wicket — must be ignored
        store.recordBall({
          matchId: 'match_123',
          match: mockMatch,
          innings: mockInnings,
          runsBat: 6,
          extras: { type: null, runs: 0 },
          isWicket: false,
          dismissal: null,
        }),
      ]);

      expect(recordBallWithUpdates).toHaveBeenCalledTimes(4);
      const lastPayload = (recordBallWithUpdates as any).mock.calls[3][0];
      expect(lastPayload.matchUpdate.score.runs).toBe(7); // 1 + 5 + 1 + 0
      expect(lastPayload.matchUpdate.score.legalBallsCount).toBe(2);
      expect(lastPayload.matchUpdate.score.wickets).toBe(1);
      expect(useScoringStore.getState().showNewBatsmanModal).toBe(true);
    });

    it('completes over at 6th legal ball after resume via syncBallSequence even when currentOverBalls started at 0', async () => {
      const { getInningsBalls, recordBallWithUpdates } = await import('@/lib/firestore-service');
      (getInningsBalls as any).mockResolvedValueOnce([
        { ballSequence: 1 },
        { ballSequence: 2 },
        { ballSequence: 3 },
        { ballSequence: 4 },
      ]);

      await useScoringStore.getState().syncBallSequence('match_123', 1, 4);
      expect(useScoringStore.getState().ballSequence).toBe(5);
      expect(useScoringStore.getState().currentOverBalls).toBe(4);

      const resumedMatch: Match = {
        ...mockMatch,
        score: { ...mockMatch.score, legalBallsCount: 4, overs: 0.4 },
      };

      // Bowl 2 rapid legal balls -> completes 6-ball over cleanly with inn1_b005 & inn1_b006
      await Promise.all([
        useScoringStore.getState().recordBall({
          matchId: 'match_123',
          match: resumedMatch,
          innings: mockInnings,
          runsBat: 1,
          extras: { type: null, runs: 0 },
          isWicket: false,
          dismissal: null,
        }),
        useScoringStore.getState().recordBall({
          matchId: 'match_123',
          match: resumedMatch,
          innings: mockInnings,
          runsBat: 2,
          extras: { type: null, runs: 0 },
          isWicket: false,
          dismissal: null,
        }),
      ]);

      const payloads = (recordBallWithUpdates as any).mock.calls.map((c: any) => c[0]);
      expect(payloads.map((p: any) => p.ball.id)).toEqual(['inn1_b005', 'inn1_b006']);
      expect(payloads[1].matchUpdate.score.legalBallsCount).toBe(6);
      expect(useScoringStore.getState().showNewBowlerModal).toBe(true);
    });

    it('serializes recordBall followed immediately by undoLastBall in the same burst', async () => {
      const { recordBallWithUpdates, getLastBall, undoBallWithUpdates } = await import('@/lib/firestore-service');
      let savedBall: any = null;
      (recordBallWithUpdates as any).mockImplementation(async (payload: any) => {
        savedBall = payload.ball;
      });
      (getLastBall as any).mockImplementation(async (_mId: string, ballId: string) =>
        savedBall?.id === ballId ? savedBall : null,
      );

      await Promise.all([
        useScoringStore.getState().recordBall({
          matchId: 'match_123',
          match: mockMatch,
          innings: mockInnings,
          runsBat: 4,
          extras: { type: null, runs: 0 },
          isWicket: false,
          dismissal: null,
        }),
        useScoringStore.getState().undoLastBall('match_123', mockMatch),
      ]);

      expect(recordBallWithUpdates).toHaveBeenCalledTimes(1);
      expect(undoBallWithUpdates).toHaveBeenCalledTimes(1);
      expect(undoBallWithUpdates).toHaveBeenCalledWith(
        'match_123',
        'inn1_b001',
        1,
        expect.objectContaining({
          score: expect.objectContaining({ runs: 0, legalBallsCount: 0 }),
        }),
        expect.any(Object),
      );
    });
  });

  // ─── Innings 2 Transition & Match Completion (Phase 6 Batch 1) ─────────────

  describe('Innings 2 transition & Match Completion (Phase 6 Batch 1)', () => {
    it('sets MatchStatus.InningsBreak and completes innings when Innings 1 exhausts all overs', async () => {
      const { recordBallWithUpdates } = await import('@/lib/firestore-service');
      let capturedPayload: any = null;
      (recordBallWithUpdates as any).mockImplementationOnce(async (payload: any) => {
        capturedPayload = payload;
      });

      mockMatch.settings.totalOvers = 2; // 12 legal balls
      mockMatch.score = {
        runs: 20,
        wickets: 1,
        overs: 1.5,
        legalBallsCount: 11,
        currentRunRate: 10.91,
        requiredRunRate: null,
        target: null,
      };
      mockMatch.currentBowler!.overs = 1.5;
      mockMatch.recentBalls = [
        { ballId: 'inn1_b007', display: '1', isWicket: false, isBoundary: false, isExtra: false },
        { ballId: 'inn1_b008', display: '0', isWicket: false, isBoundary: false, isExtra: false },
        { ballId: 'inn1_b009', display: '2', isWicket: false, isBoundary: false, isExtra: false },
        { ballId: 'inn1_b010', display: '0', isWicket: false, isBoundary: false, isExtra: false },
        { ballId: 'inn1_b011', display: '1', isWicket: false, isBoundary: false, isExtra: false },
      ];

      mockInnings.totalRuns = 20;
      mockInnings.totalWickets = 1;
      mockInnings.totalOvers = 1.5;
      mockInnings.totalLegalBalls = 11;
      mockInnings.partnerships = [
        {
          wicketNumber: 2,
          batter1Id: 'p1',
          batter1Name: 'Batsman 1',
          batter2Id: 'p2',
          batter2Name: 'Batsman 2',
          totalRuns: 10,
          batter1Runs: 6,
          batter2Runs: 4,
          extras: 0,
          batter1Balls: 3,
          batter2Balls: 2,
          totalBalls: 5,
          startTeamScore: 10,
          endTeamScore: null,
          endReason: null,
        },
      ];

      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: mockMatch,
        innings: mockInnings,
        runsBat: 1,
        extras: { type: null, runs: 0 },
        isWicket: false,
        dismissal: null,
      });

      expect(capturedPayload.matchUpdate.status).toBe(MatchStatus.InningsBreak);
      expect(capturedPayload.matchUpdate.score.legalBallsCount).toBe(12);
      expect(capturedPayload.matchUpdate.score.requiredRunRate).toBeNull();
      expect(capturedPayload.inningsUpdate.status).toBe(InningsStatus.Completed);
      expect(capturedPayload.inningsUpdate.partnerships[0]).toEqual(
        expect.objectContaining({
          endReason: 'innings_end',
          endTeamScore: 21,
        }),
      );
      expect(useScoringStore.getState().showNewBatsmanModal).toBe(false);
      expect(useScoringStore.getState().showNewBowlerModal).toBe(false);
      expect(useScoringStore.getState().pendingNewBowler).toBe(false);
    });

    it('sets MatchStatus.InningsBreak without opening batsman modal when Innings 1 ends all-out', async () => {
      const { recordBallWithUpdates } = await import('@/lib/firestore-service');
      let capturedPayload: any = null;
      (recordBallWithUpdates as any).mockImplementationOnce(async (payload: any) => {
        capturedPayload = payload;
      });

      mockMatch.settings.playersPerSide = 3; // max 2 wickets
      mockMatch.score.wickets = 1;
      mockMatch.score.legalBallsCount = 3;
      mockMatch.score.overs = 0.3;
      mockInnings.totalWickets = 1;
      mockInnings.totalLegalBalls = 3;
      mockInnings.totalOvers = 0.3;
      mockInnings.partnerships = [
        {
          wicketNumber: 2,
          batter1Id: 'p1',
          batter1Name: 'Batsman 1',
          batter2Id: 'p2',
          batter2Name: 'Batsman 2',
          totalRuns: 5,
          batter1Runs: 3,
          batter2Runs: 2,
          extras: 0,
          batter1Balls: 2,
          batter2Balls: 1,
          totalBalls: 3,
          startTeamScore: 5,
          endTeamScore: null,
          endReason: null,
        },
      ];

      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: mockMatch,
        innings: mockInnings,
        runsBat: 0,
        extras: { type: null, runs: 0 },
        isWicket: true,
        dismissal: {
          type: WicketType.Bowled,
          batsmanOutId: 'p1',
          fielderId: null,
          newBatsmanId: null,
        },
      });

      expect(capturedPayload.matchUpdate.status).toBe(MatchStatus.InningsBreak);
      expect(capturedPayload.inningsUpdate.status).toBe(InningsStatus.Completed);
      expect(capturedPayload.inningsUpdate.partnerships[0]).toEqual(
        expect.objectContaining({
          endReason: 'wicket',
        }),
      );
      expect(useScoringStore.getState().showNewBatsmanModal).toBe(false);
      expect(useScoringStore.getState().showNewBowlerModal).toBe(false);
    });

    it('reopens Innings 1 play when undoLastBall is called during MatchStatus.InningsBreak', async () => {
      const { recordBallWithUpdates, getLastBall, undoBallWithUpdates } = await import('@/lib/firestore-service');
      let savedPayload: any = null;
      (recordBallWithUpdates as any).mockImplementationOnce(async (payload: any) => {
        savedPayload = payload;
      });

      mockMatch.settings.totalOvers = 1; // 6 legal balls
      mockMatch.score.legalBallsCount = 5;
      mockMatch.score.overs = 0.5;
      mockMatch.score.runs = 10;
      mockInnings.totalRuns = 10;
      mockInnings.totalLegalBalls = 5;
      mockInnings.totalOvers = 0.5;
      useScoringStore.setState({ ballSequence: 6, currentOverBalls: 5 });

      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: mockMatch,
        innings: mockInnings,
        runsBat: 2,
        extras: { type: null, runs: 0 },
        isWicket: false,
        dismissal: null,
      });

      expect(savedPayload.matchUpdate.status).toBe(MatchStatus.InningsBreak);

      (getLastBall as any).mockResolvedValueOnce(savedPayload.ball);
      const breakMatch: Match = { ...mockMatch, ...savedPayload.matchUpdate };

      await useScoringStore.getState().undoLastBall('match_123', breakMatch);

      expect(undoBallWithUpdates).toHaveBeenCalledWith(
        'match_123',
        'inn1_b006',
        1,
        expect.objectContaining({
          status: MatchStatus.Live,
          result: null,
          score: expect.objectContaining({
            runs: 10,
            legalBallsCount: 5,
            requiredRunRate: null,
          }),
        }),
        expect.objectContaining({
          status: InningsStatus.InProgress,
          totalLegalBalls: 5,
        }),
      );
    });

    it('startSecondInnings creates innings 2, swaps batting/bowling teams, sets target & resets queues/state', async () => {
      const { createInnings, updateMatch } = await import('@/lib/firestore-service');

      const breakMatch: Match = {
        ...mockMatch,
        status: MatchStatus.InningsBreak,
        currentInnings: 1,
        settings: { ...mockMatch.settings, totalOvers: 5 },
        retiredBatsmen: ['p2'],
        recentBalls: [
          { ballId: 'inn1_b029', display: '1', isWicket: false, isBoundary: false, isExtra: false },
          { ballId: 'inn1_b030', display: '4', isWicket: false, isBoundary: true, isExtra: false },
        ],
        lastBallId: 'inn1_b030',
      };
      const inn1: Innings = {
        ...mockInnings,
        inningsNumber: 1,
        battingTeam: 'team2',
        bowlingTeam: 'team1',
        totalRuns: 45,
        totalWickets: 3,
        totalOvers: 5,
        totalLegalBalls: 30,
        status: InningsStatus.Completed,
      };

      useMatchStore.setState({ match: breakMatch, innings1: inn1, currentInnings: inn1 });
      useScoringStore.setState({
        ballSequence: 31,
        currentOverBalls: 4,
        undoDepth: 2,
        showNewBowlerModal: true,
        pendingNewBowler: true,
      });

      await useScoringStore.getState().startSecondInnings('match_123', breakMatch, inn1);

      expect(createInnings).toHaveBeenCalledWith('match_123', 2, 'team1', 'team2');
      expect(updateMatch).toHaveBeenCalledWith(
        'match_123',
        expect.objectContaining({
          status: MatchStatus.Setup,
          currentInnings: 2,
          score: {
            runs: 0,
            wickets: 0,
            overs: 0,
            legalBallsCount: 0,
            currentRunRate: 0,
            requiredRunRate: 9.2,
            target: 46,
          },
          striker: null,
          nonStriker: null,
          currentBowler: null,
          recentBalls: [],
          lastBallId: null,
          retiredBatsmen: [],
          result: null,
        }),
      );

      expect(useScoringStore.getState().ballSequence).toBe(1);
      expect(useScoringStore.getState().currentOverBalls).toBe(0);
      expect(useScoringStore.getState().undoDepth).toBe(0);
      expect(useScoringStore.getState().showNewBowlerModal).toBe(false);
      expect(useScoringStore.getState().pendingNewBowler).toBe(false);
      expect(useMatchStore.getState().match?.currentInnings).toBe(2);
      expect(useMatchStore.getState().currentInnings?.inningsNumber).toBe(2);
      expect(useMatchStore.getState().currentInnings?.battingTeam).toBe('team1');
    });

    it('completes match mid-over with wicket margin when Innings 2 reaches target', async () => {
      const { recordBallWithUpdates } = await import('@/lib/firestore-service');
      let capturedPayload: any = null;
      (recordBallWithUpdates as any).mockImplementationOnce(async (payload: any) => {
        capturedPayload = payload;
      });

      const inn1: Innings = {
        ...mockInnings,
        inningsNumber: 1,
        battingTeam: 'team1',
        bowlingTeam: 'team2',
        totalRuns: 80,
        totalWickets: 4,
        totalOvers: 10,
        totalLegalBalls: 60,
        status: InningsStatus.Completed,
      };

      mockMatch.currentInnings = 2;
      mockMatch.settings.playersPerSide = 6; // max 5 wickets -> 5 - 2 = 3 wickets left
      mockMatch.toss = { winnerTeam: 'team1', decision: TossDecision.Bat };
      mockMatch.score = {
        runs: 78,
        wickets: 2,
        overs: 6.2,
        legalBallsCount: 38,
        currentRunRate: 12.32,
        requiredRunRate: 0.82,
        target: 81,
      };
      mockMatch.striker = {
        id: 'p3',
        name: 'Titans Opener',
        runs: 30,
        balls: 20,
        fours: 3,
        sixes: 1,
        strikeRate: 150,
      };
      mockMatch.nonStriker = {
        id: 'p4',
        name: 'Titans Partner',
        runs: 25,
        balls: 18,
        fours: 2,
        sixes: 0,
        strikeRate: 138.89,
      };
      mockMatch.currentBowler = {
        id: 'p1',
        name: 'Warriors Bowler',
        overs: 2.2,
        maidens: 0,
        runsConceded: 20,
        wickets: 1,
        economyRate: 8.57,
      };

      const inn2: Innings = {
        ...mockInnings,
        inningsNumber: 2,
        battingTeam: 'team2',
        bowlingTeam: 'team1',
        totalRuns: 78,
        totalWickets: 2,
        totalOvers: 6.2,
        totalLegalBalls: 38,
        battingCard: [
          {
            playerId: 'p3',
            playerName: 'Titans Opener',
            runs: 30,
            balls: 20,
            fours: 3,
            sixes: 1,
            strikeRate: 150,
            isOut: false,
            howOut: 'not out',
            battingPosition: 3,
          },
        ],
        bowlingCard: [
          {
            playerId: 'p1',
            playerName: 'Warriors Bowler',
            overs: 2.2,
            maidens: 0,
            runsConceded: 20,
            wickets: 1,
            economyRate: 8.57,
          },
        ],
        partnerships: [
          {
            wicketNumber: 3,
            batter1Id: 'p3',
            batter1Name: 'Titans Opener',
            batter2Id: 'p4',
            batter2Name: 'Titans Partner',
            totalRuns: 30,
            batter1Runs: 18,
            batter2Runs: 12,
            extras: 0,
            batter1Balls: 10,
            batter2Balls: 8,
            totalBalls: 18,
            startTeamScore: 48,
            endTeamScore: null,
            endReason: null,
          },
        ],
      };

      useMatchStore.setState({ match: mockMatch, innings1: inn1, innings2: inn2, currentInnings: inn2 });

      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: mockMatch,
        innings: inn2,
        runsBat: 4,
        extras: { type: null, runs: 0 },
        isWicket: false,
        dismissal: null,
      });

      expect(capturedPayload.inningsUpdate.status).toBe(InningsStatus.Completed);
      expect(capturedPayload.inningsUpdate.partnerships[0]).toEqual(
        expect.objectContaining({
          endReason: 'innings_end',
          endTeamScore: 82,
        }),
      );
      expect(capturedPayload.matchUpdate.status).toBe(MatchStatus.Completed);
      expect(capturedPayload.matchUpdate.score.requiredRunRate).toBeNull();
      expect(capturedPayload.matchUpdate.result).toEqual({
        winner: 'team2',
        margin: '3 wickets',
        resultText: 'Titans won by 3 wickets',
      });
    });

    it('completes match with runs margin (skip-toss team2 batted first) and tie via getInnings fallback', async () => {
      const { recordBallWithUpdates, getInnings } = await import('@/lib/firestore-service');
      const capturedPayloads: any[] = [];
      (recordBallWithUpdates as any).mockImplementation(async (payload: any) => {
        capturedPayloads.push(payload);
      });

      const inn1Stored: Innings = {
        ...mockInnings,
        inningsNumber: 1,
        battingTeam: 'team2',
        bowlingTeam: 'team1',
        totalRuns: 50,
        totalWickets: 4,
        totalOvers: 2,
        totalLegalBalls: 12,
        status: InningsStatus.Completed,
      };
      (getInnings as any).mockResolvedValue(inn1Stored);

      // Defending win: team2 batted first (50), team1 reaches 47 on final ball (overs exhausted)
      mockMatch.toss = null;
      mockMatch.currentInnings = 2;
      mockMatch.settings.totalOvers = 2; // 12 balls
      mockMatch.score = {
        runs: 45,
        wickets: 2,
        overs: 1.5,
        legalBallsCount: 11,
        currentRunRate: 24.55,
        requiredRunRate: 36,
        target: 51,
      };
      mockMatch.currentBowler!.overs = 1.5;

      const inn2Defend: Innings = {
        ...mockInnings,
        inningsNumber: 2,
        battingTeam: 'team1',
        bowlingTeam: 'team2',
        totalRuns: 45,
        totalWickets: 2,
        totalOvers: 1.5,
        totalLegalBalls: 11,
        partnerships: [],
      };

      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: mockMatch,
        innings: inn2Defend,
        runsBat: 2,
        extras: { type: null, runs: 0 },
        isWicket: false,
        dismissal: null,
      });

      expect(getInnings).toHaveBeenCalledWith('match_123', 1);
      expect(capturedPayloads[0].matchUpdate.status).toBe(MatchStatus.Completed);
      expect(capturedPayloads[0].matchUpdate.result).toEqual({
        winner: 'team2',
        margin: '3 runs',
        resultText: 'Titans won by 3 runs',
      });

      // Reset store sequence and verify tie on final ball (50 vs 50)
      useScoringStore.getState().reset();
      mockMatch.score.runs = 49;
      inn2Defend.totalRuns = 49;

      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: mockMatch,
        innings: inn2Defend,
        runsBat: 1,
        extras: { type: null, runs: 0 },
        isWicket: false,
        dismissal: null,
      });

      expect(capturedPayloads[1].matchUpdate.status).toBe(MatchStatus.Completed);
      expect(capturedPayloads[1].matchUpdate.result).toEqual({
        winner: 'tie',
        margin: '0',
        resultText: 'Match tied',
      });
    });

    it('reopens MatchStatus.Completed and clears result when undoLastBall undoes the winning ball', async () => {
      const { recordBallWithUpdates, getLastBall, undoBallWithUpdates } = await import('@/lib/firestore-service');
      let savedPayload: any = null;
      (recordBallWithUpdates as any).mockImplementationOnce(async (payload: any) => {
        savedPayload = payload;
      });

      const inn1: Innings = {
        ...mockInnings,
        inningsNumber: 1,
        battingTeam: 'team1',
        bowlingTeam: 'team2',
        totalRuns: 50,
        totalWickets: 5,
        totalOvers: 5,
        totalLegalBalls: 30,
        status: InningsStatus.Completed,
      };
      useMatchStore.setState({ innings1: inn1 });

      mockMatch.currentInnings = 2;
      mockMatch.settings.totalOvers = 5; // 30 balls
      mockMatch.toss = { winnerTeam: 'team1', decision: TossDecision.Bat };
      mockMatch.score = {
        runs: 48,
        wickets: 1,
        overs: 1.5,
        legalBallsCount: 11,
        currentRunRate: 26.18,
        requiredRunRate: 0.95,
        target: 51,
      };

      const inn2: Innings = {
        ...mockInnings,
        inningsNumber: 2,
        battingTeam: 'team2',
        bowlingTeam: 'team1',
        totalRuns: 48,
        totalWickets: 1,
        totalOvers: 1.5,
        totalLegalBalls: 11,
        partnerships: [],
      };
      useScoringStore.setState({ ballSequence: 12, currentOverBalls: 5 });

      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: mockMatch,
        innings: inn2,
        runsBat: 4,
        extras: { type: null, runs: 0 },
        isWicket: false,
        dismissal: null,
      });

      expect(savedPayload.matchUpdate.status).toBe(MatchStatus.Completed);
      expect(savedPayload.matchUpdate.result).not.toBeNull();

      (getLastBall as any).mockResolvedValueOnce(savedPayload.ball);
      const completedMatch: Match = { ...mockMatch, ...savedPayload.matchUpdate };

      await useScoringStore.getState().undoLastBall('match_123', completedMatch);

      expect(undoBallWithUpdates).toHaveBeenCalledWith(
        'match_123',
        'inn2_b012',
        2,
        expect.objectContaining({
          status: MatchStatus.Live,
          result: null,
          score: expect.objectContaining({
            runs: 48,
            legalBallsCount: 11,
            requiredRunRate: 0.95,
          }),
        }),
        expect.objectContaining({
          status: InningsStatus.InProgress,
          totalRuns: 48,
          totalLegalBalls: 11,
        }),
      );
    });
  });

  // ─── Phase 7 Batch 1: Dismissal Wording & Duplicate Batsman Protection ─────

  describe('Phase 7 Batch 1 — Caught & Bowled + Duplicate Batsman Guards', () => {
    it('formats caught dismissal as "c & b BowlerName" when fielder matches current bowler (case/space-insensitive)', async () => {
      const { recordBallWithUpdates } = await import('@/lib/firestore-service');

      await useScoringStore.getState().recordBall({
        matchId: 'match_123',
        match: mockMatch,
        innings: mockInnings,
        runsBat: 0,
        extras: { type: null, runs: 0 },
        isWicket: true,
        dismissal: {
          type: WicketType.Caught,
          batsmanOutId: 'p1',
          fielderId: '  bowler 1 ',
          newBatsmanId: null,
        },
      });

      const payload = (recordBallWithUpdates as any).mock.calls[0][0];
      const strikerCard = payload.inningsUpdate.battingCard.find((b: any) => b.playerId === 'p1');
      expect(strikerCard.howOut).toBe('c & b Bowler 1');
    });

    it('blocks bringInBatsman from overwriting dismissed, active, or cross-innings regular batters', async () => {
      const { updateMatch, updateInnings, getInnings } = await import('@/lib/firestore-service');

      // 1) Already dismissed in current innings (matched by name case-insensitively)
      const innWithOut: Innings = {
        ...mockInnings,
        battingCard: [
          {
            playerId: 'p_john',
            playerName: 'John',
            runs: 42,
            balls: 29,
            fours: 4,
            sixes: 1,
            strikeRate: 144.83,
            isOut: true,
            howOut: 'b Stark',
            battingPosition: 1,
          },
        ],
      };
      const waitingMatch: Match = { ...mockMatch, striker: null };

      await expect(
        useScoringStore.getState().bringInBatsman({
          matchId: 'match_123',
          match: waitingMatch,
          innings: innWithOut,
          player: { id: 'p_john', name: ' john ' },
        }),
      ).rejects.toThrow('This batsman has already batted in this match.');

      // 2) Already active at non-striker end
      await expect(
        useScoringStore.getState().bringInBatsman({
          matchId: 'match_123',
          match: waitingMatch,
          innings: innWithOut,
          player: { id: 'p2_alias', name: 'BATSMAN 2' },
        }),
      ).rejects.toThrow('This batsman has already batted in this match.');

      // 3) Batted in Innings 1 while entering in regular Innings 2
      (getInnings as any).mockResolvedValueOnce(innWithOut);
      const inn2Match: Match = {
        ...mockMatch,
        currentInnings: 2,
        striker: null,
        nonStriker: { id: 'p4', name: 'Titan 2', runs: 5, balls: 4, fours: 1, sixes: 0, strikeRate: 125 },
      };
      const inn2: Innings = {
        ...mockInnings,
        inningsNumber: 2,
        battingTeam: 'team2',
        bowlingTeam: 'team1',
        battingCard: [],
      };

      await expect(
        useScoringStore.getState().bringInBatsman({
          matchId: 'match_123',
          match: inn2Match,
          innings: inn2,
          player: { id: 'p_john_copy', name: 'John' },
        }),
      ).rejects.toThrow('This batsman has already batted in this match.');

      expect(updateMatch).not.toHaveBeenCalled();
      expect(updateInnings).not.toHaveBeenCalled();
    });
  });
});
