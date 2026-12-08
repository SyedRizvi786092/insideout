import { create } from 'zustand';
import { Unsubscribe } from 'firebase/firestore';
import { onMatchSnapshot, onInningsSnapshot } from '@/lib/firestore-service';
import { Match, Innings } from '@/types/cricket';

interface MatchState {
  match: Match | null;
  currentInnings: Innings | null;
  loading: boolean;
  error: string | null;
  unsubscribeMatch: Unsubscribe | null;
  unsubscribeInnings: Unsubscribe | null;
  subscribedInningsNumber: 1 | 2 | null;

  subscribeToMatch: (matchId: string) => void;
  applyOptimisticUpdate: (match: Match, innings?: Innings | null) => void;
  unsubscribeAll: () => void;
  clear: () => void;
}

export const useMatchStore = create<MatchState>((set, get) => ({
  match: null,
  currentInnings: null,
  loading: true,
  error: null,
  unsubscribeMatch: null,
  unsubscribeInnings: null,
  subscribedInningsNumber: null,

  subscribeToMatch: (matchId: string) => {
    get().unsubscribeAll();

    set({ loading: true, error: null, subscribedInningsNumber: null });

    const unsubMatch = onMatchSnapshot(matchId, (match) => {
      if (!match) {
        set({ error: 'Match not found', loading: false });
        return;
      }

      set({ match, loading: false });

      // Only (re)subscribe to innings when the active innings number actually changes.
      // Tearing down onInningsSnapshot on every ball caused currentInnings to lag behind match.
      if (get().subscribedInningsNumber !== match.currentInnings) {
        const currentUnsubInnings = get().unsubscribeInnings;
        if (currentUnsubInnings) {
          currentUnsubInnings();
        }

        const unsubInnings = onInningsSnapshot(matchId, match.currentInnings, (innings) => {
          set({ currentInnings: innings });
        });

        set({
          unsubscribeInnings: unsubInnings,
          subscribedInningsNumber: match.currentInnings,
        });
      }
    });

    set({ unsubscribeMatch: unsubMatch });
  },

  applyOptimisticUpdate: (match, innings) => {
    set((state) => ({
      match,
      currentInnings: innings !== undefined ? innings : state.currentInnings,
    }));
  },

  unsubscribeAll: () => {
    const { unsubscribeMatch, unsubscribeInnings } = get();
    if (unsubscribeMatch) unsubscribeMatch();
    if (unsubscribeInnings) unsubscribeInnings();
    set({
      unsubscribeMatch: null,
      unsubscribeInnings: null,
      subscribedInningsNumber: null,
    });
  },

  clear: () => {
    get().unsubscribeAll();
    set({
      match: null,
      currentInnings: null,
      loading: false,
      error: null,
    });
  },
}));
