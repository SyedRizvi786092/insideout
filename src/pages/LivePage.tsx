import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuthStore } from '@/stores/authStore';
import { onLiveMatchesSnapshot } from '@/lib/firestore-service';
import type { Match } from '@/types/cricket';
import PageContainer from '@/components/layout/PageContainer';
import { LiveMatchCard } from '@/components/match/MatchCard';
import { Swords, Plus } from 'lucide-react';

export default function LivePage() {
  const { isScorer } = useAuthStore();
  const [liveMatches, setLiveMatches] = useState<Match[]>([]);
  const [activeMatchId] = useState<string | null>(() => {
    try {
      return localStorage.getItem('cricket_active_match_id');
    } catch {
      return null;
    }
  });

  useEffect(() => {
    const unsub = onLiveMatchesSnapshot((matches) => {
      setLiveMatches(matches);
    });
    return () => unsub();
  }, []);

  return (
    <PageContainer className="flex flex-col gap-4 pb-20">
      <div className="flex items-center justify-between pt-2">
        <h1 className="text-2xl font-bold text-white flex items-center gap-2">
          <Swords className="w-6 h-6 text-emerald-500" />
          Live Matches
        </h1>
        <Link
          to="/match/new"
          className="flex items-center gap-1 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold px-3 py-1.5 rounded-lg transition-colors"
        >
          <Plus className="w-4 h-4" /> New
        </Link>
      </div>

      {liveMatches.length > 0 ? (
        <div className="flex flex-col gap-3">
          {liveMatches.map((match) => {
            const canScore = isScorer(match.scorerId) || match.id === activeMatchId;
            return (
              <LiveMatchCard
                key={match.id}
                match={match}
                canScore={canScore}
                variant="live"
              />
            );
          })}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-gray-800 p-8 text-center bg-gray-900/50">
          <p className="text-sm text-gray-400 font-medium">No live matches in progress</p>
          <p className="text-xs text-gray-500 mt-1">
            Start a new match to track live scores.
          </p>
          <Link
            to="/match/new"
            className="inline-flex items-center gap-1.5 mt-4 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold px-4 py-2 rounded-lg transition-colors"
          >
            <Plus className="w-4 h-4" /> Start Match
          </Link>
        </div>
      )}
    </PageContainer>
  );
}
