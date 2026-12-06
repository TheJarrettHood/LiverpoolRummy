import { ROUNDS, DECK_COUNT, DEFAULT_SETTINGS, SETTINGS_STORAGE_KEY, SAVE_STORAGE_KEY } from './constants.js';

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
  sortMode: 'set',
  humanTurnNumber: 0,
  splitRunDeclared: false,
  splitReadyOnHumanTurn: null,
  discardBoughtForTurn: false,
  humanPassedBuyCardId: null,
  forcedTakeDiscardForIdx: -1,
  tutorialOpen: false,
  tutorialStep: 0,
  modalPaused: false,
  turnBaseSnapshot: null,
  turnActions: [],
  pendingPlayCardIds: new Set(),
  pendingSwapMeldSlots: [],
  pendingContractDown: false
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
let pauseStateListener = null;

export function setPauseStateListener(fn) {
  pauseStateListener = typeof fn === 'function' ? fn : null;
}

export function isGamePaused() {
  return Boolean(state.tutorialOpen || state.modalPaused);
}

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

export function cancelTimer(id) {
  if (id != null) {
    clearTimeout(id);
    activeTimers.delete(id);
  }
}

export function scheduleTimer(fn, ms, sessionId = state.sessionId) {
  const id = setTimeout(() => {
    activeTimers.delete(id);
    if (sessionId !== state.sessionId) return;
    if (isGamePaused()) {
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
  for (const id of [...activeTimers]) {
    cancelTimer(id);
  }
  activeTimers.clear();
  pausedCallbacks.length = 0;
  if (state.buyRace) {
    if (state.buyRace.timerId) {
      cancelTimer(state.buyRace.timerId);
      state.buyRace.timerId = null;
    }
    state.buyRace.pausedRemainingMs = null;
  }
  if (state.buyDeniedTimerId) {
    cancelTimer(state.buyDeniedTimerId);
    state.buyDeniedTimerId = null;
  }
}

function flushPausedCallbacks() {
  if (isGamePaused()) return;
  const queued = pausedCallbacks.splice(0);
  if (queued.length > 0) {
    scheduleTimer(() => {
      for (const cb of queued) cb();
    }, 120, state.sessionId);
  }
}

function pauseActiveBuyRace() {
  const race = state.buyRace;
  if (race && !race.resolved && race.pausedRemainingMs == null) {
    cancelTimer(race.timerId);
    race.timerId = null;
    race.pausedRemainingMs = Math.max(250, race.deadline - Date.now());
  }
}

function resumeActiveBuyRace() {
  const race = state.buyRace;
  if (race && !race.resolved && race.pausedRemainingMs != null) {
    const rem = race.pausedRemainingMs;
    race.pausedRemainingMs = null;
    race.deadline = Date.now() + rem;
    if (typeof race.onTimeout === 'function') {
      race.timerId = scheduleTimer(race.onTimeout, rem, race.session);
    }
  }
}

function syncPausedClass(paused) {
  if (typeof document !== 'undefined') {
    document.getElementById('app')?.classList.toggle('is-paused', paused);
  }
}

function updatePauseTransition(wasPaused) {
  const nowPaused = isGamePaused();
  syncPausedClass(nowPaused);
  if (!wasPaused && nowPaused) {
    pauseActiveBuyRace();
    pauseStateListener?.(true);
  } else if (wasPaused && !nowPaused) {
    resumeActiveBuyRace();
    flushPausedCallbacks();
    pauseStateListener?.(false);
  }
}

export function pauseForTutorial() {
  const wasPaused = isGamePaused();
  state.tutorialOpen = true;
  updatePauseTransition(wasPaused);
}

export function resumeFromTutorial() {
  const wasPaused = isGamePaused();
  state.tutorialOpen = false;
  updatePauseTransition(wasPaused);
}

export function pauseForModal() {
  const wasPaused = isGamePaused();
  state.modalPaused = true;
  updatePauseTransition(wasPaused);
}

export function resumeFromModal() {
  const wasPaused = isGamePaused();
  state.modalPaused = false;
  updatePauseTransition(wasPaused);
}

export function waitUntilUnpaused(sessionId = state.sessionId) {
  if (!isGamePaused()) return Promise.resolve();
  return new Promise(resolve => {
    pausedCallbacks.push(() => {
      if (sessionId === state.sessionId) resolve();
    });
  });
}

export function isHumanSplitReady() {
  return Boolean(
    state.splitRunDeclared &&
    state.splitReadyOnHumanTurn != null &&
    state.humanTurnNumber >= state.splitReadyOnHumanTurn
  );
}

export function sleep(ms, sessionId = state.sessionId) {
  return new Promise(resolve => {
    const id = setTimeout(() => {
      activeTimers.delete(id);
      if (sessionId !== state.sessionId) return;
      if (isGamePaused()) {
        pausedCallbacks.push(() => {
          if (sessionId === state.sessionId) resolve();
        });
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

export function clearPendingTurnState(s = state) {
  s.turnBaseSnapshot = null;
  s.turnActions = [];
  if (s.pendingPlayCardIds && typeof s.pendingPlayCardIds.clear === 'function') {
    s.pendingPlayCardIds.clear();
  } else {
    s.pendingPlayCardIds = new Set();
  }
  s.pendingSwapMeldSlots = [];
  s.pendingContractDown = false;
}

export function hasPendingTurnPlays(s = state) {
  return Boolean(s.turnActions && s.turnActions.length > 0);
}

/* -------------------- SAVE / LOAD SERIALIZATION -------------------- */

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

export function serializeGameState(s = state) {
  if (!s || !Array.isArray(s.players) || s.players.length !== 4 || s.phase === 'ANIMATING') {
    return null;
  }

  let turnIdx = s.turnIdx;
  let phase = s.phase;
  if (phase === 'BUYING' && s.buyRace) {
    if (s.buyRace.mode === 'post_discard') {
      turnIdx = s.buyRace.nextIdx;
      phase = 'DRAW';
    } else if (s.buyRace.mode === 'stock_pass') {
      turnIdx = s.buyRace.activePlayerIdx;
      phase = 'DRAW';
    }
  }

  if (!['PRE_ROUND', 'DRAW', 'PLAY', 'ROUND_END'].includes(phase)) {
    return null;
  }

  return {
    version: 1,
    savedAt: Date.now(),
    roundIdx: Number(s.roundIdx),
    turnIdx: Number(turnIdx),
    phase,
    players: s.players.map(p => ({
      idx: p.idx,
      name: p.name,
      isHuman: Boolean(p.isHuman),
      hand: cloneJson(p.hand || []),
      isDown: Boolean(p.isDown),
      buysUsed: Number(p.buysUsed || 0),
      totalScore: Number(p.totalScore || 0),
      roundScore: Number(p.roundScore || 0),
      turnCount: Number(p.turnCount || 0),
      splitReadyTurn: p.splitReadyTurn ?? null
    })),
    stock: cloneJson(s.stock || []),
    discard: cloneJson(s.discard || []),
    tableMelds: cloneJson(s.tableMelds || []),
    stagingSlots: cloneJson(s.stagingSlots || []),
    seenCards: cloneJson(s.seenCards || []),
    playerPicked: cloneJson(s.playerPicked || [[], [], [], []]),
    meldIdCounter: Number(s.meldIdCounter || 1),
    decksInPlay: Number(s.decksInPlay || DECK_COUNT),
    nextCardId: Number(s.nextCardId || 1),
    newCardIds: Array.from(s.newCardIds || []),
    sortMode: s.sortMode === 'run' || s.sortMode === null ? s.sortMode : 'set',
    humanTurnNumber: Number(s.humanTurnNumber || 0),
    splitRunDeclared: Boolean(s.splitRunDeclared),
    splitReadyOnHumanTurn: s.splitReadyOnHumanTurn ?? null,
    discardBoughtForTurn: Boolean(s.discardBoughtForTurn),
    humanPassedBuyCardId: s.humanPassedBuyCardId ?? null,
    forcedTakeDiscardForIdx: Number.isInteger(s.forcedTakeDiscardForIdx) ? s.forcedTakeDiscardForIdx : -1,
    turnBaseSnapshot: s.turnBaseSnapshot ? cloneJson(s.turnBaseSnapshot) : null,
    turnActions: cloneJson(s.turnActions || []),
    pendingPlayCardIds: Array.from(s.pendingPlayCardIds || []),
    pendingSwapMeldSlots: cloneJson(s.pendingSwapMeldSlots || []),
    pendingContractDown: Boolean(s.pendingContractDown)
  };
}

export function validateSaveSnapshot(snap) {
  if (!snap || typeof snap !== 'object' || snap.version !== 1) return null;
  if (!Number.isInteger(snap.roundIdx) || snap.roundIdx < 0 || snap.roundIdx >= ROUNDS.length) return null;
  if (!Number.isInteger(snap.turnIdx) || snap.turnIdx < 0 || snap.turnIdx > 3) return null;
  if (!['PRE_ROUND', 'DRAW', 'PLAY', 'ROUND_END'].includes(snap.phase)) return null;
  if (!Array.isArray(snap.players) || snap.players.length !== 4) return null;
  if (!snap.players.every(p => p && typeof p === 'object' && Array.isArray(p.hand))) return null;
  if (!Array.isArray(snap.stock) || !Array.isArray(snap.discard) || !Array.isArray(snap.tableMelds) || !Array.isArray(snap.stagingSlots)) {
    return null;
  }

  return {
    version: 1,
    savedAt: Number(snap.savedAt) || Date.now(),
    roundIdx: snap.roundIdx,
    turnIdx: snap.turnIdx,
    phase: snap.phase,
    players: snap.players.map((p, idx) => ({
      idx: Number.isInteger(p.idx) ? p.idx : idx,
      name: typeof p.name === 'string' && p.name ? p.name : `Player ${idx + 1}`,
      isHuman: idx === 0 ? true : Boolean(p.isHuman),
      hand: cloneJson(p.hand),
      isDown: Boolean(p.isDown),
      buysUsed: Number(p.buysUsed) || 0,
      totalScore: Number(p.totalScore) || 0,
      roundScore: Number(p.roundScore) || 0,
      turnCount: Number(p.turnCount) || 0,
      splitReadyTurn: p.splitReadyTurn != null ? Number(p.splitReadyTurn) : null
    })),
    stock: cloneJson(snap.stock),
    discard: cloneJson(snap.discard),
    tableMelds: cloneJson(snap.tableMelds),
    stagingSlots: cloneJson(snap.stagingSlots),
    seenCards: Array.isArray(snap.seenCards) ? cloneJson(snap.seenCards) : [],
    playerPicked: Array.isArray(snap.playerPicked) && snap.playerPicked.length === 4
      ? cloneJson(snap.playerPicked)
      : [[], [], [], []],
    meldIdCounter: Number(snap.meldIdCounter) || 1,
    decksInPlay: Number(snap.decksInPlay) || DECK_COUNT,
    nextCardId: Number(snap.nextCardId) || 1,
    newCardIds: Array.isArray(snap.newCardIds) ? [...snap.newCardIds] : [],
    sortMode: snap.sortMode === 'run' || snap.sortMode === null ? snap.sortMode : 'set',
    humanTurnNumber: Number(snap.humanTurnNumber) || 0,
    splitRunDeclared: Boolean(snap.splitRunDeclared),
    splitReadyOnHumanTurn: snap.splitReadyOnHumanTurn != null ? Number(snap.splitReadyOnHumanTurn) : null,
    discardBoughtForTurn: Boolean(snap.discardBoughtForTurn),
    humanPassedBuyCardId: snap.humanPassedBuyCardId ?? null,
    forcedTakeDiscardForIdx: Number.isInteger(snap.forcedTakeDiscardForIdx) ? snap.forcedTakeDiscardForIdx : -1,
    turnBaseSnapshot: snap.turnBaseSnapshot ? cloneJson(snap.turnBaseSnapshot) : null,
    turnActions: Array.isArray(snap.turnActions) ? cloneJson(snap.turnActions) : [],
    pendingPlayCardIds: Array.isArray(snap.pendingPlayCardIds) ? [...snap.pendingPlayCardIds] : [],
    pendingSwapMeldSlots: Array.isArray(snap.pendingSwapMeldSlots) ? cloneJson(snap.pendingSwapMeldSlots) : [],
    pendingContractDown: Boolean(snap.pendingContractDown)
  };
}

export function saveGameToStorage(s = state) {
  const snap = serializeGameState(s);
  if (!snap) return null;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SAVE_STORAGE_KEY, JSON.stringify(snap));
    }
    return snap;
  } catch {
    return null;
  }
}

export function loadGameFromStorage() {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(SAVE_STORAGE_KEY);
    if (!raw) return null;
    return validateSaveSnapshot(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function clearSavedGame() {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(SAVE_STORAGE_KEY);
    }
  } catch {
    // Ignore storage access errors in restricted/embedded frames
  }
}

export function encodeSaveCode(snap) {
  if (!snap) return '';
  const json = JSON.stringify(snap);
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return 'LR1:' + btoa(bin);
}

export function decodeSaveCode(code) {
  if (typeof code !== 'string') return null;
  const trimmed = code.trim();
  if (!trimmed.startsWith('LR1:')) return null;
  try {
    const bin = atob(trimmed.slice(4));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    const json = new TextDecoder().decode(bytes);
    return validateSaveSnapshot(JSON.parse(json));
  } catch {
    return null;
  }
}
