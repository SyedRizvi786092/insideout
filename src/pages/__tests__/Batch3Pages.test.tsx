import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import HomePage from '../HomePage';
import LivePage from '../LivePage';
import HistoryPage from '../HistoryPage';
import { useAuthStore } from '@/stores/authStore';
import { MatchStatus, TossDecision, UserRole } from '@/types/cricket';
import type { Match } from '@/types/cricket';

let liveMatchesCallback: ((matches: Match[]) => void) | null = null;
const mockGetCompletedMatches = vi.fn<() => Promise<Match[]>>();

vi.mock('@/lib/firebase', () => ({
  auth: {},
  db: {},
}));

vi.mock('@/lib/firestore-service', () => ({
  onLiveMatchesSnapshot: vi.fn((cb: (matches: Match[]) => void) => {
    liveMatchesCallback = cb;
    return vi.fn();
  }),
  getCompletedMatches: () => mockGetCompletedMatches(),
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
    team1: { name: 'Warriors', playerIds: [] },
    team2: { name: 'Titans', playerIds: [] },
    toss: { winnerTeam: 'team1', decision: TossDecision.Bat },
    currentInnings: 1,
    score: {
      runs: 45,
      wickets: 2,
      overs: 5.0,
      legalBallsCount: 30,
      currentRunRate: 9.0,
      requiredRunRate: null,
      target: null,
    },
    striker: null,
    nonStriker: null,
    currentBowler: null,
    recentBalls: [],
    lastBallId: null,
    retiredBatsmen: [],
    result: null,
    createdAt: new Date('2026-12-09T10:00:00Z'),
    updatedAt: new Date('2026-12-09T11:00:00Z'),
    ...overrides,
  };
}

describe('Phase 6 Batch 3 — HomePage, LivePage & HistoryPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    liveMatchesCallback = null;
    localStorage.clear();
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
  });

  it('LivePage routes Resume Scoring to /match/:id (no /score), displays Innings Break & Setup badges, and resolves Innings 2 team + target', () => {
    render(
      <MemoryRouter>
        <LivePage />
      </MemoryRouter>,
    );

    act(() => {
      liveMatchesCallback?.([
        makeMatch({
          id: 'match_break',
          status: MatchStatus.InningsBreak,
          currentInnings: 1,
          score: { runs: 80, wickets: 5, overs: 10, legalBallsCount: 60, currentRunRate: 8, requiredRunRate: null, target: null },
        }),
        makeMatch({
          id: 'match_inn2_setup',
          status: MatchStatus.Setup,
          currentInnings: 2,
          scorerId: 'other_scorer',
          score: { runs: 0, wickets: 0, overs: 0, legalBallsCount: 0, currentRunRate: 0, requiredRunRate: 8.1, target: 81 },
        }),
      ]);
    });

    expect(screen.getByText('INNINGS BREAK')).toBeTruthy();
    expect(screen.getByText('2ND INN SETUP')).toBeTruthy();
    expect(screen.queryByText('LIVE')).toBeNull();

    // Innings 2 setup resolves team2 ('Titans') as batting team & displays Target
    expect(screen.getByText(/Titans: 0\/0/)).toBeTruthy();
    expect(screen.getByText('Target: 81')).toBeTruthy();

    const resumeLink = screen.getByRole('link', { name: /Resume Scoring/i });
    expect(resumeLink.getAttribute('href')).toBe('/match/match_break');

    const scorecardLink = screen.getByRole('link', { name: /View Scorecard/i });
    expect(scorecardLink.getAttribute('href')).toBe('/match/match_inn2_setup');
  });

  it('HomePage renders shared LiveMatchCard with Innings Break badge and /match/:id route', () => {
    render(
      <MemoryRouter>
        <HomePage />
      </MemoryRouter>,
    );

    act(() => {
      liveMatchesCallback?.([
        makeMatch({
          id: 'match_break',
          status: MatchStatus.InningsBreak,
          currentInnings: 1,
        }),
      ]);
    });

    expect(screen.getByText('INNINGS BREAK')).toBeTruthy();
    expect(screen.queryByText('LIVE')).toBeNull();
    expect(screen.getByRole('link', { name: /Resume Scoring/i }).getAttribute('href')).toBe('/match/match_break');
  });

  it('HistoryPage fetches completed matches, handles retry on error, and links cards to /match/:id', async () => {
    mockGetCompletedMatches.mockRejectedValueOnce(new Error('Missing index'));

    await act(async () => {
      render(
        <MemoryRouter>
          <HistoryPage />
        </MemoryRouter>,
      );
    });

    expect(screen.getByText('Missing index')).toBeTruthy();

    mockGetCompletedMatches.mockResolvedValueOnce([
      makeMatch({
        id: 'completed_1',
        status: MatchStatus.Completed,
        currentInnings: 2,
        result: {
          winner: 'team2',
          margin: '3 wickets',
          resultText: 'Titans won by 3 wickets',
        },
      }),
    ]);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Retry/i }));
    });

    expect(screen.getByText('COMPLETED')).toBeTruthy();
    expect(screen.getByText('Warriors vs Titans')).toBeTruthy();
    expect(screen.getByText('Titans won by 3 wickets')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Warriors vs Titans/i }).getAttribute('href')).toBe('/match/completed_1');
  });

  it('HistoryPage renders empty state when no completed matches exist', async () => {
    mockGetCompletedMatches.mockResolvedValueOnce([]);

    await act(async () => {
      render(
        <MemoryRouter>
          <HistoryPage />
        </MemoryRouter>,
      );
    });

    expect(screen.getByText('No completed matches yet')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Start New Match' }).getAttribute('href')).toBe('/match/new');
  });
});
