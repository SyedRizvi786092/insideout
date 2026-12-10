import { useEffect, useState } from 'react';
import type { Match, Ball, Innings } from '@/types/cricket';
import { onInningsBallsSnapshot, onInningsSnapshot } from '@/lib/firestore-service';
import { formatBallDisplay, resolveInningsTeams } from '@/lib/cricket';
import { cn } from '@/lib/utils';

// ─── Ball Bubble ─────────────────────────────────────────────────────────────

function OverBubble({ ball }: { ball: Ball }) {
  const display = formatBallDisplay({
    runsBat: ball.runsBat,
    extras: ball.extras,
    isWicket: ball.isWicket,
    totalRuns: ball.totalRuns,
  });
  const isWicket = ball.isWicket;
  const isFour = ball.runsBat === 4 && !ball.isWicket;
  const isSix = ball.runsBat === 6 && !ball.isWicket;
  const isExtra = ball.extras.type !== null;
  const isDot = !isWicket && !isExtra && ball.runsBat === 0;

  return (
    <div
      className={cn(
        'w-8 h-8 rounded-full flex items-center justify-center font-bold shrink-0',
        display.length > 2 ? 'text-[10px]' : 'text-xs',
        isWicket && 'bg-red-500 text-white',
        isSix && 'bg-violet-500 text-white',
        isFour && 'bg-blue-500 text-white',
        !isWicket && !isFour && !isSix && isExtra && 'bg-orange-500 text-white',
        isDot && 'bg-gray-700 text-gray-400',
        !isWicket && !isFour && !isSix && !isExtra && !isDot && 'bg-gray-600 text-white',
      )}
    >
      {isDot ? '·' : display}
    </div>
  );
}

// ─── Group balls by over ─────────────────────────────────────────────────────

interface OverGroup {
  overNumber: number;
  scoreAtEnd: string;
  balls: Ball[];
  totalRuns: number;
  bowlerName: string;
  batsmanNames: string[];
}

function groupByOver(
  balls: Ball[],
  batsmanNameById: Map<string, string> = new Map(),
  bowlerNameById: Map<string, string> = new Map(),
): OverGroup[] {
  const overMap = new Map<number, Ball[]>();
  for (const ball of balls) {
    const existing = overMap.get(ball.overNumber) ?? [];
    existing.push(ball);
    overMap.set(ball.overNumber, existing);
  }

  const groups: OverGroup[] = [];
  overMap.forEach((overBalls, overNumber) => {
    const sorted = [...overBalls].sort((a, b) => a.ballSequence - b.ballSequence);
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const totalRuns = sorted.reduce((sum, b) => sum + b.totalRuns, 0);
    const endRuns = last.previousState
      ? last.previousState.runs + last.totalRuns
      : (first.previousState?.runs ?? 0) + totalRuns;
    const endWickets = last.previousState
      ? last.previousState.wickets + (last.isWicket ? 1 : 0)
      : (first.previousState?.wickets ?? 0) + sorted.filter((b) => b.isWicket).length;
    const scoreAtEnd = `${endRuns}-${endWickets}`;
    const bowlerName = bowlerNameById.get(sorted[0]?.bowlerId) ?? 'Bowler';
    const batsmanIds = [...new Set(sorted.map((b) => b.batsmanId))];
    const batsmanNames = batsmanIds.map((id) => batsmanNameById.get(id) ?? id.slice(0, 8));

    groups.push({ overNumber, scoreAtEnd, balls: sorted, totalRuns, bowlerName, batsmanNames });
  });

  return groups.sort((a, b) => b.overNumber - a.overNumber);
}

// ─── Main Component ─────────────────────────────────────────────────────────

export default function OversList({ matchId, match }: { matchId: string; match: Match }) {
  const [selectedInnings, setSelectedInnings] = useState<1 | 2>(match.currentInnings === 2 ? 2 : 1);
  const [trackedCurrentInnings, setTrackedCurrentInnings] = useState<1 | 2>(match.currentInnings);

  if (match.currentInnings !== trackedCurrentInnings) {
    setTrackedCurrentInnings(match.currentInnings);
    setSelectedInnings(match.currentInnings);
  }

  const [ballsState, setBallsState] = useState<{ key: string; balls: Ball[]; error: boolean }>({
    key: '',
    balls: [],
    error: false,
  });
  const [innings1, setInnings1] = useState<Innings | null>(null);
  const [innings2, setInnings2] = useState<Innings | null>(null);

  const subscriptionKey = `${matchId}:${selectedInnings}`;
  const loading = ballsState.key !== subscriptionKey;
  const loadError = !loading && ballsState.error;
  const balls = loading ? [] : ballsState.balls;

  // Subscribe to both innings docs for accurate dynamic team labels & player cards
  useEffect(() => {
    const unsub1 = onInningsSnapshot(matchId, 1, setInnings1);
    const unsub2 = onInningsSnapshot(matchId, 2, setInnings2);
    return () => {
      unsub1();
      unsub2();
    };
  }, [matchId]);

  // Real-time subscription to balls for the selected innings
  useEffect(() => {
    const key = `${matchId}:${selectedInnings}`;
    const unsubBalls = onInningsBallsSnapshot(
      matchId,
      selectedInnings,
      (fetchedBalls) => {
        setBallsState({ key, balls: fetchedBalls, error: false });
      },
      () => {
        setBallsState({ key, balls: [], error: true });
      },
    );
    return () => unsubBalls();
  }, [matchId, selectedInnings]);

  const activeInnings = selectedInnings === 1 ? innings1 : innings2;

  // Build name lookup maps from innings cards
  const batsmanNameById = new Map<string, string>();
  const bowlerNameById = new Map<string, string>();
  activeInnings?.battingCard.forEach((b) => batsmanNameById.set(b.playerId, b.playerName));
  activeInnings?.bowlingCard.forEach((b) => bowlerNameById.set(b.playerId, b.playerName));
  // Also from active players on match when viewing the current innings
  if (selectedInnings === match.currentInnings) {
    if (match.striker) batsmanNameById.set(match.striker.id, match.striker.name);
    if (match.nonStriker) batsmanNameById.set(match.nonStriker.id, match.nonStriker.name);
    if (match.currentBowler) bowlerNameById.set(match.currentBowler.id, match.currentBowler.name);
  }

  const overGroups = groupByOver(balls, batsmanNameById, bowlerNameById);

  const { first, second } = resolveInningsTeams(
    match.toss,
    innings1?.battingTeam,
    innings2?.battingTeam,
  );
  const firstInningsLabel = `${match[first].name} (1st inn)`;
  const secondInningsLabel = `${match[second].name} (2nd inn)`;

  return (
    <div className="flex flex-col">
      {/* Team selector */}
      <div className="flex gap-2 px-3 pt-3 pb-2 shrink-0">
        <button
          onClick={() => setSelectedInnings(1)}
          className={cn(
            'flex-1 py-2 rounded-full text-xs font-semibold border transition-colors',
            selectedInnings === 1
              ? 'bg-emerald-600 border-emerald-600 text-white'
              : 'bg-gray-800 border-gray-700 text-gray-400',
          )}
        >
          {firstInningsLabel}
        </button>
        <button
          onClick={() => setSelectedInnings(2)}
          className={cn(
            'flex-1 py-2 rounded-full text-xs font-semibold border transition-colors',
            selectedInnings === 2
              ? 'bg-emerald-600 border-emerald-600 text-white'
              : 'bg-gray-800 border-gray-700 text-gray-400',
          )}
        >
          {secondInningsLabel}
        </button>
      </div>

      {/* Column headers */}
      <div className="flex items-center px-3 py-1 border-b border-gray-800">
        <span className="text-[10px] text-gray-500 uppercase tracking-wider w-14">Over</span>
        <span className="text-[10px] text-gray-500 uppercase tracking-wider flex-1">Balls</span>
        <span className="text-[10px] text-gray-500 uppercase tracking-wider w-10 text-right">Runs</span>
      </div>

      {loading && (
        <div className="py-8 text-center text-gray-500 text-sm">Loading overs...</div>
      )}

      {!loading && loadError && (
        <div className="py-8 text-center text-red-400 text-sm">Failed to load overs</div>
      )}

      {!loading && !loadError && overGroups.length === 0 && (
        <div className="py-8 text-center text-gray-500 text-sm">No overs yet</div>
      )}

      {!loading && !loadError && overGroups.map((group) => (
        <div key={group.overNumber} className="px-3 py-2.5 border-b border-gray-800/60">
          <div className="flex items-start">
            {/* Left: Over number + score */}
            <div className="w-14 shrink-0">
              <p className="text-sm font-bold text-white">Ov {group.overNumber + 1}</p>
              <p className="text-[10px] text-gray-500">{group.scoreAtEnd}</p>
            </div>

            {/* Center: bowler + batsmen + balls */}
            <div className="flex-1 min-w-0">
              <p className="text-[10px] text-gray-400 mb-1.5 truncate">
                {group.bowlerName} to {group.batsmanNames.join(' & ')}
              </p>
              <div className="flex gap-1 flex-wrap">
                {group.balls.map((ball) => (
                  <OverBubble key={ball.id} ball={ball} />
                ))}
              </div>
            </div>

            {/* Right: total runs */}
            <div className="w-10 text-right shrink-0 self-center">
              <span className="text-sm font-bold text-white">{group.totalRuns}</span>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
