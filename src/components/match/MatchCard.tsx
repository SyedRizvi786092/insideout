import { Link } from 'react-router-dom';
import { ArrowRight, ChevronRight } from 'lucide-react';
import { MatchStatus } from '@/types/cricket';
import type { Match } from '@/types/cricket';
import { oversToString, resolveInningsTeams } from '@/lib/cricket';

export function MatchStatusBadge({
  status,
  currentInnings,
}: {
  status: MatchStatus;
  currentInnings: 1 | 2;
}) {
  if (status === MatchStatus.InningsBreak) {
    return (
      <span className="bg-amber-500/20 text-amber-300 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full">
        INNINGS BREAK
      </span>
    );
  }
  if (status === MatchStatus.Setup) {
    return (
      <span className="bg-sky-500/20 text-sky-300 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full">
        {currentInnings === 2 ? '2ND INN SETUP' : 'SETUP'}
      </span>
    );
  }
  if (status === MatchStatus.Completed) {
    return (
      <span className="bg-emerald-500/20 text-emerald-300 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full">
        COMPLETED
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 bg-red-500/20 text-red-400 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full">
      <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />
      LIVE
    </span>
  );
}

function getMatchBattingTeamName(match: Match): string {
  const { first, second } = resolveInningsTeams(match.toss);
  const key = match.currentInnings === 2 ? second : first;
  return match[key].name;
}

export function LiveMatchCard({
  match,
  canScore,
  variant = 'home',
}: {
  match: Match;
  canScore: boolean;
  variant?: 'home' | 'live';
}) {
  const battingTeamName = getMatchBattingTeamName(match);
  const isHome = variant === 'home';

  return (
    <div
      className={
        isHome
          ? 'bg-gray-800/60 hover:bg-gray-800 border border-gray-700/80 rounded-xl p-3.5 transition-colors flex flex-col gap-2.5'
          : 'bg-gray-900 border border-gray-800 rounded-xl p-4 flex flex-col gap-3'
      }
    >
      <div className="flex justify-between items-center">
        <div className="flex items-center gap-2">
          <MatchStatusBadge status={match.status} currentInnings={match.currentInnings} />
          <span className="text-xs text-gray-400">{match.settings.totalOvers} ov</span>
        </div>
        {isHome && (
          <Link
            to={`/match/${match.id}`}
            className="text-xs text-gray-400 hover:text-white flex items-center gap-0.5"
          >
            View <ChevronRight className="w-3.5 h-3.5" />
          </Link>
        )}
      </div>

      <div className="flex justify-between items-center gap-3">
        <div className="min-w-0">
          <p className={isHome ? 'text-sm font-semibold text-gray-200 truncate' : 'text-base font-bold text-white truncate'}>
            {match.team1.name} vs {match.team2.name}
          </p>
          <p className={isHome ? 'text-base font-bold text-white mt-0.5' : 'text-lg font-bold text-emerald-400 mt-0.5'}>
            {battingTeamName}: {match.score.runs}/{match.score.wickets}
            <span className="text-xs text-gray-400 font-normal ml-1">
              ({oversToString(match.score.overs)} ov)
            </span>
          </p>
          {match.currentInnings === 2 && match.score.target && (
            <p className="text-xs text-amber-300/90 mt-0.5">
              Target: {match.score.target}
            </p>
          )}
        </div>
        <div className="text-right shrink-0">
          <p className="text-[10px] text-gray-400 uppercase tracking-wider">CRR</p>
          <p className="text-sm font-semibold text-emerald-400">
            {match.score.currentRunRate.toFixed(2)}
          </p>
        </div>
      </div>

      {isHome ? (
        canScore && (
          <div className="pt-2 border-t border-gray-700/60 flex gap-2">
            <Link
              to={`/match/${match.id}`}
              className="flex-1 flex items-center justify-center gap-1 bg-emerald-600 hover:bg-emerald-500 text-white font-bold py-1.5 rounded-lg text-xs transition-colors"
            >
              Resume Scoring <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        )
      ) : (
        <div className="flex gap-2 pt-2 border-t border-gray-800">
          {canScore ? (
            <Link
              to={`/match/${match.id}`}
              className="flex-1 flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold py-2 rounded-lg text-sm transition-colors"
            >
              Resume Scoring <ArrowRight className="w-4 h-4" />
            </Link>
          ) : (
            <Link
              to={`/match/${match.id}`}
              className="flex-1 flex items-center justify-center bg-gray-800 hover:bg-gray-700 text-gray-200 font-medium py-2 rounded-lg text-sm transition-colors text-center"
            >
              View Scorecard
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
