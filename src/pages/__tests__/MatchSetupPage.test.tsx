import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import MatchSetupPage from '../MatchSetupPage';

vi.mock('@/stores/authStore', () => ({
  useAuthStore: () => ({ user: { uid: 'u1' } }),
}));

vi.mock('@/lib/firestore-service', () => ({
  createMatch: vi.fn().mockResolvedValue('match_1'),
  createInnings: vi.fn().mockResolvedValue(undefined),
  getAllPlayers: vi.fn().mockResolvedValue([]),
  createPlayer: vi.fn().mockResolvedValue('p_new'),
}));

describe('MatchSetupPage Toss Toggle (Bug #2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('defaults to skipping toss and toggles between batting-first and toss-result inputs', async () => {
    await act(async () => {
      render(
        <MemoryRouter>
          <MatchSetupPage />
        </MemoryRouter>,
      );
    });

    const tossSwitch = screen.getByRole('switch', { name: 'Enter Toss Result' });
    expect(tossSwitch.getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText('Who bats first?')).toBeTruthy();
    expect(screen.queryByText('Who won the toss?')).toBeNull();

    // Enable Enter Toss Result
    fireEvent.click(tossSwitch);
    expect(tossSwitch.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText('Who won the toss?')).toBeTruthy();
    expect(screen.queryByText('Who bats first?')).toBeNull();

    // Disable Enter Toss Result again
    fireEvent.click(tossSwitch);
    expect(tossSwitch.getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText('Who bats first?')).toBeTruthy();
  });
});
