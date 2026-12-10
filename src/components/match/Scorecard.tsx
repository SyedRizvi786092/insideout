import { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { InningsStatus, MatchStatus } from '@/types/cricket';
import type { Innings, Match, MatchSettings } from '@/types/cricket';
import { oversToString } from '@/lib/cricket';
import { cn } from '@/lib/utils';

interface ScorecardProps {
  match?: Match;
  innings1?: Innings | null;
  innings2?: Innings | null;
  innings?: Innings;
  matchSettings: MatchSettings;
}

function getInningsTeamName(innings: Innings, match?: Match): string {
  if (match) {
    return innings.battingTeam === 'team1' ? match.team1.name : match.team2.name;
  }
  return innings.battingTeam === 'team1' ? 'Team 1' : 'Team 2';
}

function formatExtrasBreakdown(innings: Innings, matchSettings: MatchSettings): string {
  const { extrasConfig } = matchSettings;
  const parts: string[] = [];

  if (extrasConfig.widesEnabled || innings.extras.wides > 0) {
    parts.push(`Wd ${innings.extras.wides}`);
  }
  if (extrasConfig.noBallsEnabled || innings.extras.noBalls > 0) {
    parts.push(`Nb ${innings.extras.noBalls}`);
  }
  if (innings.extras.byes > 0) {
    parts.push(`B ${innings.extras.byes}`);
  }
  if (innings.extras.legByes > 0) {
    parts.push(`Lb ${innings.extras.legByes}`);
  }

  return parts.join(', ');
}

function InningsScorecardBody({
  innings,
  matchSettings,
}: {
  innings: Innings;
  matchSettings: MatchSettings;
}) {
  const extrasDetail = formatExtrasBreakdown(innings, matchSettings);

  return (
    <div className="flex flex-col gap-3">
      {/* Batting Card */}
      <div className="bg-gray-900 border border-gray-800 rounded-xl overflow-hidden">
        <div className="px-3 py-2 bg-gray-800/50 border-b border-gray-800">
          <h3 className="text-sm font-semibold text-white">Batting</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-gray-500 border-b border-gray-800">
                <th className="text-left py-2 px-3 font-medium">Batter</th>
                <th className="text-right py-2 px-2 font-medium">R</th>
                <th className="text-right py-2 px-2 font-medium">B</th>
                <th className="text-right py-2 px-2 font-medium">4s</th>
                <th className="text-right py-2 px-2 font-medium">6s</th>
                <th className="text-right py-2 px-3 font-medium">SR</th>
              </tr>
            </thead>
            <tbody>
              {innings.battingCard.map((entry) => (
                <tr key={entry.playerId} className="border-b border-gray-800/50 last:border-0">
                  <td className="py-2 px-3">
                    <p className="text-white font-medium truncate max-w-[100px]">
                      {entry.playerName}
                    </p>
                    <p className="text-[10px] text-gray-500 mt-0.5">
                      {entry.isOut ? entry.howOut : entry.howOut || 'not out'}
                    </p>
                  </td>
                  <td className="text-right py-2 px-2 text-white font-semibold">
                    {entry.runs}
                  </td>
                  <td className="text-right py-2 px-2 text-gray-400">
                    {entry.balls}
                  </td>
                  <td className="text-right py-2 px-2 text-blue-400">
                    {entry.fours}
                  </td>
                  <td className="text-right py-2 px-2 text-violet-400">
                    {entry.sixes}
                  </td>
                  <td className="text-right py-2 px-3 text-gray-400">
                    {entry.strikeRate.toFixed(1)}
                  </td>
                </tr>
              ))}
              {innings.battingCard.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-4 text-center text-gray-600 text-xs">
                    No batters yet
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Extras & Total */}
        <div className="border-t border-gray-800 px-3 py-2 flex justify-between text-xs">
          <span className="text-gray-500">
            Extras: <span className="text-gray-300">{innings.extras.total}</span>
            {extrasDetail && <span className="text-gray-600 ml-1">({extrasDetail})</span>}
          </span>
        </div>
        <div className="border-t border-gray-800 px-3 py-2 flex justify-between text-sm">
          <span className="text-white font-semibold">Total</span>
          <span className="text-white font-bold">
            {innings.totalRuns}/{innings.totalWickets}
            <span className="text-gray-400 text-xs font-normal ml-1">
              ({oversToString(innings.totalOvers)} ov)
            </span>
          </span>
        </div>
      </div>

      {/* Bowling Card */}
      <div className="bg-gray-900 border border-gray-800 rounded-xl overflow-hidden">
        <div className="px-3 py-2 bg-gray-800/50 border-b border-gray-800">
          <h3 className="text-sm font-semibold text-white">Bowling</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-gray-500 border-b border-gray-800">
                <th className="text-left py-2 px-3 font-medium">Bowler</th>
                <th className="text-right py-2 px-2 font-medium">O</th>
                <th className="text-right py-2 px-2 font-medium">M</th>
                <th className="text-right py-2 px-2 font-medium">R</th>
                <th className="text-right py-2 px-2 font-medium">W</th>
                <th className="text-right py-2 px-3 font-medium">Econ</th>
              </tr>
            </thead>
            <tbody>
              {innings.bowlingCard.map((entry) => (
                <tr key={entry.playerId} className="border-b border-gray-800/50 last:border-0">
                  <td className="py-2 px-3 text-white font-medium truncate max-w-[100px]">
                    {entry.playerName}
                  </td>
                  <td className="text-right py-2 px-2 text-gray-400">
                    {oversToString(entry.overs)}
                  </td>
                  <td className="text-right py-2 px-2 text-gray-400">
                    {entry.maidens}
                  </td>
                  <td className="text-right py-2 px-2 text-gray-300">
                    {entry.runsConceded}
                  </td>
                  <td className="text-right py-2 px-2 text-emerald-400 font-semibold">
                    {entry.wickets}
                  </td>
                  <td className="text-right py-2 px-3 text-gray-400">
                    {entry.economyRate.toFixed(2)}
                  </td>
                </tr>
              ))}
              {innings.bowlingCard.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-4 text-center text-gray-600 text-xs">
                    No bowlers yet
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Fall of Wickets */}
      {innings.fallOfWickets.length > 0 && (
        <div className="bg-gray-900 border border-gray-800 rounded-xl overflow-hidden">
          <div className="px-3 py-2 bg-gray-800/50 border-b border-gray-800">
            <h3 className="text-sm font-semibold text-white">Fall of Wickets</h3>
          </div>
          <div className="px-3 py-2 flex flex-wrap gap-x-4 gap-y-1">
            {innings.fallOfWickets.map((fow) => (
              <span key={fow.wicketNumber} className="text-xs text-gray-400">
                <span className="text-gray-300 font-medium">
                  {fow.score}/{fow.wicketNumber}
                </span>{' '}
                <span className="text-gray-600">
                  ({fow.batsmanName}, {oversToString(fow.overs)} ov)
                </span>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Partnerships */}
      {(innings.partnerships?.length ?? 0) > 0 && (
        <div className="bg-gray-900 border border-gray-800 rounded-xl overflow-hidden">
          <div className="px-3 py-2 bg-gray-800/50 border-b border-gray-800">
            <h3 className="text-sm font-semibold text-white">Partnerships</h3>
          </div>
          <div className="divide-y divide-gray-800/50">
            {innings.partnerships.map((p, idx) => (
              <div key={`${p.wicketNumber}-${idx}`} className="px-3 py-2 text-xs flex items-center justify-between gap-2">
                <div className="flex-1 min-w-0">
                  <p className="text-gray-300 truncate">{p.batter1Name}</p>
                  <p className="text-[10px] text-gray-500">
                    {p.batter1Runs}({p.batter1Balls})
                  </p>
                </div>
                <div className="text-center shrink-0 px-2">
                  <p className="text-white font-semibold">
                    {p.totalRuns}({p.totalBalls})
                  </p>
                  <p className="text-[10px] text-gray-500">
                    Ext {p.extras}
                  </p>
                </div>
                <div className="flex-1 min-w-0 text-right">
                  <p className="text-gray-300 truncate">{p.batter2Name}</p>
                  <p className="text-[10px] text-gray-500">
                    {p.batter2Runs}({p.batter2Balls})
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function getDefaultExpandedMap(activeInningsNum: 1 | 2, isCompleted: boolean): Record<1 | 2, boolean> {
  if (isCompleted) return { 1: true, 2: true };
  return activeInningsNum === 2 ? { 1: false, 2: true } : { 1: true, 2: false };
}

export default function Scorecard({
  match,
  innings1,
  innings2,
  innings,
  matchSettings,
}: ScorecardProps) {
  const byNumber = new Map<1 | 2, Innings>();
  if (innings) byNumber.set(innings.inningsNumber, innings);
  if (innings1) byNumber.set(1, innings1);
  if (innings2) byNumber.set(2, innings2);
  const inningsList = ([1, 2] as const)
    .map((num) => byNumber.get(num))
    .filter((inn): inn is Innings => Boolean(inn));

  const activeInningsNum: 1 | 2 =
    match?.currentInnings ?? (byNumber.has(2) ? 2 : 1);
  const isCompleted = match?.status === MatchStatus.Completed;

  const [trackedState, setTrackedState] = useState<{
    innings: 1 | 2;
    completed: boolean;
  }>({ innings: activeInningsNum, completed: isCompleted });
  const [expandedMap, setExpandedMap] = useState<Record<1 | 2, boolean>>(() =>
    getDefaultExpandedMap(activeInningsNum, isCompleted),
  );

  if (trackedState.innings !== activeInningsNum || trackedState.completed !== isCompleted) {
    setTrackedState({ innings: activeInningsNum, completed: isCompleted });
    setExpandedMap(getDefaultExpandedMap(activeInningsNum, isCompleted));
  }

  // Single-innings legacy render when only one innings prop was supplied without match
  if (inningsList.length === 1 && !match) {
    return <InningsScorecardBody innings={inningsList[0]} matchSettings={matchSettings} />;
  }

  return (
    <div className="flex flex-col gap-3">
      {inningsList.map((inn) => {
        const isExpanded = expandedMap[inn.inningsNumber];
        const teamName = getInningsTeamName(inn, match);
        const isLiveInnings =
          inn.status === InningsStatus.InProgress &&
          match?.status === MatchStatus.Live &&
          match.currentInnings === inn.inningsNumber;

        return (
          <div key={inn.inningsNumber} className="flex flex-col gap-2">
            <button
              type="button"
              aria-expanded={isExpanded}
              onClick={() =>
                setExpandedMap((prev) => ({
                  ...prev,
                  [inn.inningsNumber]: !prev[inn.inningsNumber],
                }))
              }
              className={cn(
                'w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border text-left transition-colors',
                isExpanded
                  ? 'bg-gray-800/90 border-emerald-500/40'
                  : 'bg-gray-900 border-gray-800 hover:bg-gray-800/60',
              )}
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                    {inn.inningsNumber === 1 ? '1st Innings' : '2nd Innings'}
                  </span>
                  {isLiveInnings && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-400">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                      Batting
                    </span>
                  )}
                </div>
                <p className="text-sm font-semibold text-white truncate">{teamName}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-sm font-bold text-white font-mono">
                  {inn.totalRuns}/{inn.totalWickets}
                  <span className="text-xs text-gray-400 font-normal ml-1">
                    ({oversToString(inn.totalOvers)} ov)
                  </span>
                </span>
                {isExpanded ? (
                  <ChevronUp className="w-4 h-4 text-gray-400" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-gray-400" />
                )}
              </div>
            </button>

            {isExpanded && (
              <InningsScorecardBody innings={inn} matchSettings={matchSettings} />
            )}
          </div>
        );
      })}
    </div>
  );
}
