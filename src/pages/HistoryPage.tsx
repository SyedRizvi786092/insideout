import { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { History, Trophy, ChevronRight, Loader2, RefreshCw } from 'lucide-react';
import { getCompletedMatches } from '@/lib/firestore-service';
import type { Match } from '@/types/cricket';
import PageContainer from '@/components/layout/PageContainer';
import { MatchStatusBadge } from '@/components/match/MatchCard';

function formatMatchDate(date: Date): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(date);
  } catch {
    return '';
  }
}

export default function HistoryPage() {
  const [matches, setMatches] = useState<Match[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadHistory = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await getCompletedMatches();
      setMatches(data);
    } catch (err: any) {
      console.error('Failed to load match history:', err);
      setError(err?.message || 'Failed to load match history');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    getCompletedMatches()
      .then((data) => {
        if (active) {
          setMatches(data);
          setLoading(false);
        }
      })
      .catch((err: any) => {
        console.error('Failed to load match history:', err);
        if (active) {
          setError(err?.message || 'Failed to load match history');
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <PageContainer className="flex flex-col gap-4 pb-20">
      <div className="flex items-center justify-between pt-2">
        <h1 className="text-2xl font-bold text-white flex items-center gap-2">
          <History className="w-6 h-6 text-emerald-500" />
          Match History
        </h1>
        {!loading && (
          <button
            type="button"
            onClick={loadHistory}
            aria-label="Refresh match history"
            className="p-2 text-gray-400 hover:text-white rounded-lg hover:bg-gray-800/60 transition-colors"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        )}
      </div>

      {loading && (
        <div className="rounded-xl bg-gray-900 border border-gray-800 p-8 flex flex-col items-center justify-center gap-2">
          <Loader2 className="w-6 h-6 animate-spin text-emerald-500" />
          <p className="text-sm text-gray-400">Loading completed matches...</p>
        </div>
      )}

      {!loading && error && (
        <div className="rounded-xl bg-red-950/30 border border-red-800/40 p-6 text-center">
          <p className="text-sm text-red-300 mb-3">{error}</p>
          <button
            type="button"
            onClick={loadHistory}
            className="inline-flex items-center gap-1.5 bg-gray-800 hover:bg-gray-700 text-white text-xs font-semibold px-4 py-2 rounded-lg transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry
          </button>
        </div>
      )}

      {!loading && !error && matches.length === 0 && (
        <div className="rounded-xl bg-gray-900 border border-dashed border-gray-800 p-8 text-center">
          <Trophy className="w-8 h-8 text-gray-600 mx-auto mb-2" />
          <p className="text-sm text-gray-300 font-medium">No completed matches yet</p>
          <p className="text-xs text-gray-500 mt-1">
            Finished matches will appear here with full scorecards.
          </p>
          <Link
            to="/match/new"
            className="inline-block mt-4 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold px-4 py-2 rounded-lg transition-colors"
          >
            Start New Match
          </Link>
        </div>
      )}

      {!loading && !error && matches.length > 0 && (
        <div className="flex flex-col gap-3">
          {matches.map((match) => (
            <Link
              key={match.id}
              to={`/match/${match.id}`}
              className="bg-gray-900 hover:bg-gray-800/80 border border-gray-800 rounded-xl p-4 flex flex-col gap-2.5 transition-colors"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <MatchStatusBadge status={match.status} currentInnings={match.currentInnings} />
                  <span className="text-xs text-gray-500">
                    {match.settings.totalOvers} ov
                  </span>
                </div>
                <span className="text-xs text-gray-500">
                  {formatMatchDate(match.updatedAt)}
                </span>
              </div>

              <div>
                <h2 className="text-base font-bold text-white">
                  {match.team1.name} vs {match.team2.name}
                </h2>
                <p className="text-sm font-semibold text-emerald-400 mt-1">
                  {match.result?.resultText || 'Match completed'}
                </p>
              </div>

              <div className="pt-2 border-t border-gray-800 flex items-center justify-between text-xs text-gray-400">
                <span>View full scorecard &amp; overs</span>
                <ChevronRight className="w-4 h-4 text-gray-500" />
              </div>
            </Link>
          ))}
        </div>
      )}
    </PageContainer>
  );
}
