import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import Scorecard from '../Scorecard';
import { MatchStatus, InningsStatus } from '@/types/cricket';
import type { Match, Innings } from '@/types/cricket';

function makeMatch(overrides: Partial<Match> = {}): Match {
  return {
    id: 'match_1',
    seriesId: null,
    createdBy: 'u1',
    scorerId: 'u1',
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
    currentInnings: 2,
    score: {
      runs: 25,
      wickets: 1,
      overs: 2.3,
      legalBallsCount: 15,
      currentRunRate: 10,
      requiredRunRate: 8.0,
      target: 85,
    },
    striker: null,
    nonStriker: null,
    currentBowler: null,
    recentBalls: [],
    lastBallId: null,
    retiredBatsmen: [],
    result: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeInnings(num: 1 | 2, overrides: Partial<Innings> = {}): Innings {
  return {
    inningsNumber: num,
    matchId: 'match_1',
    battingTeam: num === 1 ? 'team1' : 'team2',
    bowlingTeam: num === 1 ? 'team2' : 'team1',
    totalRuns: num === 1 ? 84 : 25,
    totalWickets: num === 1 ? 4 : 1,
    totalOvers: num === 1 ? 10 : 2.3,
    totalLegalBalls: num === 1 ? 60 : 15,
    extras: { wides: 2, noBalls: 1, byes: 0, legByes: 0, total: 3 },
    battingCard: [
      {
        playerId: num === 1 ? 'p1' : 'p3',
        playerName: num === 1 ? 'Warriors Opener' : 'Titans Opener',
        runs: num === 1 ? 42 : 18,
        balls: 20,
        fours: 4,
        sixes: 2,
        strikeRate: 210,
        isOut: num === 1,
        howOut: num === 1 ? 'b Bowler' : 'not out',
        battingPosition: 1,
      },
    ],
    bowlingCard: [
      {
        playerId: num === 1 ? 'p3' : 'p1',
        playerName: num === 1 ? 'Titans Bowler' : 'Warriors Bowler',
        overs: 2,
        maidens: 0,
        runsConceded: 16,
        wickets: 1,
        economyRate: 8,
      },
    ],
    fallOfWickets: [],
    partnerships: [
      {
        wicketNumber: 1,
        batter1Id: num === 1 ? 'p1' : 'p3',
        batter1Name: num === 1 ? 'Warriors Opener' : 'Titans Opener',
        batter2Id: num === 1 ? 'p2' : 'p4',
        batter2Name: num === 1 ? 'Warriors Two' : 'Titans Two',
        totalRuns: 22,
        batter1Runs: 14,
        batter2Runs: 5,
        extras: num === 1 ? 3 : 0,
        batter1Balls: 8,
        batter2Balls: 4,
        totalBalls: 12,
        startTeamScore: 0,
        endTeamScore: null,
        endReason: null,
      },
    ],
    status: num === 1 ? InningsStatus.Completed : InningsStatus.InProgress,
    ...overrides,
  };
}

describe('Scorecard (Phase 6 Batch 3)', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders single innings cleanly and preserves static Ext N partnership subtext', () => {
    const inn = makeInnings(2);
    render(
      <Scorecard
        innings={inn}
        matchSettings={{
          totalOvers: 10,
          playersPerSide: 6,
          extrasConfig: { widesEnabled: true, noBallsEnabled: true, byesEnabled: false, legByesEnabled: false },
        }}
      />,
    );

    expect(screen.getAllByText('Titans Opener').length).toBeGreaterThan(0);
    expect(screen.getByText('Ext 0')).toBeTruthy();
    expect(screen.getByText('(Wd 2, Nb 1)')).toBeTruthy();
  });

  it('defaults 1st innings collapsed and 2nd innings expanded during live 2nd innings, preserving manual toggles', () => {
    const match = makeMatch({ currentInnings: 2, status: MatchStatus.Live });
    const inn1 = makeInnings(1);
    const inn2 = makeInnings(2);

    const { rerender } = render(
      <Scorecard
        match={match}
        innings1={inn1}
        innings2={inn2}
        innings={inn2}
        matchSettings={match.settings}
      />,
    );

    const inn1Toggle = screen.getByRole('button', { name: /1st Innings/i });
    const inn2Toggle = screen.getByRole('button', { name: /2nd Innings/i });

    expect(inn1Toggle.getAttribute('aria-expanded')).toBe('false');
    expect(inn2Toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.queryByText('Warriors Opener')).toBeNull();
    expect(screen.getAllByText('Titans Opener').length).toBeGreaterThan(0);

    // Manually expand 1st Innings
    fireEvent.click(inn1Toggle);
    expect(inn1Toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getAllByText('Warriors Opener').length).toBeGreaterThan(0);
    expect(screen.getByText('Ext 3')).toBeTruthy();

    // Subsequent ball updates during Innings 2 should preserve user's manual expand toggle
    const updatedInn2 = makeInnings(2, { totalRuns: 29, totalLegalBalls: 16, totalOvers: 2.4 });
    rerender(
      <Scorecard
        match={match}
        innings1={inn1}
        innings2={updatedInn2}
        innings={updatedInn2}
        matchSettings={match.settings}
      />,
    );
    expect(screen.getByRole('button', { name: /1st Innings/i }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('button', { name: /2nd Innings/i }).getAttribute('aria-expanded')).toBe('true');
  });

  it('expands both innings by default when match is Completed', () => {
    const match = makeMatch({ status: MatchStatus.Completed, currentInnings: 2 });
    const inn1 = makeInnings(1);
    const inn2 = makeInnings(2, { status: InningsStatus.Completed });

    render(
      <Scorecard
        match={match}
        innings1={inn1}
        innings2={inn2}
        innings={inn2}
        matchSettings={match.settings}
      />,
    );

    expect(screen.getByRole('button', { name: /1st Innings/i }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('button', { name: /2nd Innings/i }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getAllByText('Warriors Opener').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Titans Opener').length).toBeGreaterThan(0);
  });
});
