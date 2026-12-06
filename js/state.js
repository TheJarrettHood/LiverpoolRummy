import { DECK_COUNT, DEFAULT_SETTINGS, SETTINGS_STORAGE_KEY } from './constants.js';

function clampNumber(val, min, max, fallback) {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

export function loadSettings() {
  const out = { ...DEFAULT_SETTINGS };
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          out.aiBuyDelayMs = clampNumber(parsed.aiBuyDelayMs, 600, 3500, DEFAULT_SETTINGS.aiBuyDelayMs);
          out.animPace = clampNumber(parsed.animPace, 0.6, 1.5, DEFAULT_SETTINGS.animPace);
        }
      }
    }
  } catch {
    // Ignore storage access errors in restricted/embedded frames
  }
  return out;
}

export const settings = loadSettings();

export function saveSettings() {
  settings.aiBuyDelayMs = clampNumber(settings.aiBuyDelayMs, 600, 3500, DEFAULT_SETTINGS.aiBuyDelayMs);
  settings.animPace = clampNumber(settings.animPace, 0.6, 1.5, DEFAULT_SETTINGS.animPace);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    }
  } catch {
    // Ignore storage access errors in restricted/embedded frames
  }
}

export const state = {
  sessionId: 0,
  roundIdx: 0,
  players: [],
  stock: [],
  discard: [],
  tableMelds: [],
  turnIdx: 0,
  phase: 'PRE_ROUND', // 'PRE_ROUND' | 'DRAW' | 'BUYING' | 'PLAY' | 'ANIMATING' | 'ROUND_END'
  stagingSlots: [],
  seenCards: [],
  playerPicked: [[], [], [], []],
  pendingBuy: null,
  meldIdCounter: 1,
  decksInPlay: DECK_COUNT,
  nextCardId: 1,
  newCardIds: new Set(),
  animatingCardIds: new Set(),
  aiWantBuyers: [],
  buyRace: null,
  buyDeniedTimerId: null,
  buyDeniedText: '',
  tutorialOpen: false,
  tutorialStep: 0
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
const pausedCallbacks = [];

export function allocCardId() {
  return state.nextCardId++;
}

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
    if (sessionId !== state.sessionId) return;
    if (state.tutorialOpen) {
      pausedCallbacks.push(() => {
        if (sessionId === state.sessionId) fn();
      });
    } else {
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
  pausedCallbacks.length = 0;
  if (state.buyRace && state.buyRace.timerId) {
    clearTimeout(state.buyRace.timerId);
    state.buyRace.timerId = null;
  }
  if (state.buyDeniedTimerId) {
    clearTimeout(state.buyDeniedTimerId);
    state.buyDeniedTimerId = null;
  }
}

export function pauseForTutorial() {
  state.tutorialOpen = true;
}

export function resumeFromTutorial() {
  state.tutorialOpen = false;
  const queued = pausedCallbacks.splice(0);
  if (queued.length > 0) {
    scheduleTimer(() => {
      for (const cb of queued) cb();
    }, 180, state.sessionId);
  }
}

export function sleep(ms) {
  return new Promise(resolve => {
    const id = setTimeout(() => {
      activeTimers.delete(id);
      if (state.tutorialOpen) {
        pausedCallbacks.push(resolve);
      } else {
        resolve();
      }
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
