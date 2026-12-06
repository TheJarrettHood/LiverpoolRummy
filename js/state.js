export const state = {
  sessionId: 0,
  roundIdx: 0,
  players: [],
  stock: [],
  discard: [],
  tableMelds: [],
  turnIdx: 0,
  phase: 'DRAW', // 'DRAW' | 'BUYING' | 'PLAY' | 'ANIMATING' | 'ROUND_END'
  stagingSlots: [],
  seenCards: [],
  playerPicked: [[], [], [], []],
  pendingBuy: null,
  meldIdCounter: 1
};

// Unified Pointer Drag State
export const drag = {
  active: false,
  started: false,
  pointerId: null,
  source: null, // 'hand' | 'staging' | 'stock' | 'discard'
  card: null,
  cardId: null,
  fromSlotIdx: -1,
  startX: 0,
  startY: 0,
  ghostEl: null,
  insertIdx: -1,
  hoverTarget: null
};

const activeTimers = new Set();

export function nextSession() {
  clearAllTimers();
  state.sessionId += 1;
  return state.sessionId;
}

export function isSessionActive(sessionId) {
  return sessionId === state.sessionId;
}

export function scheduleTimer(fn, ms, sessionId = state.sessionId) {
  const id = setTimeout(() => {
    activeTimers.delete(id);
    if (sessionId === state.sessionId) {
      fn();
    }
  }, ms);
  activeTimers.add(id);
  return id;
}

export function clearAllTimers() {
  for (const id of activeTimers) {
    clearTimeout(id);
  }
  activeTimers.clear();
}

export function sleep(ms) {
  return new Promise(resolve => {
    const id = setTimeout(() => {
      activeTimers.delete(id);
      resolve();
    }, ms);
    activeTimers.add(id);
  });
}

export function recordSeenCard(card) {
  if (!card) return;
  if (!state.seenCards.some(c => c.id === card.id)) {
    state.seenCards.push(card);
  }
}

export function recordPlayerPick(playerIdx, card) {
  if (!card || !state.playerPicked[playerIdx]) return;
  state.playerPicked[playerIdx].push(card);
}

export function clearPlayerPicks(playerIdx) {
  if (state.playerPicked[playerIdx]) {
    state.playerPicked[playerIdx] = [];
  }
}
