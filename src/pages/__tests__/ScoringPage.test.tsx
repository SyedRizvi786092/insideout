import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import ScoringPage from '../ScoringPage';
import { useAuthStore } from '@/stores/authStore';
import { useMatchStore } from '@/stores/matchStore';
import { useScoringStore } from '@/stores/scoringStore';
import {
  MatchStatus,
  InningsStatus,
  UserRole,
} from '@/types/cricket';
import type { Match, Innings, Player } from '@/types/cricket';
import { EMPTY_LIFETIME_STATS } from '@/types/cricket';

let matchCallback: ((match: Match | null) => void) | null = null;
const inningsCallbacks = new Map<1 | 2, (innings: Innings | null) => void>();

const mockStartMatch = vi.fn().mockResolvedValue(undefined);
const mockUpdateMatch = vi.fn().mockResolvedValue(undefined);
const mockUpdateInnings = vi.fn().mockResolvedValue(undefined);
const mockCreateInnings = vi.fn().mockResolvedValue(undefined);
const mockGetAllPlayers = vi.fn().mockResolvedValue([]);
const mockCreatePlayer = vi.fn().mockResolvedValue('p_created');
const mockGetInningsBalls = vi.fn().mockResolvedValue([]);
const mockGetInnings = vi.fn().mockResolvedValue(null);

vi.mock('@/lib/firebase', () => ({
  auth: {},
  db: {},
}));

vi.mock('@/lib/firestore-service', () => ({
  onMatchSnapshot: vi.fn((_matchId: string, cb: (match: Match | null) => void) => {
    matchCallback = cb;
    return vi.fn();
  }),
  onInningsSnapshot: vi.fn((_matchId: string, num: 1 | 2, cb: (inn: Innings | null) => void) => {
    inningsCallbacks.set(num, cb);
    return vi.fn();
  }),
  startMatch: (...args: any[]) => mockStartMatch(...args),
  updateMatch: (...args: any[]) => mockUpdateMatch(...args),
  updateInnings: (...args: any[]) => mockUpdateInnings(...args),
  createInnings: (...args: any[]) => mockCreateInnings(...args),
  getAllPlayers: () => mockGetAllPlayers(),
  createPlayer: (...args: any[]) => mockCreatePlayer(...args),
  getInningsBalls: (...args: any[]) => mockGetInningsBalls(...args),
  getInnings: (...args: any[]) => mockGetInnings(...args),
  recordBallWithUpdates: vi.fn().mockResolvedValue(undefined),
  undoBallWithUpdates: vi.fn().mockResolvedValue(undefined),
  getLastBall: vi.fn().mockResolvedValue(null),
}));

vi.mock('@/components/match/Scorecard', () => ({
  default: ({ innings }: { innings: Innings }) => (
    <div data-testid="mock-scorecard">Scorecard Inn {innings.inningsNumber}</div>
  ),
}));

vi.mock('@/components/match/OversList', () => ({
  default: () => <div data-testid="mock-overs-list">Overs List</div>,
}));

function makeMatch(overrides: Partial<Match> = {}): Match {
  return {
    id: 'match_1',
    seriesId: null,
    createdBy: 'scorer_1',
    scorerId: 'scorer_1',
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
      name: 'Alice',
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      strikeRate: 0,
    },
    nonStriker: {
      id: 'p2',
      name: 'Bob',
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      strikeRate: 0,
    },
    currentBowler: {
      id: 'p3',
      name: 'Charlie',
      overs: 0,
      maidens: 0,
      runsConceded: 0,
      wickets: 0,
      economyRate: 0,
    },
    recentBalls: [],
    lastBallId: 'inn1_b001',
    retiredBatsmen: [],
    result: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeInnings(overrides: Partial<Innings> = {}): Innings {
  return {
    inningsNumber: 1,
    matchId: 'match_1',
    battingTeam: 'team1',
    bowlingTeam: 'team2',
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
    ...overrides,
  };
}

function renderScoringPage() {
  return render(
    <MemoryRouter initialEntries={['/match/match_1']}>
      <Routes>
        <Route path="/" element={<div data-testid="home-route">Home</div>} />
        <Route path="/match/:matchId" element={<ScoringPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

const samplePlayers: Player[] = [
  { id: 'p1', name: 'Alice', linkedUserId: null, photoURL: null, isRegistered: false, createdAt: new Date(), lifetimeStats: EMPTY_LIFETIME_STATS },
  { id: 'p2', name: 'Bob', linkedUserId: null, photoURL: null, isRegistered: false, createdAt: new Date(), lifetimeStats: EMPTY_LIFETIME_STATS },
  { id: 'p3', name: 'Charlie', linkedUserId: null, photoURL: null, isRegistered: false, createdAt: new Date(), lifetimeStats: EMPTY_LIFETIME_STATS },
  { id: 'p4', name: 'Dave', linkedUserId: null, photoURL: null, isRegistered: false, createdAt: new Date(), lifetimeStats: EMPTY_LIFETIME_STATS },
];

describe('ScoringPage Phase 6 Batch 2', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    matchCallback = null;
    inningsCallbacks.clear();
    mockGetAllPlayers.mockResolvedValue(samplePlayers);
    useMatchStore.getState().clear();
    useScoringStore.getState().reset();
    useAuthStore.setState({
      user: { uid: 'scorer_1', isAnonymous: true } as any,
      appUser: {
        uid: 'scorer_1',
        displayName: 'Scorer',
        email: '',
        photoURL: null,
        role: UserRole.Guest,
        linkedPlayerId: null,
        createdAt: new Date(),
      },
      loading: false,
      initialized: true,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders Innings Break panel for scorer with target, Start 2nd Innings, and Undo Last Ball recovery', async () => {
    const startSecondSpy = vi.fn().mockResolvedValue(undefined);
    const undoSpy = vi.fn().mockResolvedValue(undefined);
    useScoringStore.setState({
      startSecondInnings: startSecondSpy,
      undoLastBall: undoSpy,
    });

    await act(async () => {
      renderScoringPage();
    });

    const inn1 = makeInnings({
      inningsNumber: 1,
      battingTeam: 'team1',
      bowlingTeam: 'team2',
      totalRuns: 84,
      totalWickets: 4,
      totalOvers: 10,
      totalLegalBalls: 60,
      status: InningsStatus.Completed,
    });
    const breakMatch = makeMatch({
      status: MatchStatus.InningsBreak,
      currentInnings: 1,
      score: {
        runs: 84,
        wickets: 4,
        overs: 10,
        legalBallsCount: 60,
        currentRunRate: 8.4,
        requiredRunRate: null,
        target: null,
      },
      lastBallId: 'inn1_b060',
    });

    await act(async () => {
      matchCallback?.(breakMatch);
      inningsCallbacks.get(1)?.(inn1);
    });

    expect(screen.getByText('Innings Break')).toBeTruthy();
    expect(screen.getByText('End of 1st Innings')).toBeTruthy();
    expect(screen.getByText('Target for Titans')).toBeTruthy();
    expect(screen.getByText('85 runs')).toBeTruthy();
    expect(screen.getByText(/Req\. RR 8\.50/)).toBeTruthy();

    // Keypad must not render during Innings Break
    expect(screen.queryByText('🔴 WICKET')).toBeNull();

    // Clicking Undo Last Ball triggers undoLastBall for recovery
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Undo Last Ball/i }));
    });
    expect(undoSpy).toHaveBeenCalledWith('match_1', breakMatch);

    // Clicking Start 2nd Innings triggers startSecondInnings
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Start 2nd Innings/i }));
    });
    expect(startSecondSpy).toHaveBeenCalledWith('match_1', breakMatch, inn1);
  });

  it('mounts OpeningPlayersModal cleanly for Innings 2 with fresh state and Innings 2 target banner', async () => {
    await act(async () => {
      renderScoringPage();
    });

    const inn1Setup = makeInnings({ inningsNumber: 1, battingTeam: 'team1', bowlingTeam: 'team2' });
    const setupMatch1 = makeMatch({
      status: MatchStatus.Setup,
      currentInnings: 1,
      striker: null,
      nonStriker: null,
      currentBowler: null,
      lastBallId: null,
    });

    await act(async () => {
      matchCallback?.(setupMatch1);
      inningsCallbacks.get(1)?.(inn1Setup);
    });

    // Step through Innings 1 OpeningPlayersModal
    expect(screen.getByText('Who is the Striker?')).toBeTruthy();
    // Let autoFocus 300ms scrollIntoView timer run cleanly under jsdom
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 350));
    });
    const input1 = screen.getByPlaceholderText('Enter player name...');
    fireEvent.change(input1, { target: { value: 'Alice' } });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    expect(screen.getByText('Who is the Non-Striker?')).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('Enter player name...'), { target: { value: 'Bob' } });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    expect(screen.getByText('Who is the Opening Bowler?')).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('Enter player name...'), { target: { value: 'Charlie' } });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Start Scoring' }));
    });
    expect(mockStartMatch).toHaveBeenCalledTimes(1);

    // Match goes Live then later enters Setup for Innings 2
    await act(async () => {
      matchCallback?.(makeMatch({ status: MatchStatus.Live, currentInnings: 1 }));
    });
    expect(screen.queryByText('Who is the Opening Bowler?')).toBeNull();

    const inn2Setup = makeInnings({
      inningsNumber: 2,
      battingTeam: 'team2',
      bowlingTeam: 'team1',
    });
    const setupMatch2 = makeMatch({
      status: MatchStatus.Setup,
      currentInnings: 2,
      score: {
        runs: 0,
        wickets: 0,
        overs: 0,
        legalBallsCount: 0,
        currentRunRate: 0,
        requiredRunRate: 8.5,
        target: 85,
      },
      striker: null,
      nonStriker: null,
      currentBowler: null,
      lastBallId: null,
    });

    await act(async () => {
      inningsCallbacks.get(2)?.(inn2Setup);
      matchCallback?.(setupMatch2);
    });

    // Must reset back to step 1 ('Who is the Striker?') with 2nd Innings & Target 85 badge and empty input
    expect(screen.getByText('Who is the Striker?')).toBeTruthy();
    expect(screen.getByText('2nd Innings')).toBeTruthy();
    expect(screen.getByText('From Titans')).toBeTruthy();
    expect((screen.getByPlaceholderText('Enter player name...') as HTMLInputElement).value).toBe('');

    // Quick-pick chips should list Titans players
    fireEvent.click(screen.getByRole('button', { name: 'Charlie' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    expect(screen.getByText('Who is the Non-Striker?')).toBeTruthy();
    // Striker Charlie must not be offered as non-striker quick-pick, Dave is offered
    expect(screen.queryByRole('button', { name: 'Charlie' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Dave' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    expect(screen.getByText('Who is the Opening Bowler?')).toBeTruthy();
    expect(screen.getByText('From Warriors')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Alice' }));

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Start 2nd Innings' }));
    });
    expect(mockUpdateInnings).toHaveBeenCalledWith('match_1', 2, expect.any(Object));
    expect(mockStartMatch).toHaveBeenCalledTimes(2);
  });

  it('renders Match Result banner, both innings summary, Scorecard navigation, and Undo Winning Ball on Completed', async () => {
    const undoSpy = vi.fn().mockResolvedValue(undefined);
    useScoringStore.setState({ undoLastBall: undoSpy });

    await act(async () => {
      renderScoringPage();
    });

    const inn1 = makeInnings({
      inningsNumber: 1,
      battingTeam: 'team1',
      bowlingTeam: 'team2',
      totalRuns: 80,
      totalWickets: 5,
      totalOvers: 10,
      totalLegalBalls: 60,
      status: InningsStatus.Completed,
    });
    const inn2 = makeInnings({
      inningsNumber: 2,
      battingTeam: 'team2',
      bowlingTeam: 'team1',
      totalRuns: 82,
      totalWickets: 2,
      totalOvers: 8.3,
      totalLegalBalls: 51,
      status: InningsStatus.Completed,
    });
    const completedMatch = makeMatch({
      status: MatchStatus.Completed,
      currentInnings: 2,
      score: {
        runs: 82,
        wickets: 2,
        overs: 8.3,
        legalBallsCount: 51,
        currentRunRate: 9.65,
        requiredRunRate: null,
        target: 81,
      },
      lastBallId: 'inn2_b051',
      result: {
        winner: 'team2',
        margin: '3 wickets',
        resultText: 'Titans won by 3 wickets',
      },
    });

    await act(async () => {
      inningsCallbacks.get(1)?.(inn1);
      inningsCallbacks.get(2)?.(inn2);
      matchCallback?.(completedMatch);
    });

    expect(screen.getByText('Match Completed')).toBeTruthy();
    expect(screen.getByText('Titans won by 3 wickets')).toBeTruthy();
    expect(screen.getByText(/80-5/)).toBeTruthy();
    expect(screen.getByText(/82-2/)).toBeTruthy();
    // Should not display negative chase equation when completed
    expect(screen.queryByText(/needs -/i)).toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Undo Winning Ball' }));
    });
    expect(undoSpy).toHaveBeenCalledWith('match_1', completedMatch);

    fireEvent.click(screen.getByRole('button', { name: 'View Full Scorecard' }));
    expect(screen.getByTestId('mock-scorecard')).toBeTruthy();
  });

  it('hides scoring keypad, OpeningPlayersModal, Innings Break actions, and Undo from spectators', async () => {
    useAuthStore.setState({
      user: { uid: 'spectator_99', isAnonymous: true } as any,
      appUser: null,
    });

    await act(async () => {
      renderScoringPage();
    });

    const inn1 = makeInnings({ inningsNumber: 1, battingTeam: 'team1', bowlingTeam: 'team2' });

    // 1) Setup state: no OpeningPlayersModal for spectators
    await act(async () => {
      inningsCallbacks.get(1)?.(inn1);
      matchCallback?.(makeMatch({ status: MatchStatus.Setup, currentInnings: 1, striker: null, nonStriker: null, currentBowler: null }));
    });
    expect(screen.queryByText('Who is the Striker?')).toBeNull();
    expect(screen.getByText(/Waiting for scorer to select opening players for Warriors/i)).toBeTruthy();

    // 2) Live state: no keypad or action bar, read-only spectator bar shown
    await act(async () => {
      matchCallback?.(makeMatch({ status: MatchStatus.Live, currentInnings: 1 }));
    });
    expect(screen.getByText(/Spectator View • Live updates automatically/i)).toBeTruthy();
    expect(screen.queryByText('🔴 WICKET')).toBeNull();
    expect(screen.queryByText('Swap Strike')).toBeNull();

    // 3) InningsBreak state: waiting message instead of Start 2nd Innings or Undo
    await act(async () => {
      matchCallback?.(makeMatch({ status: MatchStatus.InningsBreak, currentInnings: 1, lastBallId: 'inn1_b060' }));
    });
    expect(screen.getByText('Waiting for 2nd innings to begin...')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Start 2nd Innings/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Undo Last Ball/i })).toBeNull();

    // 4) Completed state: no Undo Winning Ball button for spectators, Back to Home works
    const inn2 = makeInnings({
      inningsNumber: 2,
      battingTeam: 'team2',
      bowlingTeam: 'team1',
      totalRuns: 82,
      totalWickets: 2,
      totalOvers: 8.3,
      totalLegalBalls: 51,
      status: InningsStatus.Completed,
    });
    await act(async () => {
      inningsCallbacks.get(2)?.(inn2);
      matchCallback?.(
        makeMatch({
          status: MatchStatus.Completed,
          currentInnings: 2,
          lastBallId: 'inn2_b051',
          result: { winner: 'team2', margin: '3 wickets', resultText: 'Titans won by 3 wickets' },
        }),
      );
    });
    expect(screen.getByText('Titans won by 3 wickets')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Undo Winning Ball' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Back to Home' }));
    expect(within(screen.getByTestId('home-route')).getByText('Home')).toBeTruthy();
  });

  it('rejects duplicate batsmen (active, out, retired, cross-innings) in text input while allowing direct retired resume', async () => {
    const bringInSpy = vi.fn().mockResolvedValue(undefined);
    useScoringStore.setState({
      bringInBatsman: bringInSpy,
      showNewBatsmanModal: true,
    });

    await act(async () => {
      renderScoringPage();
    });

    const inn1 = makeInnings({
      inningsNumber: 1,
      battingTeam: 'team1',
      bowlingTeam: 'team2',
      battingCard: [
        {
          playerId: 'p_john',
          playerName: 'John',
          runs: 42,
          balls: 29,
          fours: 5,
          sixes: 1,
          strikeRate: 144.83,
          isOut: true,
          howOut: 'b Stark',
          battingPosition: 1,
        },
        {
          playerId: 'p2',
          playerName: 'Bob',
          runs: 10,
          balls: 8,
          fours: 1,
          sixes: 0,
          strikeRate: 125,
          isOut: false,
          howOut: 'not out',
          battingPosition: 2,
        },
        {
          playerId: 'p_sam',
          playerName: 'Sam',
          runs: 15,
          balls: 10,
          fours: 2,
          sixes: 0,
          strikeRate: 150,
          isOut: false,
          howOut: 'retired hurt',
          battingPosition: 3,
        },
      ],
    });

    await act(async () => {
      inningsCallbacks.get(1)?.(inn1);
      matchCallback?.(
        makeMatch({
          status: MatchStatus.Live,
          currentInnings: 1,
          striker: null,
          nonStriker: { id: 'p2', name: 'Bob', runs: 10, balls: 8, fours: 1, sixes: 0, strikeRate: 125 },
          retiredBatsmen: ['p_sam'],
        }),
      );
    });

    const input = screen.getByPlaceholderText("Enter batsman's name...");
    const confirmBtn = screen.getByRole('button', { name: 'Confirm Batsman' }) as HTMLButtonElement;

    // 1) Dismissed batter duplicate (trimmed + case-insensitive)
    fireEvent.change(input, { target: { value: '  JOHN ' } });
    expect(screen.getByRole('alert').textContent).toBe('This batsman has already batted in this match.');
    expect(confirmBtn.disabled).toBe(true);

    // 2) Active non-striker duplicate
    fireEvent.change(input, { target: { value: 'bob' } });
    expect(screen.getByRole('alert').textContent).toBe('This batsman has already batted in this match.');
    expect(confirmBtn.disabled).toBe(true);

    // 3) Retired batter typed into text field is also blocked
    fireEvent.change(input, { target: { value: 'sam' } });
    expect(screen.getByRole('alert').textContent).toBe('This batsman has already batted in this match.');
    expect(confirmBtn.disabled).toBe(true);

    // 4) Changing to an unused name clears error & re-enables Confirm
    fireEvent.change(input, { target: { value: 'Alex' } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(confirmBtn.disabled).toBe(false);

    // 5) Clicking the Retired Players card resumes Sam directly via bringInBatsman
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Sam/i }));
    });
    expect(bringInSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        matchId: 'match_1',
        player: { id: 'p_sam', name: 'Sam' },
      }),
    );
  });

  it('blocks Innings 1 batters from entering Innings 2 OpeningPlayersModal (cross-team regular match check)', async () => {
    await act(async () => {
      renderScoringPage();
    });

    const inn1 = makeInnings({
      inningsNumber: 1,
      battingTeam: 'team1',
      bowlingTeam: 'team2',
      status: InningsStatus.Completed,
      battingCard: [
        {
          playerId: 'p1',
          playerName: 'Alice',
          runs: 30,
          balls: 20,
          fours: 3,
          sixes: 0,
          strikeRate: 150,
          isOut: true,
          howOut: 'b Charlie',
          battingPosition: 1,
        },
      ],
    });
    const inn2Setup = makeInnings({
      inningsNumber: 2,
      battingTeam: 'team2',
      bowlingTeam: 'team1',
    });

    await act(async () => {
      inningsCallbacks.get(1)?.(inn1);
      inningsCallbacks.get(2)?.(inn2Setup);
      matchCallback?.(
        makeMatch({
          status: MatchStatus.Setup,
          currentInnings: 2,
          score: {
            runs: 0,
            wickets: 0,
            overs: 0,
            legalBallsCount: 0,
            currentRunRate: 0,
            requiredRunRate: 8,
            target: 80,
          },
          striker: null,
          nonStriker: null,
          currentBowler: null,
        }),
      );
    });

    const input = screen.getByPlaceholderText('Enter player name...');
    fireEvent.change(input, { target: { value: 'alice' } });
    expect(screen.getByRole('alert').textContent).toBe('This batsman has already batted in this match.');
    expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
