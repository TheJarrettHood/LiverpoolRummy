export const ROUNDS = [
  { num: 1, name: '2 Sets',        sets: 2, runs: 0, deal: 10 },
  { num: 2, name: '1 Set, 1 Run',  sets: 1, runs: 1, deal: 10 },
  { num: 3, name: '2 Runs',        sets: 0, runs: 2, deal: 10 },
  { num: 4, name: '3 Sets',        sets: 3, runs: 0, deal: 10 },
  { num: 5, name: '2 Sets, 1 Run', sets: 2, runs: 1, deal: 12 },
  { num: 6, name: '1 Set, 2 Runs', sets: 1, runs: 2, deal: 12 },
  { num: 7, name: '3 Runs',        sets: 0, runs: 3, deal: 12, mustGoOut: true }
];

export const SUITS = ['H', 'D', 'C', 'S'];
export const RUN_SUIT_ORDER = ['H', 'C', 'D', 'S'];
export const SUIT_SYM = { H: '♥', D: '♦', C: '♣', S: '♠', J: '★' };
export const RANK_LABEL = {
  0: 'JK', 1: 'A', 2: '2', 3: '3', 4: '4', 5: '5', 6: '6',
  7: '7', 8: '8', 9: '9', 10: '10', 11: 'J', 12: 'Q', 13: 'K', 14: 'A'
};

export const DECK_COUNT = 2;
export const COPIES_PER_CARD = DECK_COUNT;
export const COPIES_PER_RANK = DECK_COUNT * SUITS.length;

export const DEFAULT_SETTINGS = {
  aiBuyDelayMs: 1700, // 600ms (Harder) .. 3500ms (Easier)
  animPace: 1.0       // 0.6 (Brisk) .. 1.5 (Very Slow)
};
export const SETTINGS_STORAGE_KEY = 'liverpool_rummy_settings_v1';
export const SAVE_STORAGE_KEY = 'liverpool_rummy_save_v1';
