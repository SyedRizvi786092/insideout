import { create } from 'zustand';
import {
  Match,
  Innings,
  Ball,
  BallExtras,
  Dismissal,
  PreviousState,
  RecentBallDisplay,
  ActiveBowlerInfo,
  ExtraType,
  InningsStatus,
  MatchStatus,
} from '@/types/cricket';
import {
  recordBallWithUpdates,
  undoBallWithUpdates,
  getLastBall,
  getInnings,
  getInningsBalls,
  createInnings,
  updateMatch,
  updateInnings,
} from '@/lib/firestore-service';
import {
  calculateRunRate,
  calculateRequiredRunRate,
  calculateStrikeRate,
  calculateEconomyRate,
  formatOvers,
  formatBallDisplay,
  formatCaughtDismissal,
  generateBallId,
  normalizePlayerName,
  shouldRotateStrike,
  isInningsComplete,
  isLegalDelivery,
  createPartnershipEntry,
  determineMatchResult,
} from '@/lib/cricket';
import { useMatchStore } from '@/stores/matchStore';

interface RecordBallParams {
  matchId: string;
  match: Match;
  innings: Innings;
  runsBat: number;
  extras: BallExtras;
  isWicket: boolean;
  dismissal: Dismissal | null;
}

interface ScoringState {
  isScoring: boolean;
  ballSequence: number;
  currentOverBalls: number;
  showWicketModal: boolean;
  showNewBatsmanModal: boolean;
  showNewBowlerModal: boolean;
  showExtrasModal: boolean;
  /** True when the over ended on the same ball as a wicket — after new batsman is confirmed, new bowler modal must open */
  pendingNewBowler: boolean;
  /** Number of consecutive undos performed since the last ball was recorded. Capped at 3. */
  undoDepth: number;

  recordBall: (params: RecordBallParams) => Promise<void>;
  undoLastBall: (matchId: string, match: Match) => Promise<void>;
  syncBallSequence: (matchId: string, inningsNumber: 1 | 2, legalBallsCount?: number) => Promise<void>;
  startSecondInnings: (matchId: string, match: Match, innings1: Innings) => Promise<void>;
  startNewOver: () => void;
  retireHurt: (matchId: string, match: Match, batsmanId: string, innings?: Innings) => Promise<void>;
  bringInBatsman: (params: {
    matchId: string;
    match: Match;
    innings: Innings;
    player: { id: string; name: string };
  }) => Promise<void>;
  selectNewBowler: (params: {
    matchId: string;
    match: Match;
    innings: Innings;
    player: { id: string; name: string };
  }) => Promise<void>;
  swapBatsmen: (matchId: string, match: Match) => Promise<void>;

  setScoring: (isScoring: boolean) => void;
  toggleWicketModal: () => void;
  closeWicketModal: () => void;
  toggleExtrasModal: () => void;
  toggleNewBatsmanModal: () => void;
  toggleNewBowlerModal: () => void;
  clearPendingNewBowler: () => void;
  reset: () => void;
}

/**
 * Convert display-format overs (e.g. 2.4) to raw legal ball count (e.g. 16).
 * formatOvers stores balls-in-over as tenths, not sixths, so we parse accordingly.
 */
function rawBowlerBalls(overs: number): number {
  return Math.floor(overs) * 6 + Math.round((overs % 1) * 10);
}

// ─── Sequential FIFO Scoring Queue & Authoritative Working State ──────────────

interface WorkingContext {
  matchId: string;
  match: Match;
  innings: Innings | null;
}

let scoringQueue: Promise<void> = Promise.resolve();
let pendingTasks = 0;
let workingContext: WorkingContext | null = null;

async function enqueueScoringTask<T>(fn: () => Promise<T>): Promise<T> {
  pendingTasks += 1;
  const run = scoringQueue.then(fn, fn);
  scoringQueue = run.then(
    () => undefined,
    () => undefined,
  );
  try {
    return await run;
  } finally {
    pendingTasks -= 1;
    if (pendingTasks === 0) {
      workingContext = null;
    }
  }
}

function resolveWorkingContext(
  matchId: string,
  fallbackMatch: Match,
  fallbackInnings: Innings | null,
): { match: Match; innings: Innings | null } {
  if (workingContext && workingContext.matchId === matchId) {
    return {
      match: workingContext.match,
      innings: workingContext.innings ?? fallbackInnings,
    };
  }
  const storeState = useMatchStore.getState();
  if (storeState.match?.id === matchId) {
    return {
      match: storeState.match,
      innings: storeState.currentInnings ?? fallbackInnings,
    };
  }
  return { match: fallbackMatch, innings: fallbackInnings };
}

function commitWorkingContext(matchId: string, nextMatch: Match, nextInnings: Innings | null): void {
  workingContext = { matchId, match: nextMatch, innings: nextInnings };
  const storeState = useMatchStore.getState();
  if (storeState.match?.id === matchId) {
    storeState.applyOptimisticUpdate(nextMatch, nextInnings ?? undefined);
  }
}

export const useScoringStore = create<ScoringState>((set, get) => ({
  isScoring: false,
  ballSequence: 1,
  currentOverBalls: 0,
  showWicketModal: false,
  showNewBatsmanModal: false,
  showNewBowlerModal: false,
  showExtrasModal: false,
  pendingNewBowler: false,
  undoDepth: 0,

  recordBall: async ({
    matchId,
    match: fallbackMatch,
    innings: fallbackInnings,
    runsBat,
    extras,
    isWicket,
    dismissal,
  }) => {
    return enqueueScoringTask(async () => {
      const resolved = resolveWorkingContext(matchId, fallbackMatch, fallbackInnings);
      const match = resolved.match;
      const innings = resolved.innings ?? fallbackInnings;

      // Guard against rapid extra taps arriving after an over ended, wicket fell, or innings finished
      const storeSnapshot = get();
      if (
        storeSnapshot.showNewBowlerModal ||
        storeSnapshot.showNewBatsmanModal ||
        storeSnapshot.pendingNewBowler ||
        innings.status === InningsStatus.Completed ||
        match.status !== MatchStatus.Live
      ) {
        return;
      }

      if (!match.striker || !match.nonStriker || !match.currentBowler) {
        throw new Error('Missing active players');
      }

      const isLegal = isLegalDelivery(extras.type);

      // Total runs for this delivery
      let totalRuns = runsBat;
      if (extras.type === ExtraType.Wide || extras.type === ExtraType.NoBall) {
        totalRuns += extras.runs || 1; // Wide/NB default to 1 run penalty + any extras
      } else if (extras.type === ExtraType.Bye || extras.type === ExtraType.LegBye) {
        totalRuns += extras.runs;
      }

      // Previous State Snapshot — captures everything needed to fully undo this ball
      const previousState: PreviousState = {
        runs: match.score.runs,
        wickets: match.score.wickets,
        overs: match.score.overs,
        legalBallsCount: match.score.legalBallsCount,
        strikerId: match.striker.id,
        nonStrikerId: match.nonStriker.id,
        striker: { ...match.striker },
        nonStriker: { ...match.nonStriker },
        bowler: { ...match.currentBowler },
        recentBalls: [...match.recentBalls],
        // Chain link: points to the ball that preceded this one, enabling multi-undo
        previousBallId: match.lastBallId,
        // Full innings snapshot so undo restores the scorecard correctly (Bug #10)
        battingCard: innings.battingCard.map((e) => ({ ...e })),
        bowlingCard: innings.bowlingCard.map((e) => ({ ...e })),
        extras: { ...innings.extras },
        fallOfWickets: innings.fallOfWickets.map((e) => ({ ...e })),
        partnerships: (innings.partnerships || []).map((p) => ({ ...p })),
      };

      const { ballSequence } = get();

      // Calculate new legal balls and overs directly from authoritative legalBallsCount
      const preDeliveryOverBalls = match.score.legalBallsCount % 6;
      const newLegalBallsCount = isLegal ? match.score.legalBallsCount + 1 : match.score.legalBallsCount;
      const newOvers = formatOvers(newLegalBallsCount);

      // Create the Ball object — use pre-delivery legalBallsCount so the 6th legal ball stays in the same over
      const ballId = generateBallId(match.currentInnings, ballSequence);
      const overNumber = Math.floor(match.score.legalBallsCount / 6);

      const ball: Ball = {
        id: ballId,
        innings: match.currentInnings,
        overNumber,
        ballInOver: isLegal ? preDeliveryOverBalls + 1 : preDeliveryOverBalls,
        ballSequence,
        batsmanId: match.striker.id,
        bowlerId: match.currentBowler.id,
        runsBat,
        extras,
        totalRuns,
        isLegalDelivery: isLegal,
        isWicket,
        dismissal,
        previousState,
        timestamp: new Date(),
      };

      // Calculate new team score
      const newTeamRuns = match.score.runs + totalRuns;
      const newWickets = isWicket ? match.score.wickets + 1 : match.score.wickets;
      const targetReached =
        match.currentInnings === 2 &&
        match.score.target !== null &&
        newTeamRuns >= match.score.target;

      // Run Rates
      const currentRunRate = calculateRunRate(newTeamRuns, newLegalBallsCount);
      const requiredRunRate = match.score.target
        ? calculateRequiredRunRate(match.score.target, newTeamRuns, match.settings.totalOvers * 6 - newLegalBallsCount)
        : null;

      // Batting Updates (Striker)
      const runsForBatsman =
        extras.type === ExtraType.Wide || extras.type === ExtraType.Bye || extras.type === ExtraType.LegBye
          ? 0
          : runsBat;
      const ballsFacedForBatsman = extras.type === ExtraType.Wide ? 0 : 1;

      const newStriker = { ...match.striker };
      newStriker.runs += runsForBatsman;
      newStriker.balls += ballsFacedForBatsman;
      if (runsForBatsman === 4) newStriker.fours += 1;
      if (runsForBatsman === 6) newStriker.sixes += 1;
      newStriker.strikeRate = calculateStrikeRate(newStriker.runs, newStriker.balls);

      // Bowling Updates — compute raw ball count first, THEN increment once
      const newBowler = { ...match.currentBowler };
      const runsAgainstBowler =
        extras.type === ExtraType.Bye || extras.type === ExtraType.LegBye ? 0 : totalRuns;
      newBowler.runsConceded += runsAgainstBowler;
      if (isLegal) {
        newBowler.overs = formatOvers(rawBowlerBalls(newBowler.overs) + 1);
      }
      if (isWicket && dismissal?.type !== 'run_out') {
        newBowler.wickets += 1;
      }
      const totalBowlerLegalBalls = rawBowlerBalls(newBowler.overs);
      newBowler.economyRate = calculateEconomyRate(newBowler.runsConceded, totalBowlerLegalBalls);

      // Strike Rotation
      const rotate = shouldRotateStrike(runsBat, extras);
      let nextStriker = rotate ? match.nonStriker : newStriker;
      let nextNonStriker = rotate ? newStriker : match.nonStriker;

      // Handle end of over rotation directly from authoritative legal balls count
      const isEndOfOver = isLegal && newLegalBallsCount % 6 === 0;
      if (isEndOfOver) {
        const temp = nextStriker;
        nextStriker = nextNonStriker;
        nextNonStriker = temp;
      }

      // Recent Balls Display
      const ballDisplay: RecentBallDisplay = {
        ballId,
        display: formatBallDisplay({ runsBat, extras, isWicket, totalRuns }),
        isWicket,
        isBoundary: runsBat === 4 || runsBat === 6,
        isExtra: extras.type !== null,
      };

      const newRecentBalls = [...match.recentBalls, ballDisplay];

      // Update Innings Data
      const newBattingCard = [...innings.battingCard];
      const updateBattingCard = (activeBatsman: typeof match.striker, isOut: boolean, howOut: string) => {
        const idx = newBattingCard.findIndex((b) => b.playerId === activeBatsman.id);
        if (idx >= 0) {
          newBattingCard[idx] = {
            ...newBattingCard[idx],
            runs: activeBatsman.runs,
            balls: activeBatsman.balls,
            fours: activeBatsman.fours,
            sixes: activeBatsman.sixes,
            strikeRate: activeBatsman.strikeRate,
            isOut,
            howOut: isOut ? howOut : newBattingCard[idx].howOut,
          };
        }
      };

      let howOut = 'not out';
      if (isWicket && dismissal) {
        const bowlerName = match.currentBowler.name;
        const fielderName = dismissal.fielderId; // stores the fielder's display name
        switch (dismissal.type) {
          case 'bowled':
            howOut = `b ${bowlerName}`;
            break;
          case 'caught':
            howOut = formatCaughtDismissal(bowlerName, fielderName);
            break;
          case 'stumped':
            howOut = fielderName ? `st ${fielderName} b ${bowlerName}` : `st b ${bowlerName}`;
            break;
          case 'run_out':
            howOut = fielderName ? `Run Out (${fielderName})` : 'Run Out';
            break;
          case 'hit_wicket':
            howOut = `Hit Wicket b ${bowlerName}`;
            break;
        }
      }

      updateBattingCard(newStriker, isWicket && dismissal?.batsmanOutId === newStriker.id, howOut);
      if (isWicket && dismissal?.batsmanOutId === match.nonStriker.id) {
        // Non-striker is only out via run out; include fielder name if available
        const runOutText = dismissal.fielderId ? `Run Out (${dismissal.fielderId})` : 'Run Out';
        updateBattingCard(match.nonStriker, true, runOutText);
      }

      const newBowlingCard = [...innings.bowlingCard];
      const bowlerIdx = newBowlingCard.findIndex((b) => b.playerId === newBowler.id);
      if (bowlerIdx >= 0) {
        newBowlingCard[bowlerIdx] = {
          ...newBowlingCard[bowlerIdx],
          overs: newBowler.overs,
          runsConceded: newBowler.runsConceded,
          wickets: newBowler.wickets,
          economyRate: newBowler.economyRate,
        };
      } else {
        newBowlingCard.push({
          playerId: newBowler.id,
          playerName: newBowler.name,
          overs: newBowler.overs,
          maidens: 0,
          runsConceded: newBowler.runsConceded,
          wickets: newBowler.wickets,
          economyRate: newBowler.economyRate,
        });
      }

      const newExtrasBreakdown = { ...innings.extras };
      if (extras.type === ExtraType.Wide) newExtrasBreakdown.wides += extras.runs || 1;
      if (extras.type === ExtraType.NoBall) newExtrasBreakdown.noBalls += extras.runs || 1;
      if (extras.type === ExtraType.Bye) newExtrasBreakdown.byes += extras.runs;
      if (extras.type === ExtraType.LegBye) newExtrasBreakdown.legByes += extras.runs;
      newExtrasBreakdown.total =
        newExtrasBreakdown.wides +
        newExtrasBreakdown.noBalls +
        newExtrasBreakdown.byes +
        newExtrasBreakdown.legByes;

      const newFallOfWickets = [...innings.fallOfWickets];
      if (isWicket && dismissal) {
        const batsmanOutId = dismissal.batsmanOutId;
        const batsmanOutName = batsmanOutId === newStriker.id ? newStriker.name : match.nonStriker.name;
        newFallOfWickets.push({
          wicketNumber: newWickets,
          score: newTeamRuns,
          overs: newOvers,
          batsmanId: batsmanOutId,
          batsmanName: batsmanOutName,
        });
      }

      const inningsComplete =
        isInningsComplete(
          newWickets,
          newLegalBallsCount,
          match.settings.totalOvers,
          match.settings.playersPerSide,
        ) || targetReached;

      // Event-driven partnership update
      const newPartnerships = (innings.partnerships || []).map((p) => ({ ...p }));
      let activePartnershipIdx = -1;
      for (let i = newPartnerships.length - 1; i >= 0; i--) {
        if (newPartnerships[i].endReason === null) {
          activePartnershipIdx = i;
          break;
        }
      }
      if (activePartnershipIdx === -1) {
        // Defensive fallback for legacy matches started without partnerships[]
        newPartnerships.push(
          createPartnershipEntry({
            wicketNumber: match.score.wickets + 1,
            batter1: { id: match.striker.id, name: match.striker.name },
            batter2: { id: match.nonStriker.id, name: match.nonStriker.name },
            startTeamScore: match.score.runs,
          }),
        );
        activePartnershipIdx = newPartnerships.length - 1;
      }

      const activePartnership = { ...newPartnerships[activePartnershipIdx] };
      const extrasForPartnership = totalRuns - runsForBatsman;
      activePartnership.totalRuns += totalRuns;
      activePartnership.extras += extrasForPartnership;
      if (activePartnership.batter1Id === match.striker.id) {
        activePartnership.batter1Runs += runsForBatsman;
        activePartnership.batter1Balls += ballsFacedForBatsman;
      } else if (activePartnership.batter2Id === match.striker.id) {
        activePartnership.batter2Runs += runsForBatsman;
        activePartnership.batter2Balls += ballsFacedForBatsman;
      }
      if (isLegal) {
        activePartnership.totalBalls += 1;
      }
      if (isWicket) {
        activePartnership.endTeamScore = newTeamRuns;
        activePartnership.endReason = 'wicket';
      } else if (inningsComplete) {
        activePartnership.endTeamScore = newTeamRuns;
        activePartnership.endReason = 'innings_end';
      }
      newPartnerships[activePartnershipIdx] = activePartnership;

      // Determine surviving/empty crease slots after wicket
      let resultStriker: typeof nextStriker | null = nextStriker;
      let resultNonStriker: typeof nextNonStriker | null = nextNonStriker;

      if (isWicket && dismissal) {
        if (dismissal.type === 'run_out' && dismissal.runOutEnd) {
          const survivor =
            dismissal.batsmanOutId === newStriker.id ? match.nonStriker : newStriker;
          // Place at physical end first, then swap ends if the over just completed
          const atBattingEnd = dismissal.runOutEnd === 'batting' ? null : survivor;
          const atBowlingEnd = dismissal.runOutEnd === 'batting' ? survivor : null;
          resultStriker = isEndOfOver ? atBowlingEnd : atBattingEnd;
          resultNonStriker = isEndOfOver ? atBattingEnd : atBowlingEnd;
        } else {
          resultStriker = dismissal.batsmanOutId === nextStriker.id ? null : nextStriker;
          resultNonStriker = dismissal.batsmanOutId === nextNonStriker.id ? null : nextNonStriker;
        }
      }

      // Build updates
      const matchUpdate: Partial<Match> = {
        score: {
          runs: newTeamRuns,
          wickets: newWickets,
          overs: newOvers,
          legalBallsCount: newLegalBallsCount,
          currentRunRate,
          requiredRunRate: inningsComplete ? null : requiredRunRate,
          target: match.score.target,
        },
        striker: resultStriker,
        nonStriker: resultNonStriker,
        currentBowler: newBowler,
        recentBalls: isEndOfOver ? [] : newRecentBalls,
        lastBallId: ballId,
      };

      const inningsUpdate: Partial<Innings> = {
        totalRuns: newTeamRuns,
        totalWickets: newWickets,
        totalOvers: newOvers,
        totalLegalBalls: newLegalBallsCount,
        extras: newExtrasBreakdown,
        battingCard: newBattingCard,
        bowlingCard: newBowlingCard,
        fallOfWickets: newFallOfWickets,
        partnerships: newPartnerships,
        status: inningsComplete ? InningsStatus.Completed : InningsStatus.InProgress,
      };

      if (inningsComplete) {
        if (match.currentInnings === 1) {
          matchUpdate.status = MatchStatus.InningsBreak;
        } else {
          const storedInnings1 =
            useMatchStore.getState().innings1 ?? (await getInnings(matchId, 1));
          const innings1ForResult = storedInnings1 ?? {
            totalRuns: match.score.target ? match.score.target - 1 : 0,
            totalWickets: 0,
            totalLegalBalls: 0,
            battingTeam: innings.bowlingTeam,
          };
          const completedInnings2 = { ...innings, ...inningsUpdate };
          matchUpdate.status = MatchStatus.Completed;
          matchUpdate.result = determineMatchResult(
            match,
            innings1ForResult,
            completedInnings2,
          );
        }
      }

      await recordBallWithUpdates({
        matchId,
        ball,
        matchUpdate,
        inningsUpdate,
      });

      const nextMatch: Match = { ...match, ...matchUpdate };
      const nextInnings: Innings = { ...innings, ...inningsUpdate };
      commitWorkingContext(matchId, nextMatch, nextInnings);

      set({
        ballSequence: ballSequence + 1,
        currentOverBalls: newLegalBallsCount % 6,
        showWicketModal: false,
        showExtrasModal: false,
        undoDepth: 0, // reset so fresh 3-undo window starts from this ball
        ...(inningsComplete
          ? {}
          : isWicket && isEndOfOver
          ? { showNewBatsmanModal: true, pendingNewBowler: true }
          : isWicket
          ? { showNewBatsmanModal: true }
          : isEndOfOver
          ? { showNewBowlerModal: true }
          : {}),
      });
    });
  },

  undoLastBall: async (matchId: string, fallbackMatch: Match) => {
    return enqueueScoringTask(async () => {
      const resolved = resolveWorkingContext(matchId, fallbackMatch, null);
      const match = resolved.match;
      const { undoDepth } = get();

      // Guard: no ball to undo, or undo limit reached
      if (!match.lastBallId || undoDepth >= 3) return;

      const lastBall = await getLastBall(matchId, match.lastBallId);
      if (!lastBall) return;

      const { previousState } = lastBall;

      const restoredCurrentRunRate = calculateRunRate(
        previousState.runs,
        previousState.legalBallsCount,
      );
      const restoredRequiredRunRate = match.score.target
        ? calculateRequiredRunRate(
            match.score.target,
            previousState.runs,
            match.settings.totalOvers * 6 - previousState.legalBallsCount,
          )
        : null;

      // Reconstruct match restore (also reopens match if undoing final ball of an innings/match)
      const matchRestore: Partial<Match> = {
        status: MatchStatus.Live,
        result: null,
        score: {
          ...match.score,
          runs: previousState.runs,
          wickets: previousState.wickets,
          overs: previousState.overs,
          legalBallsCount: previousState.legalBallsCount,
          currentRunRate: restoredCurrentRunRate,
          requiredRunRate: restoredRequiredRunRate,
        },
        striker: previousState.striker,
        nonStriker: previousState.nonStriker,
        currentBowler: previousState.bowler,
        recentBalls: previousState.recentBalls,
        // Chain link: point to the ball BEFORE the one we're undoing, not null
        lastBallId: previousState.previousBallId ?? null,
      };

      // Full innings restore — scoreboard is now correct after undo (Bug #10)
      const inningsRestore: Partial<Innings> = {
        status: InningsStatus.InProgress,
        totalRuns: previousState.runs,
        totalWickets: previousState.wickets,
        totalOvers: previousState.overs,
        totalLegalBalls: previousState.legalBallsCount,
        battingCard: previousState.battingCard,
        bowlingCard: previousState.bowlingCard,
        extras: previousState.extras,
        fallOfWickets: previousState.fallOfWickets,
        ...(previousState.partnerships ? { partnerships: previousState.partnerships } : {}),
      };

      await undoBallWithUpdates(matchId, lastBall.id, lastBall.innings, matchRestore, inningsRestore);

      const nextMatch: Match = { ...match, ...matchRestore };
      const nextInnings: Innings | null = resolved.innings
        ? { ...resolved.innings, ...inningsRestore }
        : null;
      commitWorkingContext(matchId, nextMatch, nextInnings);

      set((state) => ({
        ballSequence: Math.max(1, lastBall.ballSequence || state.ballSequence - 1),
        currentOverBalls: previousState.legalBallsCount % 6,
        undoDepth: state.undoDepth + 1,
        showNewBatsmanModal: false,
        showNewBowlerModal: false,
        pendingNewBowler: false,
      }));
    });
  },

  syncBallSequence: async (matchId: string, inningsNumber: 1 | 2, legalBallsCount?: number) => {
    return enqueueScoringTask(async () => {
      const balls = await getInningsBalls(matchId, inningsNumber);
      const maxSeq = balls.reduce((max, b) => Math.max(max, b.ballSequence), 0);
      set((state) => ({
        ballSequence: Math.max(state.ballSequence, maxSeq + 1),
        currentOverBalls: legalBallsCount !== undefined ? legalBallsCount % 6 : state.currentOverBalls,
      }));
    });
  },

  startSecondInnings: async (matchId: string, fallbackMatch: Match, fallbackInnings1: Innings) => {
    return enqueueScoringTask(async () => {
      const resolved = resolveWorkingContext(matchId, fallbackMatch, fallbackInnings1);
      const match = resolved.match;
      const innings1 =
        useMatchStore.getState().innings1 ?? resolved.innings ?? fallbackInnings1;

      if (match.currentInnings !== 1 || match.status !== MatchStatus.InningsBreak) {
        return;
      }

      const target = innings1.totalRuns + 1;
      const inn2BattingTeam = innings1.bowlingTeam;
      const inn2BowlingTeam = innings1.battingTeam;

      await createInnings(matchId, 2, inn2BattingTeam, inn2BowlingTeam);

      const initialRRR = calculateRequiredRunRate(
        target,
        0,
        match.settings.totalOvers * 6,
      );

      const matchUpdate: Partial<Match> = {
        status: MatchStatus.Setup,
        currentInnings: 2,
        score: {
          runs: 0,
          wickets: 0,
          overs: 0,
          legalBallsCount: 0,
          currentRunRate: 0,
          requiredRunRate: initialRRR,
          target,
        },
        striker: null,
        nonStriker: null,
        currentBowler: null,
        recentBalls: [],
        lastBallId: null,
        retiredBatsmen: [],
        result: null,
      };

      await updateMatch(matchId, matchUpdate);

      const innings2: Innings = {
        inningsNumber: 2,
        matchId,
        battingTeam: inn2BattingTeam,
        bowlingTeam: inn2BowlingTeam,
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

      const nextMatch: Match = { ...match, ...matchUpdate };
      commitWorkingContext(matchId, nextMatch, innings2);

      set({
        ballSequence: 1,
        currentOverBalls: 0,
        undoDepth: 0,
        showWicketModal: false,
        showExtrasModal: false,
        showNewBatsmanModal: false,
        showNewBowlerModal: false,
        pendingNewBowler: false,
      });
    });
  },

  startNewOver: () => {
    set({ currentOverBalls: 0, showNewBowlerModal: true });
  },

  retireHurt: async (matchId: string, fallbackMatch: Match, batsmanId: string, fallbackInnings?: Innings) => {
    return enqueueScoringTask(async () => {
      const resolved = resolveWorkingContext(matchId, fallbackMatch, fallbackInnings ?? null);
      const match = resolved.match;
      const innings = resolved.innings;

      const existingRetired = match.retiredBatsmen || [];
      const retiredBatsmen = existingRetired.includes(batsmanId)
        ? existingRetired
        : [...existingRetired, batsmanId];

      const isStriker = match.striker?.id === batsmanId;
      const activeBatter = isStriker ? match.striker : match.nonStriker;
      const matchUpdate: Partial<Match> = {
        retiredBatsmen,
        striker: isStriker ? null : match.striker,
        nonStriker: !isStriker ? null : match.nonStriker,
      };

      await updateMatch(matchId, matchUpdate);

      let nextInnings: Innings | null = innings;
      if (innings) {
        const updatedCard = innings.battingCard.map((entry) =>
          entry.playerId === batsmanId
            ? {
                ...entry,
                runs: activeBatter?.runs ?? entry.runs,
                balls: activeBatter?.balls ?? entry.balls,
                fours: activeBatter?.fours ?? entry.fours,
                sixes: activeBatter?.sixes ?? entry.sixes,
                strikeRate: activeBatter?.strikeRate ?? entry.strikeRate,
                isOut: false,
                howOut: 'retired hurt',
              }
            : entry,
        );
        const updatedPartnerships = (innings.partnerships || []).map((p) =>
          p.endReason === null
            ? { ...p, endTeamScore: match.score.runs, endReason: 'retired_hurt' as const }
            : p,
        );
        const inningsPatch = {
          battingCard: updatedCard,
          partnerships: updatedPartnerships,
        };
        await updateInnings(matchId, innings.inningsNumber, inningsPatch);
        nextInnings = { ...innings, ...inningsPatch };
      }

      const nextMatch: Match = { ...match, ...matchUpdate };
      commitWorkingContext(matchId, nextMatch, nextInnings);

      set({ showNewBatsmanModal: true });
    });
  },

  bringInBatsman: async ({ matchId, match: fallbackMatch, innings: fallbackInnings, player }) => {
    return enqueueScoringTask(async () => {
      const resolved = resolveWorkingContext(matchId, fallbackMatch, fallbackInnings);
      const match = resolved.match;
      const innings = resolved.innings ?? fallbackInnings;

      const storeSnapshot = useMatchStore.getState();
      const normalizedName = normalizePlayerName(player.name);
      const isStrikerMissing = !match.striker;
      const existingCard = innings.battingCard.find(
        (b) =>
          b.playerId === player.id ||
          (normalizedName !== '' && normalizePlayerName(b.playerName) === normalizedName),
      );
      const isRetiredInMatch = Boolean(
        existingCard &&
          !existingCard.isOut &&
          ((match.retiredBatsmen || []).includes(existingCard.playerId) ||
            existingCard.howOut === 'retired hurt'),
      );
      const isReturning = isRetiredInMatch;

      const isAlreadyAtCrease = [match.striker, match.nonStriker].some(
        (b) =>
          b &&
          (b.id === player.id ||
            (normalizedName !== '' && normalizePlayerName(b.name) === normalizedName)),
      );
      if (isAlreadyAtCrease) {
        throw new Error('This batsman has already batted in this match.');
      }

      if (existingCard && !isReturning) {
        throw new Error('This batsman has already batted in this match.');
      }

      if (!existingCard && innings.inningsNumber <= 2) {
        const otherInnings =
          innings.inningsNumber === 1
            ? storeSnapshot.innings2
            : storeSnapshot.innings1 ?? (await getInnings(matchId, 1));
        if (
          otherInnings?.battingCard.some(
            (b) =>
              b.playerId === player.id ||
              (normalizedName !== '' && normalizePlayerName(b.playerName) === normalizedName),
          )
        ) {
          throw new Error('This batsman has already batted in this match.');
        }
      }

      const activeBatsman =
        isReturning && existingCard
          ? {
              id: existingCard.playerId,
              name: existingCard.playerName,
              runs: existingCard.runs,
              balls: existingCard.balls,
              fours: existingCard.fours,
              sixes: existingCard.sixes,
              strikeRate: existingCard.strikeRate,
            }
          : {
              id: player.id,
              name: player.name,
              runs: 0,
              balls: 0,
              fours: 0,
              sixes: 0,
              strikeRate: 0,
            };

      const nextStriker = isStrikerMissing ? activeBatsman : match.striker;
      const nextNonStriker = !isStrikerMissing && !match.nonStriker ? activeBatsman : match.nonStriker;

      const updatedRetired = (match.retiredBatsmen || []).filter((id) => id !== player.id);
      const battingTeamKey = innings.battingTeam as 'team1' | 'team2';
      const currentTeamIds = match[battingTeamKey].playerIds;
      const updatedTeamIds = currentTeamIds.includes(player.id)
        ? currentTeamIds
        : [...currentTeamIds, player.id];

      const matchUpdate: Partial<Match> = {
        striker: nextStriker,
        nonStriker: nextNonStriker,
        retiredBatsmen: updatedRetired,
        [battingTeamKey]: {
          ...match[battingTeamKey],
          playerIds: updatedTeamIds,
        },
      };

      await updateMatch(matchId, matchUpdate);

      const inningsPatch: Partial<Innings> = {};
      if (existingCard && !existingCard.isOut) {
        if (existingCard.howOut !== 'not out') {
          inningsPatch.battingCard = innings.battingCard.map((b) =>
            b.playerId === player.id ? { ...b, howOut: 'not out' } : b,
          );
        }
      } else if (!existingCard) {
        inningsPatch.battingCard = [
          ...innings.battingCard,
          {
            playerId: player.id,
            playerName: player.name,
            runs: 0,
            balls: 0,
            fours: 0,
            sixes: 0,
            strikeRate: 0,
            isOut: false,
            howOut: 'not out',
            battingPosition: innings.battingCard.length + 1,
          },
        ];
      }

      // Start a brand-new partnership entry once both batters are at the crease
      if (nextStriker && nextNonStriker) {
        const updatedPartnerships = (innings.partnerships || []).map((p) =>
          p.endReason === null ? { ...p, endTeamScore: match.score.runs, endReason: 'wicket' as const } : { ...p },
        );
        updatedPartnerships.push(
          createPartnershipEntry({
            wicketNumber: match.score.wickets + 1,
            batter1: { id: nextStriker.id, name: nextStriker.name },
            batter2: { id: nextNonStriker.id, name: nextNonStriker.name },
            startTeamScore: match.score.runs,
          }),
        );
        inningsPatch.partnerships = updatedPartnerships;
      }

      if (Object.keys(inningsPatch).length > 0) {
        await updateInnings(matchId, innings.inningsNumber, inningsPatch);
      }

      const nextMatch: Match = { ...match, ...matchUpdate };
      const nextInnings: Innings = { ...innings, ...inningsPatch };
      commitWorkingContext(matchId, nextMatch, nextInnings);
      set({ showNewBatsmanModal: false });
    });
  },

  selectNewBowler: async ({ matchId, match: fallbackMatch, innings: fallbackInnings, player }) => {
    return enqueueScoringTask(async () => {
      const resolved = resolveWorkingContext(matchId, fallbackMatch, fallbackInnings);
      const match = resolved.match;
      const innings = resolved.innings ?? fallbackInnings;

      if (match.currentBowler?.id === player.id) {
        throw new Error('This bowler just bowled the last over. Choose a different bowler.');
      }

      const newBowler: ActiveBowlerInfo = {
        id: player.id,
        name: player.name,
        overs: 0,
        maidens: 0,
        runsConceded: 0,
        wickets: 0,
        economyRate: 0,
      };

      const prevCard = innings.bowlingCard.find((b) => b.playerId === player.id);
      let inningsPatch: Partial<Innings> | null = null;
      if (prevCard) {
        newBowler.overs = prevCard.overs;
        newBowler.maidens = prevCard.maidens;
        newBowler.runsConceded = prevCard.runsConceded;
        newBowler.wickets = prevCard.wickets;
        newBowler.economyRate = prevCard.economyRate;
      } else {
        inningsPatch = {
          bowlingCard: [
            ...innings.bowlingCard,
            {
              playerId: player.id,
              playerName: player.name,
              overs: 0,
              maidens: 0,
              runsConceded: 0,
              wickets: 0,
              economyRate: 0,
            },
          ],
        };
        await updateInnings(matchId, innings.inningsNumber, inningsPatch);
      }

      const bowlingTeamKey = innings.bowlingTeam as 'team1' | 'team2';
      const currentTeamIds = match[bowlingTeamKey].playerIds;
      const updatedTeamIds = currentTeamIds.includes(player.id)
        ? currentTeamIds
        : [...currentTeamIds, player.id];

      const matchUpdate: Partial<Match> = {
        currentBowler: newBowler,
        ...(updatedTeamIds !== currentTeamIds
          ? { [bowlingTeamKey]: { ...match[bowlingTeamKey], playerIds: updatedTeamIds } }
          : {}),
      };
      await updateMatch(matchId, matchUpdate);

      const nextMatch: Match = { ...match, ...matchUpdate };
      const nextInnings: Innings = inningsPatch ? { ...innings, ...inningsPatch } : innings;
      commitWorkingContext(matchId, nextMatch, nextInnings);

      set({ showNewBowlerModal: false });
    });
  },

  swapBatsmen: async (matchId: string, fallbackMatch: Match) => {
    return enqueueScoringTask(async () => {
      const resolved = resolveWorkingContext(matchId, fallbackMatch, null);
      const match = resolved.match;
      if (!match.striker || !match.nonStriker) return;

      const matchUpdate: Partial<Match> = {
        striker: match.nonStriker,
        nonStriker: match.striker,
      };
      await updateMatch(matchId, matchUpdate);

      const nextMatch: Match = { ...match, ...matchUpdate };
      commitWorkingContext(matchId, nextMatch, resolved.innings);
    });
  },

  setScoring: (isScoring) => set({ isScoring }),
  toggleWicketModal: () => set((s) => ({ showWicketModal: !s.showWicketModal })),
  closeWicketModal: () => set({ showWicketModal: false }),
  toggleExtrasModal: () => set((s) => ({ showExtrasModal: !s.showExtrasModal })),
  toggleNewBatsmanModal: () => set((s) => ({ showNewBatsmanModal: !s.showNewBatsmanModal })),
  toggleNewBowlerModal: () => set((s) => ({ showNewBowlerModal: !s.showNewBowlerModal })),
  clearPendingNewBowler: () => set({ pendingNewBowler: false }),
  reset: () => {
    workingContext = null;
    set({
      isScoring: false,
      ballSequence: 1,
      currentOverBalls: 0,
      showWicketModal: false,
      showNewBatsmanModal: false,
      showNewBowlerModal: false,
      showExtrasModal: false,
      pendingNewBowler: false,
      undoDepth: 0,
    });
  },
}));
