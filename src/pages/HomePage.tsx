import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuthStore } from '@/stores/authStore';
import { onLiveMatchesSnapshot } from '@/lib/firestore-service';
import type { Match } from '@/types/cricket';
import PageContainer from '@/components/layout/PageContainer';
import { LiveMatchCard } from '@/components/match/MatchCard';
import { Plus, Trophy, Zap, ChevronRight } from 'lucide-react';

export default function HomePage() {
  const { user, isScorer } = useAuthStore();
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

  const isGuest = !user || user.isAnonymous;

  return (
    <PageContainer className="flex flex-col gap-5 pb-20 pt-4">
      {/* App Title */}
      <div className="text-center">
        <h1 className="text-2xl font-bold text-white tracking-tight">
          🏏 InsideOut
        </h1>
        <p className="text-sm text-gray-400 mt-1">
          Live scoring &amp; match tracking
        </p>
      </div>

      {/* ── Live Matches (moved above Start button) ──────── */}
      <section className="rounded-xl bg-gray-900 border border-gray-800 p-4">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-base font-semibold text-gray-200 flex items-center gap-2">
            <Zap className="w-4 h-4 text-red-400" />
            Live Matches
          </h2>
          {liveMatches.length > 0 && (
            <span className="text-xs text-gray-500">
              {liveMatches.length} match{liveMatches.length !== 1 && 'es'}
            </span>
          )}
        </div>

        {liveMatches.length > 0 ? (
          <div className="flex flex-col gap-2.5">
            {liveMatches.map((match) => {
              const canScore = isScorer(match.scorerId) || match.id === activeMatchId;
              return (
                <LiveMatchCard
                  key={match.id}
                  match={match}
                  canScore={canScore}
                  variant="home"
                />
              );
            })}
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-gray-800 p-6 text-center">
            <p className="text-sm text-gray-500">No live matches in progress</p>
            <p className="text-xs text-gray-600 mt-1">
              Start a match to see it here
            </p>
          </div>
        )}
      </section>

      {/* Action Buttons */}
      <div className="flex flex-col gap-3">
        <Link
          to="/match/new"
          className="flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl px-6 py-4 text-lg font-semibold w-full text-center transition-colors active:scale-[0.98]"
        >
          <Plus className="w-5 h-5" />
          Start New Match
        </Link>
        <button
          type="button"
          className="flex items-center justify-center gap-2 border-2 border-emerald-600/50 text-emerald-400 hover:bg-emerald-600/10 rounded-xl px-6 py-4 text-lg font-semibold w-full text-center transition-colors active:scale-[0.98] opacity-60 cursor-not-allowed"
          disabled
        >
          <Trophy className="w-5 h-5" />
          Start New Series
        </button>
      </div>

      {/* Guest Registration Banner */}
      {isGuest && (
        <div className="bg-gradient-to-r from-emerald-900/40 to-emerald-800/20 border border-emerald-700/30 rounded-xl p-4">
          <p className="text-sm text-emerald-200 font-medium">
            Want to track your stats?
          </p>
          <p className="text-xs text-emerald-300/70 mt-0.5">
            Sign in with Google to register as a player and build your cricket profile.
          </p>
          <Link
            to="/profile"
            className="inline-flex items-center gap-1 mt-2 text-xs font-semibold text-emerald-400 hover:text-emerald-300 transition-colors"
          >
            Sign In &amp; Register <ChevronRight className="w-3 h-3" />
          </Link>
        </div>
      )}
    </PageContainer>
  );
}
