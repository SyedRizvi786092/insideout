import { useEffect, useState, useCallback, useRef } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { Drawer } from 'vaul';
import { ArrowLeft, Share2, Undo2, UserMinus, ArrowLeftRight, X, Trophy, Play, Eye, Home } from 'lucide-react';
import { useMatchStore } from '@/stores/matchStore';
import { useScoringStore } from '@/stores/scoringStore';
import { useAuthStore } from '@/stores/authStore';
import { EMPTY_LIFETIME_STATS, MatchStatus, ExtraType, WicketType } from '@/types/cricket';
import type { ActiveBatsmanInfo, ActiveBowlerInfo, Innings, Match, Player } from '@/types/cricket';
import { cn } from '@/lib/utils';
import { startMatch, updateMatch, getAllPlayers, createPlayer, updateInnings } from '@/lib/firestore-service';
import {
  oversToString,
  createPartnershipEntry,
  resolveInningsTeams,
  calculateRequiredRunRate,
  hasBatsmanBatted,
  normalizePlayerName,
} from '@/lib/cricket';
import Scorecard from '@/components/match/Scorecard';
import OversList from '@/components/match/OversList';

// ─── Types ──────────────────────────────────────────────────────────────────

type ScoringTab = 'live' | 'scorecard' | 'overs';

// ─── Helpers ────────────────────────────────────────────────────────────────

function BallBubble({ display, isWicket, isBoundary, isExtra }: {
  display: string; isWicket: boolean; isBoundary: boolean; isExtra: boolean;
}) {
  const bg = isWicket
    ? 'bg-red-500 text-white'
    : display === '6'
    ? 'bg-violet-500 text-white'
    : display === '4'
    ? 'bg-blue-500 text-white'
    : isExtra
    ? 'bg-orange-500 text-white'
    : display === '0'
    ? 'bg-gray-700 text-gray-400'
    : 'bg-gray-600 text-white';

  return (
    <div className={cn('w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0', bg)}>
      {display === '0' ? '·' : display}
    </div>
  );
}

// ─── Player Resolution ──────────────────────────────────────────────────────

async function resolvePlayer(
  name: string,
  dbPlayers: Player[],
  onPlayerCreated?: (player: Player) => void,
): Promise<{ id: string; name: string }> {
  const trimmed = name.trim();
  const existing = dbPlayers.find(
    (p) => p.name.toLowerCase() === trimmed.toLowerCase()
  );
  if (existing) return { id: existing.id, name: existing.name };
  const newId = await createPlayer(trimmed);
  onPlayerCreated?.({
    id: newId,
    name: trimmed,
    linkedUserId: null,
    photoURL: null,
    isRegistered: false,
    createdAt: new Date(),
    lifetimeStats: EMPTY_LIFETIME_STATS,
  });
  return { id: newId, name: trimmed };
}

// ─── PlayerNameInput (with autocomplete) ────────────────────────────────────

function PlayerNameInput({
  value,
  onChange,
  placeholder,
  dbPlayers,
  className,
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  dbPlayers: Player[];
  className?: string;
  autoFocus?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const focusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (focusTimerRef.current) clearTimeout(focusTimerRef.current);
      if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
    };
  }, []);

  // Exclude exact matches so the dropdown closes as soon as a suggestion is selected.
  const filtered = dbPlayers.filter(
    (p) =>
      p.name.toLowerCase().includes(value.toLowerCase()) &&
      p.name.toLowerCase() !== value.toLowerCase()
  );

  return (
    <div className="relative">
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={(e) => {
          setFocused(true);
          const target = e.target;
          if (focusTimerRef.current) clearTimeout(focusTimerRef.current);
          focusTimerRef.current = setTimeout(() => {
            if (typeof target.scrollIntoView === 'function') {
              target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }
          }, 300);
        }}
        onBlur={() => {
          if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
          blurTimerRef.current = setTimeout(() => setFocused(false), 200);
        }}
        placeholder={placeholder}
        autoFocus={autoFocus}
        className={cn(
          'w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-white focus:outline-none focus:border-emerald-500 text-base',
          className
        )}
      />
      {focused && value && filtered.length > 0 && (
        <div className="absolute top-full left-0 right-0 mt-1 bg-gray-800 border border-gray-700 rounded-xl shadow-xl z-20 max-h-40 overflow-y-auto">
          {filtered.map((p) => (
            <div
              key={p.id}
              onClick={() => onChange(p.name)}
              className="px-4 py-2.5 text-white hover:bg-gray-700 text-sm cursor-pointer"
            >
              {p.name}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Match Initialization Modal ─────────────────────────────────────────────

function OpeningPlayersModal({
  isOpen,
  match,
  currentInnings,
  innings1,
  innings2,
  onComplete,
  dbPlayers,
  onPlayerCreated,
}: {
  isOpen: boolean;
  match: Match;
  currentInnings: Innings;
  innings1?: Innings | null;
  innings2?: Innings | null;
  onComplete: () => void;
  dbPlayers: Player[];
  onPlayerCreated: (player: Player) => void;
}) {
  const [step, setStep] = useState<'striker' | 'nonStriker' | 'bowler'>('striker');
  const [strikerName, setStrikerName] = useState('');
  const [nonStrikerName, setNonStrikerName] = useState('');
  const [bowlerName, setBowlerName] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');

  const isSecondInnings = currentInnings.inningsNumber === 2;
  const battingTeamName =
    currentInnings.battingTeam === 'team1' ? match.team1.name : match.team2.name;
  const bowlingTeamName =
    currentInnings.bowlingTeam === 'team1' ? match.team1.name : match.team2.name;

  const activeTeamKey = step === 'bowler' ? currentInnings.bowlingTeam : currentInnings.battingTeam;
  const activeTeamName = step === 'bowler' ? bowlingTeamName : battingTeamName;
  const activeTeamIds = match[activeTeamKey].playerIds;
  const quickPickPlayers = dbPlayers.filter((p) => {
    if (!activeTeamIds.includes(p.id)) return false;
    if (
      step !== 'bowler' &&
      hasBatsmanBatted({
        candidateName: p.name,
        candidateId: p.id,
        currentInnings,
        innings1,
        innings2,
      })
    ) {
      return false;
    }
    if (step === 'nonStriker' && normalizePlayerName(p.name) === normalizePlayerName(strikerName)) {
      return false;
    }
    return true;
  });

  const currentName = step === 'striker' ? strikerName : step === 'nonStriker' ? nonStrikerName : bowlerName;
  const setCurrentName = step === 'striker' ? setStrikerName : step === 'nonStriker' ? setNonStrikerName : setBowlerName;

  const inlineValidationError =
    step !== 'bowler' && currentName.trim()
      ? step === 'nonStriker' && normalizePlayerName(nonStrikerName) === normalizePlayerName(strikerName)
        ? 'Non-striker must be different from striker'
        : hasBatsmanBatted({
            candidateName: currentName,
            currentInnings,
            innings1,
            innings2,
          })
        ? 'This batsman has already batted in this match.'
        : ''
      : '';

  const handleConfirm = async () => {
    if (inlineValidationError) return;
    if (step === 'striker') {
      if (!strikerName.trim()) return;
      setError('');
      setStep('nonStriker');
      return;
    }
    if (step === 'nonStriker') {
      if (!nonStrikerName.trim()) return;
      if (normalizePlayerName(nonStrikerName) === normalizePlayerName(strikerName)) {
        setError('Non-striker must be different from striker');
        return;
      }
      setError('');
      setStep('bowler');
      return;
    }

    // step === 'bowler'
    if (!bowlerName.trim()) return;
    setIsSubmitting(true);
    setError('');

    try {
      const strikerPlayer = await resolvePlayer(strikerName, dbPlayers, onPlayerCreated);
      const nonStrikerPlayer = await resolvePlayer(nonStrikerName, dbPlayers, onPlayerCreated);
      const bowlerPlayer = await resolvePlayer(bowlerName, dbPlayers, onPlayerCreated);

      const strikerInfo: ActiveBatsmanInfo = {
        id: strikerPlayer.id,
        name: strikerPlayer.name,
        runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0,
      };
      const nonStrikerInfo: ActiveBatsmanInfo = {
        id: nonStrikerPlayer.id,
        name: nonStrikerPlayer.name,
        runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0,
      };
      const bowlerInfo: ActiveBowlerInfo = {
        id: bowlerPlayer.id,
        name: bowlerPlayer.name,
        overs: 0, maidens: 0, runsConceded: 0, wickets: 0, economyRate: 0,
      };

      // Add players to team's playerIds if not already there
      const battingTeamKey = currentInnings.battingTeam;
      const bowlingTeamKey = currentInnings.bowlingTeam;
      const battingIds = [...match[battingTeamKey].playerIds];
      const bowlingIds = [...match[bowlingTeamKey].playerIds];

      if (!battingIds.includes(strikerPlayer.id)) battingIds.push(strikerPlayer.id);
      if (!battingIds.includes(nonStrikerPlayer.id)) battingIds.push(nonStrikerPlayer.id);
      if (!bowlingIds.includes(bowlerPlayer.id)) bowlingIds.push(bowlerPlayer.id);

      // Write opening cards and partnership before marking status Live so live scoring sees initialized cards immediately
      await updateInnings(match.id, currentInnings.inningsNumber, {
        battingCard: [
          {
            playerId: strikerPlayer.id,
            playerName: strikerPlayer.name,
            runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0,
            isOut: false, howOut: 'not out', battingPosition: 1,
          },
          {
            playerId: nonStrikerPlayer.id,
            playerName: nonStrikerPlayer.name,
            runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0,
            isOut: false, howOut: 'not out', battingPosition: 2,
          },
        ],
        bowlingCard: [
          {
            playerId: bowlerPlayer.id,
            playerName: bowlerPlayer.name,
            overs: 0, maidens: 0, runsConceded: 0, wickets: 0, economyRate: 0,
          },
        ],
        partnerships: [
          createPartnershipEntry({
            wicketNumber: 1,
            batter1: strikerPlayer,
            batter2: nonStrikerPlayer,
            startTeamScore: 0,
          }),
        ],
      });

      await updateMatch(match.id, {
        [battingTeamKey]: { ...match[battingTeamKey], playerIds: battingIds },
        [bowlingTeamKey]: { ...match[bowlingTeamKey], playerIds: bowlingIds },
      });

      await startMatch(match.id, strikerInfo, nonStrikerInfo, bowlerInfo);

      setIsSubmitting(false);
      onComplete();
    } catch (err) {
      console.error('Failed to initialize match:', err);
      setError('Failed to start match. Please try again.');
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-gray-950/95 z-50 flex items-end justify-center">
      <div className="bg-gray-900 rounded-t-2xl p-5 w-full max-w-lg max-h-[92dvh] overflow-y-auto">
        <div className="mx-auto w-12 h-1 rounded-full bg-gray-700 mb-4" />

        {isSecondInnings && (
          <div className="flex items-center justify-between bg-emerald-950/60 border border-emerald-700/40 rounded-lg px-3 py-1.5 mb-3 text-xs">
            <span className="text-emerald-400 font-semibold uppercase tracking-wider">2nd Innings</span>
            {match.score.target && (
              <span className="text-gray-300">
                Target: <span className="text-white font-bold">{match.score.target}</span>
              </span>
            )}
          </div>
        )}

        {/* Step indicator */}
        <div className="flex items-center gap-2 mb-4">
          {['Striker', 'Non-Striker', 'Bowler'].map((label, i) => {
            const currentStepIndex = step === 'striker' ? 0 : step === 'nonStriker' ? 1 : 2;
            return (
              <div key={label} className="flex items-center gap-2 flex-1">
                <div
                  className={cn(
                    'w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center',
                    i < currentStepIndex
                      ? 'bg-emerald-600 text-white'
                      : i === currentStepIndex
                      ? 'bg-emerald-500 text-white'
                      : 'bg-gray-700 text-gray-400'
                  )}
                >
                  {i < currentStepIndex ? '✓' : i + 1}
                </div>
                <span
                  className={cn(
                    'text-xs',
                    i === currentStepIndex ? 'text-white font-medium' : 'text-gray-500'
                  )}
                >
                  {label}
                </span>
              </div>
            );
          })}
        </div>

        <h2 className="text-lg font-bold text-white mb-1">
          {step === 'striker' && 'Who is the Striker?'}
          {step === 'nonStriker' && 'Who is the Non-Striker?'}
          {step === 'bowler' && 'Who is the Opening Bowler?'}
        </h2>
        <p className="text-sm text-gray-400 mb-4">
          {step === 'bowler' ? `From ${bowlingTeamName}` : `From ${battingTeamName}`}
        </p>

        {/* Already entered names */}
        {step === 'nonStriker' && (
          <div className="bg-gray-800/50 rounded-lg px-3 py-2 mb-3 text-sm">
            <span className="text-gray-500">Striker: </span>
            <span className="text-emerald-400 font-medium">{strikerName}</span>
          </div>
        )}
        {step === 'bowler' && (
          <div className="bg-gray-800/50 rounded-lg px-3 py-2 mb-3 text-sm space-y-1">
            <div>
              <span className="text-gray-500">Striker: </span>
              <span className="text-emerald-400 font-medium">{strikerName}</span>
            </div>
            <div>
              <span className="text-gray-500">Non-Striker: </span>
              <span className="text-emerald-400 font-medium">{nonStrikerName}</span>
            </div>
          </div>
        )}

        {/* Input with autocomplete */}
        <div className="mb-3">
          <PlayerNameInput
            value={currentName}
            onChange={(val) => {
              setCurrentName(val);
              if (error) setError('');
            }}
            placeholder="Enter player name..."
            dbPlayers={dbPlayers}
            autoFocus
          />
          {(inlineValidationError || error) && (
            <p className="text-sm text-red-400 mt-2" role="alert">
              {inlineValidationError || error}
            </p>
          )}
        </div>

        {quickPickPlayers.length > 0 && (
          <div className="mb-3">
            <p className="text-[11px] text-gray-500 mb-1.5">{activeTeamName} players:</p>
            <div className="flex flex-wrap gap-1.5">
              {quickPickPlayers.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setCurrentName(p.name);
                    if (error) setError('');
                  }}
                  className={cn(
                    'px-2.5 py-1 rounded-full text-xs border transition-colors',
                    currentName.trim().toLowerCase() === p.name.toLowerCase()
                      ? 'bg-emerald-600/20 border-emerald-500 text-emerald-300'
                      : 'bg-gray-800 border-gray-700 text-gray-300 hover:bg-gray-700',
                  )}
                >
                  {p.name}
                </button>
              ))}
            </div>
          </div>
        )}

        <button
          onClick={handleConfirm}
          onKeyDown={(e) => e.key === 'Enter' && handleConfirm()}
          disabled={isSubmitting || !currentName.trim() || Boolean(inlineValidationError)}
          className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3.5 rounded-xl disabled:opacity-40 transition-colors"
        >
          {isSubmitting
            ? isSecondInnings
              ? 'Starting 2nd Innings...'
              : 'Starting Match...'
            : step === 'bowler'
            ? isSecondInnings
              ? 'Start 2nd Innings'
              : 'Start Scoring'
            : 'Next'}
        </button>

        {step !== 'striker' && !isSubmitting && (
          <button
            onClick={() => setStep(step === 'bowler' ? 'nonStriker' : 'striker')}
            className="w-full text-gray-400 hover:text-white text-sm mt-2 py-2"
          >
            ← Back
          </button>
        )}
      </div>
    </div>
  );
}

// ─── Main Scoring Page ──────────────────────────────────────────────────────

export default function ScoringPage() {
  const { matchId } = useParams<{ matchId: string }>();
  const navigate = useNavigate();
  const location = useLocation();

  const { match, innings1, innings2, currentInnings, loading, error, subscribeToMatch, clear } = useMatchStore();
  const {
    pendingNewBowler,
    undoDepth,
    recordBall,
    undoLastBall,
    syncBallSequence,
    startSecondInnings,
    retireHurt,
    bringInBatsman,
    selectNewBowler,
    swapBatsmen,
    showWicketModal,
    showNewBatsmanModal,
    showNewBowlerModal,
    toggleWicketModal,
    closeWicketModal,
    toggleNewBowlerModal,
    clearPendingNewBowler,
    reset: resetScoring,
  } = useScoringStore();
  const { isScorer } = useAuthStore();

  // ── Tab ────────────────────────────────────────────────────────────────────
  const [activeTab, setActiveTab] = useState<ScoringTab>('live');

  // ── Local state ──────────────────────────────────────────────────────────
  const [extraType, setExtraType] = useState<ExtraType | null>(null);
  const [showExtrasModal, setShowExtrasModal] = useState(false);

  // Wicket modal state
  const [wicketType, setWicketType] = useState<WicketType>(WicketType.Bowled);
  const [fielderName, setFielderName] = useState('');
  const [batsmanOutId, setBatsmanOutId] = useState('');
  // Run Out extras
  const [runOutEnd, setRunOutEnd] = useState<'batting' | 'bowling'>('batting');
  const [runsBefore, setRunsBefore] = useState(0);

  const [scoringError, setScoringError] = useState('');
  const [isSubmittingWicket, setIsSubmittingWicket] = useState(false);
  const [isSubmittingBatsman, setIsSubmittingBatsman] = useState(false);
  const [isSubmittingBowler, setIsSubmittingBowler] = useState(false);
  const [isStartingSecondInnings, setIsStartingSecondInnings] = useState(false);
  const [newPlayerName, setNewPlayerName] = useState('');
  const [newBatsmanError, setNewBatsmanError] = useState('');
  const [newBowlerName, setNewBowlerName] = useState('');
  const [dbPlayers, setDbPlayers] = useState<Player[]>([]);
  const [showInitModal, setShowInitModal] = useState(false);

  const handlePlayerCreated = useCallback((player: Player) => {
    setDbPlayers((prev) => (prev.some((p) => p.id === player.id) ? prev : [...prev, player]));
  }, []);

  // ── Subscribe ────────────────────────────────────────────────────────────
  useEffect(() => {
    if (matchId) subscribeToMatch(matchId);
    return () => {
      clear();
      resetScoring();
    };
  }, [matchId, subscribeToMatch, clear, resetScoring]);

  const currentInningsNum = match?.currentInnings;
  useEffect(() => {
    if (matchId && currentInningsNum) {
      const legalBalls = useMatchStore.getState().match?.score.legalBallsCount;
      syncBallSequence(matchId, currentInningsNum, legalBalls);
    }
  }, [matchId, currentInningsNum, syncBallSequence]);

  useEffect(() => {
    getAllPlayers().then(setDbPlayers).catch(() => {});
  }, []);

  // Show init modal ONLY when match is in Setup state (before first ball of current innings).
  // Do NOT use !match.striker here — that would reopen this modal after every wicket.
  useEffect(() => {
    if (match && !loading) {
      const inningsAligned = !currentInnings || currentInnings.inningsNumber === match.currentInnings;
      setShowInitModal(match.status === MatchStatus.Setup && inningsAligned);
    }
  }, [match, loading, currentInnings]);

  // Auto-set batsmanOut to striker when wicket modal opens (for non-RunOut types)
  useEffect(() => {
    if (showWicketModal && match?.striker) {
      setBatsmanOutId(match.striker.id);
      setWicketType(WicketType.Bowled);
      setFielderName('');
      setRunOutEnd('batting');
      setRunsBefore(0);
    }
  }, [showWicketModal, match?.striker]);

  // Keep active match updated in localStorage for quick resume
  useEffect(() => {
    if (match) {
      try {
        if (match.status === MatchStatus.Completed || match.status === MatchStatus.Abandoned) {
          localStorage.removeItem('cricket_active_match_id');
        } else {
          localStorage.setItem('cricket_active_match_id', match.id);
        }
      } catch (e) {
        console.warn('localStorage error:', e);
      }
    }
  }, [match]);

  // ── Guards ───────────────────────────────────────────────────────────────
  if (loading) {
    return (
      <div className="flex h-dvh items-center justify-center bg-gray-950 text-white">
        <div className="text-center">
          <div className="w-8 h-8 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
          <p className="text-gray-400">Loading match...</p>
        </div>
      </div>
    );
  }

  if (error || !match) {
    return (
      <div className="flex h-dvh items-center justify-center bg-gray-950">
        <div className="text-center px-8">
          <p className="text-red-400 text-lg mb-2">{error || 'Match not found'}</p>
          <button onClick={() => navigate('/')} className="text-emerald-400 text-sm underline">
            Go Home
          </button>
        </div>
      </div>
    );
  }

  if (!currentInnings) {
    return (
      <div className="flex h-dvh items-center justify-center bg-gray-950">
        <p className="text-gray-400">Waiting for innings data...</p>
      </div>
    );
  }

  // ── Permissions & Ready State ─────────────────────────────────────────────
  const canScore = isScorer(match.scorerId);
  const isReady = canScore && !!(match.striker && match.nonStriker && match.currentBowler && match.status === MatchStatus.Live);
  const canUndo = canScore && undoDepth < 3 && !!match.lastBallId;

  const handleStartSecondInnings = async () => {
    if (!canScore || isStartingSecondInnings) return;
    setScoringError('');
    setIsStartingSecondInnings(true);
    try {
      await startSecondInnings(match.id, match, innings1 ?? currentInnings);
    } catch (err: any) {
      setScoringError(err?.message || 'Failed to start 2nd innings');
    } finally {
      setIsStartingSecondInnings(false);
    }
  };

  const handleUndo = async () => {
    if (!canUndo) return;
    setScoringError('');
    try {
      await undoLastBall(match.id, match);
    } catch (err: any) {
      setScoringError(err?.message || 'Failed to undo last ball');
    }
  };

  // ── Handlers ──────────────────────────────────────────────────────────────
  const handleRun = async (runs: number) => {
    if (!isReady) return;
    setScoringError('');
    try {
      await recordBall({
        matchId: match.id,
        match,
        innings: currentInnings,
        runsBat: runs,
        extras: { type: null, runs: 0 },
        isWicket: false,
        dismissal: null,
      });
    } catch (err: any) {
      setScoringError(err.message || 'Failed to record ball');
    }
  };

  const handleExtraTap = async (type: ExtraType) => {
    if (!isReady) return;
    setScoringError('');
    if (type === ExtraType.Wide) {
      try {
        await recordBall({
          matchId: match.id,
          match,
          innings: currentInnings,
          runsBat: 0,
          extras: { type: ExtraType.Wide, runs: 1 },
          isWicket: false,
          dismissal: null,
        });
      } catch (err: any) {
        setScoringError(err.message || 'Failed to record wide');
      }
    } else {
      setExtraType(type);
      setShowExtrasModal(true);
    }
  };

  const submitExtra = async (runs: number) => {
    const activeExtra = extraType;
    if (!activeExtra || !isReady) return;
    setShowExtrasModal(false);
    setExtraType(null);
    try {
      await recordBall({
        matchId: match.id,
        match,
        innings: currentInnings,
        runsBat: activeExtra === ExtraType.NoBall ? runs : 0,
        extras: {
          type: activeExtra,
          runs: activeExtra === ExtraType.NoBall ? 1 : runs,
        },
        isWicket: false,
        dismissal: null,
      });
    } catch (err: any) {
      setScoringError(err.message || 'Failed to record extra');
    }
  };

  const submitWicket = async () => {
    if (!isReady || isSubmittingWicket) return;
    // For non-RunOut: striker is always out (batsmanOutId already set to striker.id in useEffect)
    // For RunOut: batsmanOutId comes from the "Who is out?" selector
    const actualRunsBat = wicketType === WicketType.RunOut ? runsBefore : 0;
    setIsSubmittingWicket(true);
    try {
      await recordBall({
        matchId: match.id,
        match,
        innings: currentInnings,
        runsBat: actualRunsBat,
        extras: { type: null, runs: 0 },
        isWicket: true,
        dismissal: {
          type: wicketType,
          batsmanOutId,
          fielderId: fielderName.trim() || null,
          newBatsmanId: null,
          ...(wicketType === WicketType.RunOut ? { runOutEnd } : {}),
        },
      });
    } catch (err: any) {
      setScoringError(err.message || 'Failed to record wicket');
    } finally {
      setIsSubmittingWicket(false);
    }
    closeWicketModal();
    setFielderName('');
    setWicketType(WicketType.Bowled);
  };

  const duplicateBatsmanError =
    showNewBatsmanModal &&
    newPlayerName.trim() &&
    hasBatsmanBatted({
      candidateName: newPlayerName,
      currentInnings,
      innings1,
      innings2,
      striker: match.striker,
      nonStriker: match.nonStriker,
    })
      ? 'This batsman has already batted in this match.'
      : '';

  const eligibleNewBatsmanDbPlayers = dbPlayers.filter(
    (p) =>
      !hasBatsmanBatted({
        candidateName: p.name,
        candidateId: p.id,
        currentInnings,
        innings1,
        innings2,
        striker: match.striker,
        nonStriker: match.nonStriker,
      }),
  );

  const confirmNewBatsman = async () => {
    const trimmed = newPlayerName.trim();
    if (!trimmed || isSubmittingBatsman || duplicateBatsmanError) return;
    setNewBatsmanError('');
    setIsSubmittingBatsman(true);
    try {
      const player = await resolvePlayer(trimmed, dbPlayers, handlePlayerCreated);

      await bringInBatsman({
        matchId: match.id,
        match,
        innings: currentInnings,
        player,
      });

      setNewPlayerName('');
      setNewBatsmanError('');

      // Bug #10 fix: if over ended on the same ball as wicket, open bowler modal now
      if (pendingNewBowler) {
        clearPendingNewBowler();
        setTimeout(() => toggleNewBowlerModal(), 100);
      }
    } catch (err: any) {
      console.error('Failed to add batsman:', err);
      setNewBatsmanError(err?.message || 'Failed to add batsman');
    } finally {
      setIsSubmittingBatsman(false);
    }
  };

  const resumeRetiredBatsman = async (card: { playerId: string; playerName: string }) => {
    if (isSubmittingBatsman) return;
    setNewBatsmanError('');
    setIsSubmittingBatsman(true);
    try {
      await bringInBatsman({
        matchId: match.id,
        match,
        innings: currentInnings,
        player: { id: card.playerId, name: card.playerName },
      });

      setNewPlayerName('');
      setNewBatsmanError('');

      if (pendingNewBowler) {
        clearPendingNewBowler();
        setTimeout(() => toggleNewBowlerModal(), 100);
      }
    } catch (err: any) {
      console.error('Failed to resume retired batsman:', err);
      setNewBatsmanError(err?.message || 'Failed to resume retired batsman');
    } finally {
      setIsSubmittingBatsman(false);
    }
  };

  const confirmNewBowler = async () => {
    const trimmed = newBowlerName.trim();
    if (!trimmed || isSubmittingBowler) return;
    setIsSubmittingBowler(true);
    try {
      const player = await resolvePlayer(trimmed, dbPlayers, handlePlayerCreated);
      await selectNewBowler({
        matchId: match.id,
        match,
        innings: currentInnings,
        player,
      });
      setNewBowlerName('');
    } catch (err: any) {
      if (err?.message?.includes('last over')) {
        alert(err.message);
      } else {
        console.error('Failed to add bowler:', err);
      }
    } finally {
      setIsSubmittingBowler(false);
    }
  };

  const handleShare = async () => {
    const url = window.location.href;
    if (navigator.share) {
      await navigator.share({ title: `${match.team1.name} vs ${match.team2.name}`, url });
    } else {
      await navigator.clipboard.writeText(url);
    }
  };

  const { extrasConfig } = match.settings;
  const battingTeamName = currentInnings.battingTeam === 'team1' ? match.team1.name : match.team2.name;

  // Event-driven active partnership (falls back to batter sum only for legacy matches without partnerships[])
  const partnerships = currentInnings.partnerships ?? [];
  const activePartnership = [...partnerships].reverse().find((p) => p.endReason === null);
  const partnership = activePartnership
    ? activePartnership.totalRuns
    : partnerships.length === 0
    ? (match.striker?.runs ?? 0) + (match.nonStriker?.runs ?? 0)
    : 0;
  const partnershipBalls = activePartnership
    ? activePartnership.totalBalls
    : partnerships.length === 0
    ? (match.striker?.balls ?? 0) + (match.nonStriker?.balls ?? 0)
    : 0;

  // Status line & innings summary helpers
  const runsNeeded =
    match.score.target !== null ? Math.max(0, match.score.target - match.score.runs) : 0;
  const ballsRemaining = Math.max(0, match.settings.totalOvers * 6 - match.score.legalBallsCount);
  const statusLine =
    match.status === MatchStatus.Live &&
    match.currentInnings === 2 &&
    match.score.target &&
    runsNeeded > 0
      ? `${battingTeamName} needs ${runsNeeded} ${runsNeeded === 1 ? 'run' : 'runs'} in ${ballsRemaining} ${ballsRemaining === 1 ? 'ball' : 'balls'}`
      : null;

  const { first: inn1TeamKey, second: inn2TeamKey } = resolveInningsTeams(
    match.toss,
    innings1?.battingTeam ?? (currentInnings.inningsNumber === 1 ? currentInnings.battingTeam : null),
    innings2?.battingTeam ?? (currentInnings.inningsNumber === 2 ? currentInnings.battingTeam : null),
  );
  const inn1TeamName = inn1TeamKey === 'team1' ? match.team1.name : match.team2.name;
  const inn2TeamName = inn2TeamKey === 'team1' ? match.team1.name : match.team2.name;
  const inn1Summary = innings1 ?? (currentInnings.inningsNumber === 1 ? currentInnings : null);
  const inn2Summary = innings2 ?? (currentInnings.inningsNumber === 2 ? currentInnings : null);
  const breakTarget = (inn1Summary?.totalRuns ?? match.score.runs) + 1;
  const breakInitialRRR = calculateRequiredRunRate(breakTarget, 0, match.settings.totalOvers * 6);

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="flex flex-col h-dvh bg-gray-950 text-white overflow-hidden select-none pb-16">

      {/* ── Opening Players Modal ──────────────────────────────── */}
      {showInitModal && canScore && currentInnings.inningsNumber === match.currentInnings && (
        <OpeningPlayersModal
          key={currentInnings.inningsNumber}
          isOpen={true}
          match={match}
          currentInnings={currentInnings}
          innings1={innings1}
          innings2={innings2}
          dbPlayers={dbPlayers}
          onPlayerCreated={handlePlayerCreated}
          onComplete={() => setShowInitModal(false)}
        />
      )}

      {/* ── Custom Header ──────────────────────────────────────── */}
      <div className="bg-gray-900 border-b border-gray-800 px-4 h-12 flex items-center justify-between shrink-0">
        <button
          onClick={() => {
            if (location.state?.fromSetup) {
              navigate('/');
            } else {
              navigate(-1);
            }
          }}
          className="p-1 text-gray-400 hover:text-white transition-colors -ml-1"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="text-sm font-semibold text-white tracking-tight truncate max-w-[200px]">
          {match.team1.name} vs {match.team2.name}
        </h1>
        <button onClick={handleShare} className="p-1 text-gray-400 hover:text-white transition-colors -mr-1">
          <Share2 className="w-4 h-4" />
        </button>
      </div>

      {/* ── Tabs ──────────────────────────────────────────────── */}
      <div className="flex bg-gray-900 border-b border-gray-800 shrink-0">
        {(['live', 'scorecard', 'overs'] as ScoringTab[]).map((tab) => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={cn(
              'flex-1 py-2.5 text-xs font-semibold uppercase tracking-wider transition-colors',
              activeTab === tab
                ? 'text-emerald-400 border-b-2 border-emerald-400'
                : 'text-gray-500 hover:text-gray-300'
            )}
          >
            {tab}
          </button>
        ))}
      </div>

      {/* ══════════════════ LIVE TAB ══════════════════════════════ */}
      {activeTab === 'live' && match.status === MatchStatus.Completed && (
        <div className="flex-1 overflow-y-auto px-4 py-4 flex flex-col gap-4">
          {/* Match Result Banner */}
          <div className="bg-emerald-950/50 border border-emerald-500/40 rounded-2xl p-5 text-center">
            <div className="inline-flex items-center gap-1.5 bg-emerald-500/20 text-emerald-300 text-[11px] font-bold uppercase tracking-wider px-3 py-1 rounded-full mb-3">
              <Trophy className="w-3.5 h-3.5" />
              Match Completed
            </div>
            <h2 className="text-xl font-bold text-white">
              {match.result?.resultText || 'Match Completed'}
            </h2>
          </div>

          {/* Both Innings Summary */}
          <div className="bg-gray-900 border border-gray-800 rounded-2xl divide-y divide-gray-800">
            <div className="flex items-center justify-between px-4 py-3.5">
              <div>
                <p className="text-[10px] text-gray-500 uppercase tracking-wider">1st Innings</p>
                <p className="text-sm font-semibold text-white">{inn1TeamName}</p>
              </div>
              <div className="text-right font-mono">
                {inn1Summary ? (
                  <p className="text-lg font-bold text-white">
                    {inn1Summary.totalRuns}-{inn1Summary.totalWickets}
                    <span className="text-xs text-gray-400 font-normal ml-1.5">
                      ({oversToString(inn1Summary.totalOvers)} ov)
                    </span>
                  </p>
                ) : (
                  <p className="text-sm text-gray-400">
                    {match.score.target ? `${match.score.target - 1}` : '—'}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between px-4 py-3.5">
              <div>
                <p className="text-[10px] text-gray-500 uppercase tracking-wider">2nd Innings</p>
                <p className="text-sm font-semibold text-white">{inn2TeamName}</p>
              </div>
              <div className="text-right font-mono">
                {inn2Summary ? (
                  <p className="text-lg font-bold text-white">
                    {inn2Summary.totalRuns}-{inn2Summary.totalWickets}
                    <span className="text-xs text-gray-400 font-normal ml-1.5">
                      ({oversToString(inn2Summary.totalOvers)} ov)
                    </span>
                  </p>
                ) : (
                  <p className="text-lg font-bold text-white">
                    {match.score.runs}-{match.score.wickets}
                    <span className="text-xs text-gray-400 font-normal ml-1.5">
                      ({oversToString(match.score.overs)} ov)
                    </span>
                  </p>
                )}
              </div>
            </div>
          </div>

          {scoringError && (
            <div className="bg-red-900/40 border border-red-700/40 rounded-lg px-3 py-2 text-xs text-red-300 flex items-center justify-between">
              <span>{scoringError}</span>
              <button onClick={() => setScoringError('')} className="ml-2 text-red-400 hover:text-white font-bold">×</button>
            </div>
          )}

          {/* Post-match Actions */}
          <div className="flex flex-col gap-2.5">
            <button
              onClick={() => setActiveTab('scorecard')}
              className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3.5 rounded-xl transition-colors"
            >
              View Full Scorecard
            </button>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                onClick={handleShare}
                className="flex items-center justify-center gap-2 bg-gray-800 hover:bg-gray-700 text-gray-200 font-semibold py-3 rounded-xl text-sm transition-colors"
              >
                <Share2 className="w-4 h-4" />
                Share Result
              </button>
              <button
                onClick={() => navigate('/')}
                className="flex items-center justify-center gap-2 bg-gray-800 hover:bg-gray-700 text-gray-200 font-semibold py-3 rounded-xl text-sm transition-colors"
              >
                <Home className="w-4 h-4" />
                Back to Home
              </button>
            </div>

            {canUndo && (
              <button
                onClick={handleUndo}
                className="mt-1 flex items-center justify-center gap-2 border border-amber-600/40 bg-amber-950/30 hover:bg-amber-950/50 text-amber-300 font-medium py-2.5 rounded-xl text-xs transition-colors"
              >
                <Undo2 className="w-4 h-4" />
                Undo Winning Ball
              </button>
            )}
          </div>
        </div>
      )}

      {activeTab === 'live' && match.status === MatchStatus.InningsBreak && (
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* 1st Innings Final Score Hero */}
          <div className="bg-gray-900 border-b border-gray-800 px-4 py-3 shrink-0">
            <p className="text-xs text-gray-400 mb-0.5">{inn1TeamName} • 1st Innings</p>
            <div className="flex items-end justify-between">
              <p className="text-3xl font-bold text-white leading-none tracking-tight">
                {inn1Summary?.totalRuns ?? match.score.runs}
                <span className="text-gray-400 text-2xl">-{inn1Summary?.totalWickets ?? match.score.wickets}</span>
                <span className="text-base text-gray-400 font-normal ml-2">
                  ({oversToString(inn1Summary?.totalOvers ?? match.score.overs)})
                </span>
              </p>
              <div className="text-right">
                <p className="text-[10px] text-gray-500 uppercase tracking-wider">CRR</p>
                <p className="text-sm font-bold text-emerald-400">{match.score.currentRunRate.toFixed(2)}</p>
              </div>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-4 py-5 flex flex-col gap-4 justify-center">
            <div className="bg-amber-950/30 border border-amber-500/40 rounded-2xl p-5 text-center">
              <span className="inline-block bg-amber-500/20 text-amber-300 text-[11px] font-bold uppercase tracking-wider px-3 py-1 rounded-full mb-3">
                Innings Break
              </span>
              <h2 className="text-lg font-bold text-white mb-1">End of 1st Innings</h2>
              <p className="text-sm text-gray-300 mb-4">
                {inn1TeamName} scored {inn1Summary?.totalRuns ?? match.score.runs}/{inn1Summary?.totalWickets ?? match.score.wickets} ({oversToString(inn1Summary?.totalOvers ?? match.score.overs)} ov)
              </p>
              <div className="bg-gray-900/90 border border-gray-800 rounded-xl px-4 py-3">
                <p className="text-xs text-gray-400 mb-0.5">Target for {inn2TeamName}</p>
                <p className="text-2xl font-bold text-emerald-400">{breakTarget} runs</p>
                <p className="text-xs text-gray-500 mt-1">
                  in {match.settings.totalOvers} {match.settings.totalOvers === 1 ? 'over' : 'overs'}
                  {breakInitialRRR !== null && ` • Req. RR ${breakInitialRRR.toFixed(2)}`}
                </p>
              </div>
            </div>

            {scoringError && (
              <div className="bg-red-900/40 border border-red-700/40 rounded-lg px-3 py-2 text-xs text-red-300 flex items-center justify-between">
                <span>{scoringError}</span>
                <button onClick={() => setScoringError('')} className="ml-2 text-red-400 hover:text-white font-bold">×</button>
              </div>
            )}

            <div className="flex flex-col gap-2.5">
              {canScore ? (
                <button
                  onClick={handleStartSecondInnings}
                  disabled={isStartingSecondInnings}
                  className="w-full flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-4 rounded-xl disabled:opacity-50 transition-colors"
                >
                  <Play className="w-4 h-4 fill-current" />
                  {isStartingSecondInnings ? 'Starting 2nd Innings...' : 'Start 2nd Innings'}
                </button>
              ) : (
                <div className="bg-gray-900 border border-gray-800 rounded-xl px-4 py-3 text-center text-sm text-gray-400 flex items-center justify-center gap-2">
                  <Eye className="w-4 h-4 text-gray-500" />
                  Waiting for 2nd innings to begin...
                </div>
              )}

              <div className={cn('grid gap-2.5', canUndo ? 'grid-cols-2' : 'grid-cols-1')}>
                {canUndo && (
                  <button
                    onClick={handleUndo}
                    className="flex items-center justify-center gap-2 bg-gray-800 hover:bg-gray-700 text-gray-200 font-semibold py-3 rounded-xl text-sm transition-colors"
                  >
                    <Undo2 className="w-4 h-4" />
                    Undo Last Ball
                  </button>
                )}
                <button
                  onClick={() => setActiveTab('scorecard')}
                  className="flex items-center justify-center gap-2 bg-gray-800 hover:bg-gray-700 text-gray-200 font-semibold py-3 rounded-xl text-sm transition-colors"
                >
                  View Scorecard
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'live' && match.status !== MatchStatus.Completed && match.status !== MatchStatus.InningsBreak && (
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* Status line */}
          {statusLine && (
            <div className="bg-gray-900 px-4 py-1.5 text-xs text-yellow-400 font-medium shrink-0">
              {statusLine}
            </div>
          )}

          {/* Score Hero */}
          <div className="bg-gray-900 border-b border-gray-800 px-4 py-3 shrink-0">
            <p className="text-xs text-gray-400 mb-0.5">{battingTeamName}</p>
            <div className="flex items-end justify-between">
              <p className="text-3xl font-bold text-white leading-none tracking-tight">
                {match.score.runs}
                <span className="text-gray-400 text-2xl">-{match.score.wickets}</span>
                <span className="text-base text-gray-400 font-normal ml-2">
                  ({oversToString(match.score.overs)})
                </span>
              </p>
              <div className="text-right">
                <p className="text-[10px] text-gray-500 uppercase tracking-wider">CRR</p>
                <p className="text-sm font-bold text-emerald-400">{match.score.currentRunRate.toFixed(2)}</p>
              </div>
            </div>
            {match.currentInnings === 2 && match.score.target && (
              <div className="flex justify-between mt-1.5 text-xs text-gray-400">
                <span>Target: <span className="text-white font-semibold">{match.score.target}</span></span>
                {match.score.requiredRunRate !== null && match.score.requiredRunRate !== undefined && (
                  <span>RRR: <span className="text-yellow-400 font-semibold">{match.score.requiredRunRate.toFixed(2)}</span></span>
                )}
              </div>
            )}
          </div>

          {match.status === MatchStatus.Setup ? (
            <div className="flex-1 flex items-center justify-center px-6 text-center">
              <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5 w-full max-w-sm">
                <p className="text-sm font-semibold text-white mb-1">
                  {match.currentInnings === 2 ? '2nd Innings Setup' : 'Match Setup'}
                </p>
                <p className="text-xs text-gray-400">
                  {canScore
                    ? 'Select opening striker, non-striker, and bowler to begin.'
                    : `Waiting for scorer to select opening players for ${battingTeamName}...`}
                </p>
              </div>
            </div>
          ) : (
            <>
              {/* P'SHIP + Batsmen + Bowler */}
          <div className="bg-gray-900 border-b border-gray-800 px-4 py-2 shrink-0">
            {/* Partnership */}
            {match.striker && match.nonStriker && (
              <p className="text-[10px] text-gray-500 mb-1.5">
                P'SHIP <span className="text-gray-300 font-medium">{partnership}({partnershipBalls})</span>
              </p>
            )}

            {/* Batsmen table */}
            <table className="w-full text-xs mb-2">
              <thead>
                <tr className="text-gray-600">
                  <th className="text-left font-medium pb-1">Batter</th>
                  <th className="text-right font-medium pb-1 pr-2">R</th>
                  <th className="text-right font-medium pb-1 pr-2">B</th>
                  <th className="text-right font-medium pb-1 pr-2">4s</th>
                  <th className="text-right font-medium pb-1 pr-2">6s</th>
                  <th className="text-right font-medium pb-1">SR</th>
                </tr>
              </thead>
              <tbody>
                {match.striker && (
                  <tr>
                    <td className="text-white font-medium py-0.5 flex items-center gap-1">
                      <span>🏏</span>
                      <span className="truncate max-w-[90px]">{match.striker.name}</span>
                    </td>
                    <td className="text-right text-white font-bold pr-2">{match.striker.runs}</td>
                    <td className="text-right text-gray-400 pr-2">{match.striker.balls}</td>
                    <td className="text-right text-blue-400 pr-2">{match.striker.fours}</td>
                    <td className="text-right text-violet-400 pr-2">{match.striker.sixes}</td>
                    <td className="text-right text-gray-400">{match.striker.strikeRate.toFixed(1)}</td>
                  </tr>
                )}
                {match.nonStriker && (
                  <tr>
                    <td className="text-gray-400 py-0.5 pl-5 truncate max-w-[90px]">{match.nonStriker.name}</td>
                    <td className="text-right text-gray-300 pr-2">{match.nonStriker.runs}</td>
                    <td className="text-right text-gray-500 pr-2">{match.nonStriker.balls}</td>
                    <td className="text-right text-blue-400/60 pr-2">{match.nonStriker.fours}</td>
                    <td className="text-right text-violet-400/60 pr-2">{match.nonStriker.sixes}</td>
                    <td className="text-right text-gray-500">{match.nonStriker.strikeRate.toFixed(1)}</td>
                  </tr>
                )}
              </tbody>
            </table>

            {/* Bowler table */}
            {match.currentBowler && (
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-gray-600">
                    <th className="text-left font-medium pb-1">Bowler</th>
                    <th className="text-right font-medium pb-1 pr-2">O</th>
                    <th className="text-right font-medium pb-1 pr-2">M</th>
                    <th className="text-right font-medium pb-1 pr-2">R</th>
                    <th className="text-right font-medium pb-1 pr-2">W</th>
                    <th className="text-right font-medium pb-1">ER</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="text-white font-medium py-0.5 truncate max-w-[90px]">{match.currentBowler.name}</td>
                    <td className="text-right text-gray-400 pr-2">{oversToString(match.currentBowler.overs)}</td>
                    <td className="text-right text-gray-400 pr-2">{match.currentBowler.maidens}</td>
                    <td className="text-right text-gray-300 pr-2">{match.currentBowler.runsConceded}</td>
                    <td className="text-right text-emerald-400 font-semibold pr-2">{match.currentBowler.wickets}</td>
                    <td className="text-right text-gray-400">{match.currentBowler.economyRate.toFixed(2)}</td>
                  </tr>
                </tbody>
              </table>
            )}
          </div>

          {/* This Over */}
          <div className="px-3 py-1.5 flex items-center gap-1.5 overflow-x-auto shrink-0">
            <span className="text-[10px] text-gray-500 uppercase tracking-wider shrink-0 mr-1">This over</span>
            {match.recentBalls.length === 0 && <span className="text-[10px] text-gray-600">—</span>}
            {match.recentBalls.map((b) => (
              <BallBubble key={b.ballId} {...b} />
            ))}
          </div>

          {/* Error Display */}
          {scoringError && (
            <div className="mx-3 my-1 bg-red-900/40 border border-red-700/40 rounded-lg px-3 py-2 text-xs text-red-300 shrink-0 flex items-center justify-between">
              <span>{scoringError}</span>
              <button onClick={() => setScoringError('')} className="ml-2 text-red-400 hover:text-white font-bold">×</button>
            </div>
          )}

          {/* ── Scoring Keypad / Spectator Footer ───────────────── */}
          {canScore ? (
            <>
              <div className={cn(
                'flex-1 flex flex-col gap-2 px-3 py-2 overflow-hidden min-h-0',
                !isReady && 'opacity-40 pointer-events-none'
              )}>
                {/* Row 1: 0 1 2 3 */}
                <div className="grid grid-cols-4 gap-2">
                  {[0, 1, 2, 3].map((r) => (
                    <button
                      key={r}
                      onClick={() => handleRun(r)}
                      className="bg-gray-800 hover:bg-gray-700 active:bg-gray-600 active:scale-95 rounded-xl text-xl font-bold transition-transform h-14"
                    >
                      {r}
                    </button>
                  ))}
                </div>

                {/* Row 2: 4 6 Wd Nb */}
                <div className="grid grid-cols-4 gap-2">
                  <button
                    onClick={() => handleRun(4)}
                    className="bg-blue-900/40 hover:bg-blue-900/60 active:scale-95 border border-blue-600 text-blue-300 rounded-xl text-xl font-bold transition-transform h-14"
                  >
                    4
                  </button>
                  <button
                    onClick={() => handleRun(6)}
                    className="bg-violet-900/40 hover:bg-violet-900/60 active:scale-95 border border-violet-600 text-violet-300 rounded-xl text-xl font-bold transition-transform h-14"
                  >
                    6
                  </button>
                  {extrasConfig.widesEnabled ? (
                    <button
                      onClick={() => handleExtraTap(ExtraType.Wide)}
                      className="bg-orange-900/30 hover:bg-orange-900/50 active:scale-95 border border-orange-600 text-orange-300 rounded-xl text-base font-bold transition-transform h-14"
                    >
                      Wd
                    </button>
                  ) : <div />}
                  {extrasConfig.noBallsEnabled ? (
                    <button
                      onClick={() => handleExtraTap(ExtraType.NoBall)}
                      className="bg-orange-900/30 hover:bg-orange-900/50 active:scale-95 border border-orange-600 text-orange-300 rounded-xl text-base font-bold transition-transform h-14"
                    >
                      Nb
                    </button>
                  ) : <div />}
                </div>

                {/* Row 3: Bye / Lb (only if enabled) */}
                {(extrasConfig.byesEnabled || extrasConfig.legByesEnabled) && (
                  <div className="grid grid-cols-4 gap-2">
                    {extrasConfig.byesEnabled ? (
                      <button
                        onClick={() => handleExtraTap(ExtraType.Bye)}
                        className="bg-yellow-900/30 hover:bg-yellow-900/50 active:scale-95 border border-yellow-600 text-yellow-300 rounded-xl text-base font-bold transition-transform h-14"
                      >
                        Bye
                      </button>
                    ) : <div />}
                    {extrasConfig.legByesEnabled ? (
                      <button
                        onClick={() => handleExtraTap(ExtraType.LegBye)}
                        className="bg-yellow-900/30 hover:bg-yellow-900/50 active:scale-95 border border-yellow-600 text-yellow-300 rounded-xl text-base font-bold transition-transform h-14"
                      >
                        Lb
                      </button>
                    ) : <div />}
                    <div /><div />
                  </div>
                )}

                {/* Wicket */}
                <button
                  onClick={toggleWicketModal}
                  className="bg-red-600 hover:bg-red-700 active:bg-red-800 active:scale-95 rounded-xl font-bold text-lg transition-transform h-14 shrink-0"
                >
                  🔴 WICKET
                </button>
              </div>

              {/* ── Action Bar — Live tab only, flush above BottomNav ── */}
              <div className="bg-gray-900 border-t border-gray-800 flex items-center justify-around px-4 py-2 shrink-0">
                <button
                  onClick={handleUndo}
                  disabled={!isReady || !canUndo}
                  className={cn(
                    'flex flex-col items-center gap-0.5 py-1 px-3 transition-colors',
                    isReady && canUndo
                      ? 'text-gray-400 hover:text-white'
                      : 'text-gray-700 cursor-not-allowed'
                  )}
                >
                  <Undo2 className="w-5 h-5" />
                  <span className="text-[10px]">
                    {undoDepth >= 3 ? 'Undo (3/3)' : 'Undo'}
                  </span>
                </button>
                <button
                  onClick={() => isReady && swapBatsmen(match.id, match)}
                  disabled={!isReady}
                  className={cn(
                    'flex flex-col items-center gap-0.5 py-1 px-3 transition-colors',
                    isReady ? 'text-gray-400 hover:text-emerald-400' : 'text-gray-700'
                  )}
                >
                  <ArrowLeftRight className="w-5 h-5" />
                  <span className="text-[10px]">Swap Strike</span>
                </button>
                <button
                  onClick={() => isReady && match.striker && retireHurt(match.id, match, match.striker.id, currentInnings)}
                  disabled={!isReady || !match.striker}
                  className={cn(
                    'flex flex-col items-center gap-0.5 py-1 px-3 transition-colors',
                    isReady ? 'text-gray-400 hover:text-amber-400' : 'text-gray-700'
                  )}
                >
                  <UserMinus className="w-5 h-5" />
                  <span className="text-[10px]">Retire Hurt</span>
                </button>
              </div>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center px-6 text-center gap-3">
              <div className="inline-flex items-center gap-2 bg-gray-900 border border-gray-800 rounded-full px-4 py-2 text-xs text-gray-400">
                <Eye className="w-4 h-4 text-emerald-400" />
                <span>Spectator View • Live updates automatically</span>
              </div>
              <button
                onClick={() => setActiveTab('scorecard')}
                className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 underline"
              >
                View Scorecard
              </button>
            </div>
          )}
            </>
          )}
        </div>
      )}

      {/* ══════════════════ SCORECARD TAB ════════════════════════ */}
      {activeTab === 'scorecard' && (
        <div className="flex-1 overflow-y-auto px-3 py-3">
          <Scorecard
            match={match}
            innings1={innings1}
            innings2={innings2}
            innings={currentInnings}
            matchSettings={match.settings}
          />
        </div>
      )}

      {/* ══════════════════ OVERS TAB ════════════════════════════ */}
      {activeTab === 'overs' && matchId && (
        <div className="flex-1 overflow-y-auto">
          <OversList matchId={matchId} match={match} />
        </div>
      )}

      {/* ══════════════════ MODALS ══════════════════════════════ */}

      {/* Extras Modal */}
      <Drawer.Root open={canScore && showExtrasModal} onOpenChange={(open) => !open && setShowExtrasModal(false)}>
        <Drawer.Portal>
          <Drawer.Overlay className="fixed inset-0 bg-black/70 z-40" />
          <Drawer.Content className="fixed bottom-0 left-0 right-0 bg-gray-900 rounded-t-2xl p-5 z-50">
            <div className="mx-auto w-12 h-1 rounded-full bg-gray-700 mb-4" />
            <Drawer.Title className="text-lg font-bold mb-4">
              {extraType === ExtraType.NoBall ? 'Runs off bat?' : `${extraType === ExtraType.Bye ? 'Bye' : 'Leg Bye'} runs?`}
            </Drawer.Title>
            <div className="grid grid-cols-4 gap-3">
              {(extraType === ExtraType.NoBall ? [0, 1, 2, 3, 4, 6] : [1, 2, 3, 4]).map((r) => (
                <button
                  key={r}
                  onClick={() => submitExtra(r)}
                  className="bg-gray-800 hover:bg-gray-700 h-14 rounded-xl text-xl font-bold active:scale-95"
                >
                  {r}
                </button>
              ))}
            </div>
          </Drawer.Content>
        </Drawer.Portal>
      </Drawer.Root>

      {/* Wicket Modal */}
      {canScore && showWicketModal && (
        <div
          className="fixed inset-0 bg-black/70 z-50 flex items-end"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isSubmittingWicket) {
              closeWicketModal();
            }
          }}
        >
          <div className="w-full bg-gray-900 rounded-t-2xl p-5 max-h-[92dvh] overflow-y-auto">
            <div className="mx-auto w-12 h-1 rounded-full bg-gray-700 mb-4" />
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-bold">How was the batter out?</h2>
              <button
                type="button"
                onClick={closeWicketModal}
                disabled={isSubmittingWicket}
                aria-label="Close wicket modal"
                className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-gray-800 transition-colors disabled:opacity-40"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Dismissal type chips */}
            <div className="flex flex-wrap gap-2 mb-4">
              {Object.values(WicketType).map((t) => (
                <button
                  key={t}
                  onClick={() => {
                    setWicketType(t);
                    if (t !== WicketType.RunOut && match.striker) {
                      setBatsmanOutId(match.striker.id);
                    }
                  }}
                  className={cn(
                    'px-4 py-2 rounded-full text-sm font-medium capitalize transition-colors',
                    wicketType === t ? 'bg-red-600 text-white' : 'bg-gray-800 text-gray-300 hover:bg-gray-700'
                  )}
                >
                  {t.replace('_', ' ')}
                </button>
              ))}
            </div>

            {/* "Who is out?" — only for Run Out */}
            {wicketType === WicketType.RunOut && (
              <div className="mb-4">
                <p className="text-sm text-gray-400 mb-2">Who is out?</p>
                <div className="flex gap-2">
                  {match.striker && (
                    <button
                      onClick={() => setBatsmanOutId(match.striker!.id)}
                      className={cn(
                        'flex-1 p-3 rounded-xl border text-center transition-colors',
                        batsmanOutId === match.striker.id
                          ? 'border-red-500 bg-red-500/20 text-white'
                          : 'border-gray-700 bg-gray-800 text-gray-300'
                      )}
                    >
                      <p className="font-semibold text-sm">{match.striker.name}</p>
                      <p className="text-xs text-gray-400">Striker</p>
                    </button>
                  )}
                  {match.nonStriker && (
                    <button
                      onClick={() => setBatsmanOutId(match.nonStriker!.id)}
                      className={cn(
                        'flex-1 p-3 rounded-xl border text-center transition-colors',
                        batsmanOutId === match.nonStriker.id
                          ? 'border-red-500 bg-red-500/20 text-white'
                          : 'border-gray-700 bg-gray-800 text-gray-300'
                      )}
                    >
                      <p className="font-semibold text-sm">{match.nonStriker.name}</p>
                      <p className="text-xs text-gray-400">Non-striker</p>
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Run Out: end + runs before */}
            {wicketType === WicketType.RunOut && (
              <>
                <div className="mb-4">
                  <p className="text-sm text-gray-400 mb-2">Run out end</p>
                  <div className="flex gap-2">
                    {(['batting', 'bowling'] as const).map((end) => (
                      <button
                        key={end}
                        onClick={() => setRunOutEnd(end)}
                        className={cn(
                          'flex-1 py-2.5 rounded-xl border text-sm font-medium capitalize transition-colors',
                          runOutEnd === end
                            ? 'border-orange-500 bg-orange-500/20 text-orange-300'
                            : 'border-gray-700 bg-gray-800 text-gray-300'
                        )}
                      >
                        {end === 'batting' ? 'Batting end' : 'Bowling end'}
                      </button>
                    ))}
                  </div>
                  <p className="text-[10px] text-gray-600 mt-1">
                    {match.score.legalBallsCount % 6 === 5
                      ? runOutEnd === 'batting'
                        ? 'End of over: new batsman starts as non-striker'
                        : 'End of over: new batsman takes the strike'
                      : runOutEnd === 'batting'
                      ? 'New batsman takes the strike'
                      : 'New batsman is non-striker'}
                  </p>
                </div>
                <div className="mb-4">
                  <p className="text-sm text-gray-400 mb-2">Runs completed before run out</p>
                  <div className="flex gap-2">
                    {[0, 1, 2, 3].map((r) => (
                      <button
                        key={r}
                        onClick={() => setRunsBefore(r)}
                        className={cn(
                          'flex-1 py-2 rounded-xl border text-sm font-bold transition-colors',
                          runsBefore === r
                            ? 'border-emerald-500 bg-emerald-500/20 text-emerald-300'
                            : 'border-gray-700 bg-gray-800 text-gray-300'
                        )}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            {/* Fielder name — for Caught, RunOut, Stumped */}
            {[WicketType.Caught, WicketType.RunOut, WicketType.Stumped].includes(wicketType) && (
              <div className="mb-4">
                <label className="text-sm text-gray-400 block mb-1">
                  {wicketType === WicketType.Caught ? 'Caught by' : wicketType === WicketType.Stumped ? 'Stumped by' : 'Run out by'}
                </label>
                <PlayerNameInput
                  value={fielderName}
                  onChange={setFielderName}
                  placeholder="Enter fielder's name"
                  dbPlayers={dbPlayers}
                />
              </div>
            )}

            <button
              onClick={submitWicket}
              disabled={isSubmittingWicket || (wicketType === WicketType.RunOut && !batsmanOutId)}
              className="w-full bg-red-600 hover:bg-red-700 text-white font-bold py-4 rounded-xl disabled:opacity-40"
            >
              {isSubmittingWicket ? 'Recording Wicket...' : 'Confirm Wicket'}
            </button>
          </div>
        </div>
      )}

      {/* New Batsman Modal */}
      {canScore && showNewBatsmanModal && (
        <div className="fixed inset-0 bg-black/70 z-50 flex items-end">
          <div className="w-full bg-gray-900 rounded-t-2xl p-5 max-h-[92dvh] overflow-y-auto">
            <div className="mx-auto w-12 h-1 rounded-full bg-gray-700 mb-4" />
            <h2 className="text-lg font-bold mb-4">New Batsman</h2>
            <div className="mb-3">
              <PlayerNameInput
                value={newPlayerName}
                onChange={(val) => {
                  setNewPlayerName(val);
                  if (newBatsmanError) setNewBatsmanError('');
                }}
                placeholder="Enter batsman's name..."
                dbPlayers={eligibleNewBatsmanDbPlayers}
                autoFocus
              />
              {(duplicateBatsmanError || newBatsmanError) && (
                <p className="text-xs text-red-400 mt-1.5" role="alert">
                  {duplicateBatsmanError || newBatsmanError}
                </p>
              )}
            </div>
            {(() => {
              const retiredCards = (match.retiredBatsmen || [])
                .map((id) => currentInnings.battingCard.find((b) => b.playerId === id))
                .filter((c): c is NonNullable<typeof c> => Boolean(c));
              if (retiredCards.length === 0) return null;
              return (
                <div className="mb-3">
                  <p className="text-xs text-gray-500 mb-2">Retired players (tap to return to crease):</p>
                  {retiredCards.map((card) => (
                    <button
                      key={card.playerId}
                      type="button"
                      disabled={isSubmittingBatsman}
                      onClick={() => resumeRetiredBatsman(card)}
                      className="w-full text-left border rounded-lg px-4 py-2.5 text-amber-200 text-sm mb-1.5 bg-amber-900/20 border-amber-700/30 hover:bg-amber-900/40 disabled:opacity-40 transition-colors flex items-center justify-between"
                    >
                      <span>
                        {card.playerName}{' '}
                        <span className="text-amber-400">
                          ({card.runs} runs, {card.balls}b)
                        </span>
                      </span>
                      <span className="text-xs font-semibold text-amber-300">Resume →</span>
                    </button>
                  ))}
                </div>
              );
            })()}
            <button
              onClick={confirmNewBatsman}
              disabled={!newPlayerName.trim() || Boolean(duplicateBatsmanError) || isSubmittingBatsman}
              className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3.5 rounded-xl disabled:opacity-40"
            >
              {isSubmittingBatsman ? 'Adding Batsman...' : 'Confirm Batsman'}
            </button>
          </div>
        </div>
      )}

      {/* New Bowler Modal */}
      <Drawer.Root open={canScore && showNewBowlerModal} onOpenChange={(open) => !open && toggleNewBowlerModal()}>
        <Drawer.Portal>
          <Drawer.Overlay className="fixed inset-0 bg-black/70 z-40" />
          <Drawer.Content className="fixed bottom-0 left-0 right-0 bg-gray-900 rounded-t-2xl p-5 z-50 max-h-[92dvh] overflow-y-auto">
            <div className="mx-auto w-12 h-1 rounded-full bg-gray-700 mb-4" />
            <Drawer.Title className="text-lg font-bold mb-4">New Bowler</Drawer.Title>
            {currentInnings.bowlingCard.length > 0 && (
              <div className="mb-3">
                <p className="text-xs text-gray-500 mb-2">Previous bowlers:</p>
                {currentInnings.bowlingCard.map((b: any) => {
                  const isLast = match.currentBowler?.id === b.playerId;
                  return (
                    <button
                      key={b.playerId}
                      disabled={isLast}
                      onClick={() => setNewBowlerName(b.playerName)}
                      className={cn(
                        'w-full text-left rounded-lg px-4 py-2.5 text-sm mb-1.5 flex justify-between',
                        isLast ? 'bg-gray-800/50 text-gray-500 cursor-not-allowed' : 'bg-gray-800 text-white hover:bg-gray-700'
                      )}
                    >
                      <span>{b.playerName}</span>
                      <span className="text-gray-500 font-mono text-xs">
                        {oversToString(b.overs)}-{b.maidens}-{b.runsConceded}-{b.wickets}
                        {isLast && <span className="ml-2 text-gray-600">(last)</span>}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
            <div className="mb-3">
              <PlayerNameInput
                value={newBowlerName}
                onChange={setNewBowlerName}
                placeholder="Enter bowler's name..."
                dbPlayers={dbPlayers}
              />
            </div>
            <button
              onClick={confirmNewBowler}
              disabled={!newBowlerName.trim() || isSubmittingBowler}
              className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3.5 rounded-xl disabled:opacity-40"
            >
              {isSubmittingBowler ? 'Setting Bowler...' : 'Confirm Bowler'}
            </button>
          </Drawer.Content>
        </Drawer.Portal>
      </Drawer.Root>

    </div>
  );
}
