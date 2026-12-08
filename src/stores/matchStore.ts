import { create } from 'zustand';
import { Unsubscribe } from 'firebase/firestore';
import { onMatchSnapshot, onInningsSnapshot } from '@/lib/firestore-service';
import { Match, Innings } from '@/types/cricket';

interface MatchState {
  match: Match | null;
  innings1: Innings | null;
  innings2: Innings | null;
  currentInnings: Innings | null;
  loading: boolean;
  error: string | null;
  unsubscribeMatch: Unsubscribe | null;
  unsubscribeInnings1: Unsubscribe | null;
  unsubscribeInnings2: Unsubscribe | null;

  subscribeToMatch: (matchId: string) => void;
  applyOptimisticUpdate: (match: Match, innings?: Innings | null) => void;
  unsubscribeAll: () => void;
  clear: () => void;
}

function selectActiveInnings(
  match: Match | null,
  innings1: Innings | null,
  innings2: Innings | null,
): Innings | null {
  if (!match) return innings1;
  return match.currentInnings === 2 ? innings2 : innings1;
}

export const useMatchStore = create<MatchState>((set, get) => ({
  match: null,
  innings1: null,
  innings2: null,
  currentInnings: null,
  loading: true,
  error: null,
  unsubscribeMatch: null,
  unsubscribeInnings1: null,
  unsubscribeInnings2: null,

  subscribeToMatch: (matchId: string) => {
    get().unsubscribeAll();

    set({
      loading: true,
      error: null,
      innings1: null,
      innings2: null,
      currentInnings: null,
    });

    const unsubMatch = onMatchSnapshot(matchId, (match) => {
      if (!match) {
        set({ error: 'Match not found', loading: false });
        return;
      }

      set((state) => ({
        match,
        loading: false,
        currentInnings: selectActiveInnings(match, state.innings1, state.innings2),
      }));
    });

    const unsubInnings1 = onInningsSnapshot(matchId, 1, (innings1) => {
      set((state) => ({
        innings1,
        currentInnings: selectActiveInnings(state.match, innings1, state.innings2),
      }));
    });

    const unsubInnings2 = onInningsSnapshot(matchId, 2, (innings2) => {
      set((state) => ({
        innings2,
        currentInnings: selectActiveInnings(state.match, state.innings1, innings2),
      }));
    });

    set({
      unsubscribeMatch: unsubMatch,
      unsubscribeInnings1: unsubInnings1,
      unsubscribeInnings2: unsubInnings2,
    });
  },

  applyOptimisticUpdate: (match, innings) => {
    set((state) => {
      const nextInnings1 =
        innings && innings.inningsNumber === 1 ? innings : state.innings1;
      const nextInnings2 =
        innings && innings.inningsNumber === 2 ? innings : state.innings2;
      return {
        match,
        innings1: nextInnings1,
        innings2: nextInnings2,
        currentInnings:
          innings !== undefined && innings !== null && innings.inningsNumber === match.currentInnings
            ? innings
            : selectActiveInnings(match, nextInnings1, nextInnings2),
      };
    });
  },

  unsubscribeAll: () => {
    const { unsubscribeMatch, unsubscribeInnings1, unsubscribeInnings2 } = get();
    if (unsubscribeMatch) unsubscribeMatch();
    if (unsubscribeInnings1) unsubscribeInnings1();
    if (unsubscribeInnings2) unsubscribeInnings2();
    set({
      unsubscribeMatch: null,
      unsubscribeInnings1: null,
      unsubscribeInnings2: null,
    });
  },

  clear: () => {
    get().unsubscribeAll();
    set({
      match: null,
      innings1: null,
      innings2: null,
      currentInnings: null,
      loading: false,
      error: null,
    });
  },
}));
