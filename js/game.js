import { ROUNDS, SUITS, SUIT_SYM, RANK_LABEL, DECK_COUNT, SAVE_STORAGE_KEY } from './constants.js';
import {
  state,
  settings,
  saveSettings,
  allocCardId,
  nextSession,
  isSessionActive,
  cancelTimer,
  scheduleTimer,
  isGamePaused,
  setPauseStateListener,
  pauseForTutorial,
  resumeFromTutorial,
  pauseForModal,
  resumeFromModal,
  isHumanSplitReady,
  clearPendingTurnState,
  hasPendingTurnPlays,
  serializeGameState,
  validateSaveSnapshot,
  saveGameToStorage,
  loadGameFromStorage,
  clearSavedGame,
  encodeSaveCode,
  decodeSaveCode,
  sleep,
  recordSeenCard,
  recordPlayerPick,
  clearPlayerPicks
} from './state.js';
import {
  cardPoints,
  handPoints,
  cardText,
  createSingleDeck,
  createDeck,
  validateSet,
  validateRun,
  findDuplicateSetRanks,
  findAdjacentSameSuitRunIndices,
  splitRunCards,
  extendMeld,
  getRunJokerEndOptions,
  chooseSmartJokerEnd,
  canLayOffOnMeld,
  canSwapJokerInMeld,
  canDiscardJokerFallback
} from './rules.js';
import { findBestContract } from './solver.js';
import { aiShouldTakeDiscard, aiBuyGain, aiShouldBuy, aiChooseBestDiscard } from './ai.js';
import { animateCardFlight, getValidRect, showOppAction, clearAnimLayer } from './animations.js';
import {
  renderAll,
  renderHandOnly,
  fitTableMelds,
  renderBuyButton,
  syncSettingsUI,
  syncSaveLoadUI,
  renderRoundEndModal,
  renderTutorialOverlay,
  positionTutorialOverlay,
  openDiscardHistory,
  setTicker,
  showToast,
  openModal,
  closeModal,
  closeAllModals
} from './ui.js';
import { initDragEngine, cleanupDrag, sweepOrphanDragGhosts, applyActiveSort, sortHandBySet, sortHandByRun } from './drag.js';

const TUTORIAL_STEPS = [
  {
    target: '#roundPill',
    pad: 6,
    radius: '999px',
    title: '1. Build Your Contract',
    summary: "Complete each round's sets &amp; runs across 7 rounds.",
    visual: `
      <div class="tut-grid-2">
        <div class="tut-box">
          <div class="tut-box-title">Set</div>
          <div class="tut-cards">
            <span class="tut-card black">7♠</span>
            <span class="tut-card red">7♥</span>
            <span class="tut-card red">7♦</span>
          </div>
          <div class="tut-box-sub">3+ same rank • distinct</div>
        </div>
        <div class="tut-box">
          <div class="tut-box-title">Run</div>
          <div class="tut-cards">
            <span class="tut-card black">4♣</span>
            <span class="tut-card black">5♣</span>
            <span class="tut-card black">6♣</span>
            <span class="tut-card black">7♣</span>
          </div>
          <div class="tut-box-sub">4+ same suit • A low/high</div>
        </div>
      </div>
    `,
    chips: ['🃏 Jokers are wild', '🏆 Lowest total score wins']
  },
  {
    target: '#pilesRow',
    pad: 6,
    radius: '16px',
    title: '2. Draw a Card',
    summary: 'Start every turn by drawing from Stock or Discard.',
    renderVisual: (s) => `
      ${s.phase === 'PRE_ROUND' ? '<div class="tut-context-note">Start the round by tapping "Flip to Begin" first</div>' : ''}
      <div class="tut-grid-2">
        <div class="tut-box">
          <div class="tut-box-title">Stock</div>
          <div class="tut-cards">
            <span class="tut-card back">★</span>
          </div>
          <div class="tut-box-sub">Tap or drag • hidden</div>
        </div>
        <div class="tut-box">
          <div class="tut-box-title">Discard</div>
          <div class="tut-cards">
            <span class="tut-card red">K♥</span>
          </div>
          <div class="tut-box-sub">Tap or drag • face-up</div>
        </div>
      </div>
    `,
    chips: ['📜 History shows past discards', '♻️ Empty Stock adds a new deck']
  },
  {
    target: '#contractTray',
    pad: 6,
    radius: '12px',
    title: '3. Stage & Lay Down',
    summary: 'Build sets &amp; runs here across turns, then tap <strong>Lay Down</strong>.',
    visual: `
      <div class="tut-flow">
        <span class="tut-badge">Tap / Drag</span>
        <span class="tut-arrow">→</span>
        <span class="tut-badge">Fill Slots</span>
        <span class="tut-arrow">→</span>
        <span class="tut-badge gold">Lay Down</span>
      </div>
      <div class="tut-split-strip">
        <span class="tut-badge">Split</span>
        <span>A-2-3-4♠</span>
        <span>|</span>
        <span>5-6-7-8♠</span>
        <span class="tut-badge sky">1 turn early</span>
      </div>
    `,
    chips: ['📌 Staged cards stay between turns', '✨ Once down, lay off on any meld']
  },
  {
    target: '#discardSlot',
    pad: 6,
    radius: '12px',
    title: '4. Drag to Discard',
    summary: 'End your turn by dragging 1 card onto Discard.',
    visual: `
      <div class="tut-flow">
        <span class="tut-card red">9♦</span>
        <span class="tut-arrow">── drag ──▶</span>
        <span class="tut-badge">DISCARD</span>
      </div>
      <div class="tut-callout-row">
        <div class="tut-callout">
          <span class="tut-card black new-glow">NEW</span>
          <span>1st tap clears, 2nd plays</span>
        </div>
        <div class="tut-callout">
          <span class="tut-card joker">JK★</span>
          <span>Never discard a Joker</span>
        </div>
      </div>
    `,
    chips: ['🖐 Drag cards to reorder hand', '⚡ Sort auto-sorts new draws']
  },
  {
    target: '#btnBuyRace',
    pad: 6,
    radius: '999px',
    title: '5. Reflex BUY',
    summary: "Want an opponent's discard? Tap <strong>BUY</strong> before the bar runs out!",
    visual: `
      <div class="tut-flow">
        <span class="tut-badge gold">BUY Q♠</span>
        <span class="tut-arrow">→</span>
        <span class="tut-card black">Q♠</span>
        <span class="tut-arrow">+</span>
        <span class="tut-card back">★</span>
        <span class="tut-badge muted">+1 Penalty</span>
      </div>
      <div class="tut-callout-row">
        <div class="tut-callout"><span class="tut-badge green">⚡ Claimed!</span></div>
        <div class="tut-callout"><span class="tut-badge red">🔴 DENIED!</span><span>beat to it</span></div>
      </div>
    `,
    chips: ['♾ Unlimited buys before laying down', "🚫 Can't buy your own discard"]
  },
  {
    target: '#btnHeaderMenu',
    pad: 6,
    radius: '10px',
    title: '6. Scoring & Menu',
    summary: 'Empty your hand first to win the round — lowest score wins!',
    visual: `
      <div class="tut-score-grid">
        <div class="tut-score-tile"><span class="tut-score-rank">2–7</span><span class="tut-score-pts">5 pts</span></div>
        <div class="tut-score-tile"><span class="tut-score-rank">8–K</span><span class="tut-score-pts">10 pts</span></div>
        <div class="tut-score-tile"><span class="tut-score-rank">Ace</span><span class="tut-score-pts">20 pts</span></div>
        <div class="tut-score-tile"><span class="tut-score-rank">Joker</span><span class="tut-score-pts">50 pts</span></div>
      </div>
    `,
    chips: ['💾 Auto-saves + Save Codes in ⚙️', '🎚 Speed sliders & full rules in ⚙️']
  }
];

/* -------------------- DECK DRAW WITH EXPANSION (NO DISCARD RESHUFFLE) -------------------- */

function drawFromStock() {
  if (state.stock.length === 0) {
    state.decksInPlay += 1;
    const extraDeck = createSingleDeck(allocCardId);
    state.stock.push(...extraDeck);
    showToast('Stock empty! Added a fresh 54-card deck to Stock.');
  }
  return state.stock.pop();
}

/* -------------------- GAME FLOW & INITIALIZATION -------------------- */

function startNewMatch() {
  nextSession();
  cleanupDrag();
  clearAnimLayer();
  closeAllModals();
  closeHeaderMenu(false);
  clearPendingTurnState();

  state.tutorialOpen = false;
  state.modalPaused = false;
  document.getElementById('app')?.classList.remove('is-paused');
  state.tutorialStep = 0;
  renderTutorialOverlay(TUTORIAL_STEPS);

  state.roundIdx = 0;
  state.decksInPlay = DECK_COUNT;
  state.nextCardId = 1;
  state.newCardIds.clear();
  state.animatingCardIds.clear();
  state.aiWantBuyers = [];
  state.buyRace = null;
  state.buyDeniedText = '';
  state.sortMode = 'set';
  state.humanTurnNumber = 0;
  state.splitRunDeclared = false;
  state.splitReadyOnHumanTurn = null;
  state.discardBoughtForTurn = false;
  state.humanPassedBuyCardId = null;
  state.forcedTakeDiscardForIdx = -1;

  state.players = [
    { idx: 0, name: 'You',    isHuman: true,  hand: [], isDown: false, buysUsed: 0, totalScore: 0, roundScore: 0, turnCount: 0, splitReadyTurn: null },
    { idx: 1, name: 'Cipher', isHuman: false, hand: [], isDown: false, buysUsed: 0, totalScore: 0, roundScore: 0, turnCount: 0, splitReadyTurn: null },
    { idx: 2, name: 'Viper',  isHuman: false, hand: [], isDown: false, buysUsed: 0, totalScore: 0, roundScore: 0, turnCount: 0, splitReadyTurn: null },
    { idx: 3, name: 'Nova',   isHuman: false, hand: [], isDown: false, buysUsed: 0, totalScore: 0, roundScore: 0, turnCount: 0, splitReadyTurn: null }
  ];
  startRound();
  clearSavedGame();
}

function startRound() {
  nextSession();
  cleanupDrag();
  clearAnimLayer();
  clearPendingTurnState();

  const roundDef = ROUNDS[state.roundIdx];
  state.stock = createDeck(state.decksInPlay, allocCardId);
  state.discard = [];
  state.tableMelds = [];
  state.seenCards = [];
  state.playerPicked = [[], [], [], []];
  state.pendingBuy = null;
  state.newCardIds.clear();
  state.animatingCardIds.clear();
  state.aiWantBuyers = [];
  state.buyRace = null;
  state.buyDeniedText = '';
  state.humanTurnNumber = 0;
  state.splitRunDeclared = false;
  state.splitReadyOnHumanTurn = null;
  state.discardBoughtForTurn = false;
  state.humanPassedBuyCardId = null;
  state.forcedTakeDiscardForIdx = -1;
  initStagingSlots(roundDef);

  for (const p of state.players) {
    p.hand = [];
    p.isDown = false;
    p.buysUsed = 0;
    p.roundScore = 0;
    p.turnCount = 0;
    p.splitReadyTurn = null;
    for (let i = 0; i < roundDef.deal; i++) {
      p.hand.push(state.stock.pop());
    }
  }

  if (!applyActiveSort()) {
    state.players[0].hand.sort((a, b) => {
      if (a.isJoker !== b.isJoker) return a.isJoker ? 1 : -1;
      if (a.rank !== b.rank) return a.rank - b.rank;
      return SUITS.indexOf(a.suit) - SUITS.indexOf(b.suit);
    });
  }

  state.turnIdx = state.roundIdx % 4;
  state.phase = 'PRE_ROUND';

  const starter = state.players[state.turnIdx];
  setTicker(
    `Round ${roundDef.num}: ${roundDef.name} — ${starter.name} ${starter.idx === 0 ? 'go' : 'goes'} first. Tap "Flip to Begin"!`,
    true
  );
  renderAll();
  if (state.roundIdx > 0) autoSaveGame();
}

async function flipToBegin() {
  if (isGamePaused() || state.phase !== 'PRE_ROUND') return;
  const session = state.sessionId;
  const roundDef = ROUNDS[state.roundIdx];
  state.phase = 'ANIMATING';
  renderAll();

  let firstDiscard = drawFromStock();
  let guard = 0;
  while (firstDiscard && firstDiscard.isJoker && guard < 12) {
    state.stock.unshift(firstDiscard);
    firstDiscard = drawFromStock();
    guard++;
  }
  if (firstDiscard) {
    firstDiscard.discardedBy = -1;
    await animateCardFlight('stockSlot', 'discardSlot', firstDiscard, false, 460);
    if (!isSessionActive(session)) return;
    state.discard.push(firstDiscard);
    recordSeenCard(firstDiscard);
  }

  state.phase = 'DRAW';
  if (state.players[state.turnIdx]) {
    state.players[state.turnIdx].turnCount = 1;
  }
  if (state.turnIdx === 0) {
    state.humanTurnNumber = 1;
    refreshAIWantBuyers();
    const top = state.discard[state.discard.length - 1];
    if (state.aiWantBuyers.length > 0 && top) {
      const names = state.aiWantBuyers.map(i => state.players[i].name).join(', ');
      setTicker(`Your turn! (${names} wants ${cardText(top)} if you pass)`, true);
    } else {
      setTicker(`Round ${roundDef.num}: Your turn — tap or drag Stock/Discard to draw.`, true);
    }
    renderAll();
    autoSaveGame();
  } else {
    setTicker(`Round ${roundDef.num}: ${state.players[state.turnIdx].name}'s turn...`);
    renderAll();
    autoSaveGame();
    scheduleTimer(() => runAITurn(session), Math.round(700 * settings.animPace), session);
  }
}

function initStagingSlots(roundDef) {
  state.stagingSlots = [];
  for (let i = 0; i < roundDef.sets; i++) {
    state.stagingSlots.push({ type: 'set', label: `SET ${i + 1} (3+)`, cards: [] });
  }
  for (let i = 0; i < roundDef.runs; i++) {
    state.stagingSlots.push({ type: 'run', label: `RUN ${i + 1} (4+)`, cards: [] });
  }
}

function returnAllStagedCardsToHand() {
  const human = state.players[0];
  let returned = false;
  for (const slot of state.stagingSlots) {
    while (slot.cards.length > 0) {
      human.hand.push(slot.cards.pop());
      returned = true;
    }
  }
  return returned;
}

/* -------------------- AI BUY SIGNALING & REFLEX BUYING RACE -------------------- */

function refreshAIWantBuyers() {
  const topDiscard = state.discard[state.discard.length - 1];
  if (!topDiscard || state.turnIdx !== 0 || state.phase !== 'DRAW') {
    state.aiWantBuyers = [];
    return;
  }
  const wanters = [];
  for (let idx = 1; idx < state.players.length; idx++) {
    const ai = state.players[idx];
    if (!ai.isDown && topDiscard.discardedBy !== idx && aiShouldBuy(ai, topDiscard, state)) {
      wanters.push(idx);
    }
  }
  state.aiWantBuyers = wanters;
}

function flashBuyDenied(aiIdx, card, session, reason = 'claimed') {
  const ai = state.players[aiIdx];
  if (state.buyDeniedTimerId) {
    cancelTimer(state.buyDeniedTimerId);
    state.buyDeniedTimerId = null;
  }
  state.buyDeniedText = 'DENIED!';
  renderBuyButton();
  if (reason === 'wanted') {
    showOppAction(aiIdx, 'WANTED! DENIED', 'buy');
    setTicker(`${ai.name} wants ${cardText(card)} — BUY DENIED!`, true);
    showToast(`${ai.name} wants ${cardText(card)} — Buy DENIED!`, true);
  } else {
    showOppAction(aiIdx, 'CLAIMED! DENIED', 'buy');
    setTicker(`${ai.name} claimed ${cardText(card)} — BUY DENIED!`, true);
    showToast(`${ai.name} vetoed your buy!`, true);
  }

  state.buyDeniedTimerId = scheduleTimer(() => {
    state.buyDeniedTimerId = null;
    if (!isSessionActive(session)) return;
    state.buyDeniedText = '';
    renderBuyButton();
  }, 2500, session);
}

function openPostDiscardBuyWindow(discarderIdx, nextIdx, discCard, session = state.sessionId) {
  if (!isSessionActive(session)) return;
  const human = state.players[0];
  if (nextIdx === 0 || !discCard || !human || human.isDown || discCard.discardedBy === 0) {
    advanceTurn(session);
    return;
  }

  const nextAI = state.players[nextIdx];
  const nextWantsDiscard = Boolean(nextAI && aiShouldTakeDiscard(nextAI, discCard, state));

  const higherPriorityBuyers = [];
  for (let offset = 1; offset <= 3; offset++) {
    const idx = (nextIdx + offset) % 4;
    if (idx === 0) break;
    if (idx === discarderIdx) continue;
    const ai = state.players[idx];
    if (ai && !ai.isDown && aiShouldBuy(ai, discCard, state)) {
      higherPriorityBuyers.push({ idx, gain: aiBuyGain(ai, discCard, state) });
    }
  }

  state.phase = 'BUYING';
  const durationMs = (nextWantsDiscard || higherPriorityBuyers.length > 0)
    ? settings.aiBuyDelayMs
    : Math.max(2400, settings.aiBuyDelayMs + 700);

  const race = {
    mode: 'post_discard',
    passedCard: discCard,
    discarderIdx,
    nextIdx,
    nextWantsDiscard,
    higherPriorityBuyers,
    humanEligible: true,
    resolved: false,
    durationMs,
    deadline: Date.now() + durationMs,
    session,
    timerId: null,
    pausedRemainingMs: null,
    onTimeout: null
  };
  race.onTimeout = () => {
    if (!isSessionActive(session) || race.resolved) return;
    race.resolved = true;
    state.buyRace = null;
    state.humanPassedBuyCardId = discCard.id;
    advanceTurn(session);
  };
  state.buyRace = race;

  setTicker(`${state.players[discarderIdx].name} discarded ${cardText(discCard)} — tap BUY fast!`, true);
  renderAll();

  race.timerId = scheduleTimer(race.onTimeout, durationMs, session);
}

async function triggerBuyingWindow(activePlayerIdx, passedCard, session = state.sessionId) {
  if (!isSessionActive(session)) return;
  state.aiWantBuyers = [];

  if (!passedCard || state.discard.length === 0) {
    state.humanPassedBuyCardId = null;
    completeAIStockDraw(activePlayerIdx, session);
    return;
  }

  const humanAlreadyPassed = state.humanPassedBuyCardId === passedCard.id;
  if (humanAlreadyPassed) state.humanPassedBuyCardId = null;

  const queue = [];
  for (let offset = 1; offset <= 3; offset++) {
    const idx = (activePlayerIdx + offset) % 4;
    const p = state.players[idx];
    if (!p.isDown && passedCard.discardedBy !== idx) {
      queue.push(idx);
    }
  }

  if (queue.length === 0) {
    completeAIStockDraw(activePlayerIdx, session);
    return;
  }

  const humanPos = queue.indexOf(0);
  const humanEligible = humanPos !== -1 && !humanAlreadyPassed;
  const interestedAIs = [];
  for (let pos = 0; pos < queue.length; pos++) {
    const idx = queue[pos];
    if (idx === 0) continue;
    const ai = state.players[idx];
    if (aiShouldBuy(ai, passedCard, state)) {
      interestedAIs.push({
        idx,
        gain: aiBuyGain(ai, passedCard, state),
        aheadOfHuman: humanEligible && pos < humanPos
      });
    }
  }

  if (!humanEligible) {
    if (interestedAIs.length > 0) {
      state.phase = 'BUYING';
      renderAll();
      await sleep(Math.round(520 * settings.animPace), session);
      if (!isSessionActive(session)) return;
      await executeBuy(interestedAIs[0].idx, session);
      if (!isSessionActive(session)) return;
    }
    completeAIStockDraw(activePlayerIdx, session);
    return;
  }

  state.phase = 'BUYING';
  const durationMs = interestedAIs.length > 0
    ? settings.aiBuyDelayMs
    : Math.max(2400, settings.aiBuyDelayMs + 700);

  const race = {
    mode: 'stock_pass',
    passedCard,
    activePlayerIdx,
    session,
    durationMs,
    deadline: Date.now() + durationMs,
    interestedAIs,
    humanEligible: true,
    resolved: false,
    timerId: null,
    pausedRemainingMs: null,
    onTimeout: null
  };
  race.onTimeout = async () => {
    if (!isSessionActive(session) || race.resolved) return;
    race.resolved = true;
    state.buyRace = null;
    if (race.interestedAIs.length > 0) {
      await executeBuy(race.interestedAIs[0].idx, session);
      if (!isSessionActive(session)) return;
    }
    completeAIStockDraw(activePlayerIdx, session);
  };
  state.buyRace = race;

  setTicker(`${state.players[activePlayerIdx].name} passed ${cardText(passedCard)} — tap BUY fast!`, true);
  renderAll();

  race.timerId = scheduleTimer(race.onTimeout, durationMs, session);
}

async function handleHumanBuyClick() {
  if (isGamePaused()) return;
  const topDiscard = state.discard[state.discard.length - 1];
  if ((!state.buyRace || state.buyRace.resolved) && topDiscard && topDiscard.discardedBy === 0) {
    showToast("You can't buy a card you discarded!", true);
    return;
  }
  const race = state.buyRace;
  if (!race || race.resolved || !isSessionActive(race.session)) return;

  race.resolved = true;
  if (race.timerId) {
    cancelTimer(race.timerId);
    race.timerId = null;
  }
  race.pausedRemainingMs = null;
  state.buyRace = null;

  if (race.mode === 'post_discard') {
    if (race.nextWantsDiscard) {
      flashBuyDenied(race.nextIdx, race.passedCard, race.session, 'wanted');
      state.forcedTakeDiscardForIdx = race.nextIdx;
      advanceTurn(race.session);
      return;
    }
    if (race.higherPriorityBuyers.length > 0) {
      const buyerIdx = race.higherPriorityBuyers[0].idx;
      flashBuyDenied(buyerIdx, race.passedCard, race.session, 'claimed');
      await executeBuy(buyerIdx, race.session);
      if (!isSessionActive(race.session)) return;
      state.discardBoughtForTurn = true;
      advanceTurn(race.session);
      return;
    }
    await executeBuy(0, race.session);
    if (!isSessionActive(race.session)) return;
    state.discardBoughtForTurn = true;
    advanceTurn(race.session);
    return;
  }

  const vetoAI = race.interestedAIs.find(entry => entry.aheadOfHuman);
  if (vetoAI) {
    flashBuyDenied(vetoAI.idx, race.passedCard, race.session);
    await executeBuy(vetoAI.idx, race.session);
    if (!isSessionActive(race.session)) return;
    completeAIStockDraw(race.activePlayerIdx, race.session);
    return;
  }

  await executeBuy(0, race.session);
  if (!isSessionActive(race.session)) return;
  completeAIStockDraw(race.activePlayerIdx, race.session);
}

async function executeBuy(buyerIdx, session) {
  if (!isSessionActive(session)) return;
  const buyer = state.players[buyerIdx];
  const boughtCard = state.discard.pop();
  if (!boughtCard) return;
  const penaltyCard = drawFromStock();

  if (!buyer.isHuman) {
    showOppAction(buyerIdx, `BOUGHT ${cardText(boughtCard)}!`, 'buy');
    setTicker(`${buyer.name} bought ${cardText(boughtCard)} (+1 penalty)`, true);
    renderAll();
    await animateCardFlight('discardSlot', buyerIdx, boughtCard, false, 880, { isAI: true });
    if (!isSessionActive(session)) return;
    if (penaltyCard) {
      await animateCardFlight('stockSlot', buyerIdx, null, true, 820, { isAI: true });
      if (!isSessionActive(session)) return;
    }
    buyer.hand.push(boughtCard);
    if (penaltyCard) buyer.hand.push(penaltyCard);
  } else {
    buyer.hand.push(boughtCard);
    applyActiveSort();
    state.newCardIds.add(boughtCard.id);
    state.animatingCardIds.add(boughtCard.id);
    renderAll();

    try {
      const toEl = document.querySelector(`.hand-card-wrap[data-card-id="${boughtCard.id}"]`) || document.getElementById('handContainer');
      await animateCardFlight('discardSlot', toEl, boughtCard, false, 380);
    } finally {
      state.animatingCardIds.delete(boughtCard.id);
    }
    if (!isSessionActive(session)) return;
    renderAll();

    if (penaltyCard) {
      buyer.hand.push(penaltyCard);
      applyActiveSort();
      state.newCardIds.add(penaltyCard.id);
      state.animatingCardIds.add(penaltyCard.id);
      renderAll();

      try {
        const penEl = document.querySelector(`.hand-card-wrap[data-card-id="${penaltyCard.id}"]`) || document.getElementById('handContainer');
        await animateCardFlight('stockSlot', penEl, null, true, 360);
      } finally {
        state.animatingCardIds.delete(penaltyCard.id);
      }
      if (!isSessionActive(session)) return;
    }
  }

  buyer.buysUsed++;
  recordPlayerPick(buyerIdx, boughtCard);

  if (buyer.isHuman) {
    showToast(`Bought ${cardText(boughtCard)}${penaltyCard ? ' + 1 penalty card!' : '!'}`);
  }
  setTicker(`${buyer.name} bought ${cardText(boughtCard)}${penaltyCard ? ' (+1 penalty)' : ''}`);
  renderAll();
  autoSaveGame();
}

function finishDrawAndProceed(activeIdx, session = state.sessionId) {
  if (!isSessionActive(session)) return;
  state.phase = 'PLAY';
  renderAll();
  if (activeIdx === 0) {
    setTicker('Your turn: Tap cards to play, or drag to Discard to end turn.');
  } else {
    scheduleTimer(() => runAIPlayPhase(activeIdx, session), Math.round(700 * settings.animPace), session);
  }
  autoSaveGame();
}

/* -------------------- HUMAN ACTIONS & COORDINATE-ACCURATE ANIMATIONS -------------------- */

async function drawStockToHuman(insertIdx = -1) {
  if (isGamePaused() || state.turnIdx !== 0 || state.phase !== 'DRAW') return;
  const session = state.sessionId;
  state.phase = 'ANIMATING';
  state.aiWantBuyers = [];

  const passedCard = state.discard[state.discard.length - 1];
  let buyingAiIdx = -1;
  if (passedCard) {
    for (let offset = 1; offset <= 3; offset++) {
      const idx = (0 + offset) % 4;
      const ai = state.players[idx];
      if (ai && !ai.isHuman && !ai.isDown && passedCard.discardedBy !== idx && aiShouldBuy(ai, passedCard, state)) {
        buyingAiIdx = idx;
        break;
      }
    }
  }

  if (buyingAiIdx !== -1) {
    state.phase = 'BUYING';
    renderAll();
    await executeBuy(buyingAiIdx, session);
    if (!isSessionActive(session)) return;
    state.phase = 'ANIMATING';
  }

  const drawn = drawFromStock();

  if (drawn) {
    const hand = state.players[0].hand;
    if (state.sortMode) {
      hand.push(drawn);
      applyActiveSort();
    } else if (insertIdx >= 0 && insertIdx <= hand.length) {
      hand.splice(insertIdx, 0, drawn);
    } else {
      hand.push(drawn);
    }
    state.newCardIds.add(drawn.id);
    state.animatingCardIds.add(drawn.id);
    renderAll();

    try {
      const toEl = document.querySelector(`.hand-card-wrap[data-card-id="${drawn.id}"]`) || document.getElementById('handContainer');
      await animateCardFlight('stockSlot', toEl, null, true, 340);
    } finally {
      state.animatingCardIds.delete(drawn.id);
    }
    if (!isSessionActive(session)) return;
    showToast(`Drew ${cardText(drawn)} from Stock`);
  }

  renderAll();
  finishDrawAndProceed(0, session);
}

async function drawDiscardToHuman(insertIdx = -1) {
  if (isGamePaused() || state.turnIdx !== 0 || state.phase !== 'DRAW' || state.discard.length === 0) return;
  const session = state.sessionId;
  state.phase = 'ANIMATING';
  state.aiWantBuyers = [];

  const discRect = getValidRect('discardSlot');
  const card = state.discard.pop();
  const hand = state.players[0].hand;
  if (state.sortMode) {
    hand.push(card);
    applyActiveSort();
  } else if (insertIdx >= 0 && insertIdx <= hand.length) {
    hand.splice(insertIdx, 0, card);
  } else {
    hand.push(card);
  }

  state.newCardIds.add(card.id);
  state.animatingCardIds.add(card.id);
  renderAll();

  try {
    const toEl = document.querySelector(`.hand-card-wrap[data-card-id="${card.id}"]`) || document.getElementById('handContainer');
    await animateCardFlight(discRect || 'discardSlot', toEl, card, false, 340);
  } finally {
    state.animatingCardIds.delete(card.id);
  }
  if (!isSessionActive(session)) return;

  recordPlayerPick(0, card);
  state.phase = 'PLAY';
  setTicker(`You took ${cardText(card)} from Discard. Tap to play or drag to Discard.`);
  renderAll();
  autoSaveGame();
}

async function stageHandCardWithAnim(cardId, slotIdx, fromRect = null) {
  const human = state.players[0];
  const slot = state.stagingSlots[slotIdx];
  if (!human || human.isDown || !slot || state.phase === 'ROUND_END') return;
  const idx = human.hand.findIndex(c => c.id === cardId);
  if (idx === -1) return;

  const session = state.sessionId;
  const startRect = fromRect
    || getValidRect(document.querySelector(`.hand-card-wrap[data-card-id="${cardId}"]`))
    || getValidRect('handContainer');

  const [moved] = human.hand.splice(idx, 1);
  state.newCardIds.delete(cardId);
  slot.cards.push(moved);
  state.animatingCardIds.add(cardId);
  renderAll();
  autoSaveGame();

  try {
    const toEl = document.querySelector(`.staging-card-wrap[data-slot-idx="${slotIdx}"][data-card-id="${cardId}"]`)
      || document.querySelector(`.staging-slot[data-slot-idx="${slotIdx}"]`);
    await animateCardFlight(startRect, toEl, moved, false, 340);
  } finally {
    state.animatingCardIds.delete(cardId);
    if (isSessionActive(session)) renderAll();
  }
}

async function returnStagedCardWithAnim(slotIdx, cardId, fromRect = null) {
  const human = state.players[0];
  const slot = state.stagingSlots[slotIdx];
  if (!human || !slot || state.phase === 'ROUND_END') return;
  const idx = slot.cards.findIndex(c => c.id === cardId);
  if (idx === -1) return;

  const session = state.sessionId;
  const startRect = fromRect
    || getValidRect(document.querySelector(`.staging-card-wrap[data-slot-idx="${slotIdx}"][data-card-id="${cardId}"]`))
    || getValidRect(document.querySelector(`.staging-slot[data-slot-idx="${slotIdx}"]`));

  const [moved] = slot.cards.splice(idx, 1);
  human.hand.push(moved);
  applyActiveSort();
  state.animatingCardIds.add(cardId);
  renderAll();
  autoSaveGame();

  try {
    const toEl = document.querySelector(`.hand-card-wrap[data-card-id="${cardId}"]`) || document.getElementById('handContainer');
    await animateCardFlight(startRect, toEl, moved, false, 340);
  } finally {
    state.animatingCardIds.delete(cardId);
    if (isSessionActive(session)) renderAll();
  }
}

function bounceJokerDiscard(msg = 'Taboo! Jokers cannot be discarded in Liverpool Rummy.') {
  const discSlot = document.getElementById('discardSlot');
  if (discSlot) {
    discSlot.classList.remove('shake');
    void discSlot.offsetWidth;
    discSlot.classList.add('shake');
  }
  showToast(msg, true);
}

function discardCardFromHuman(cardId, fromSlotIdx = -1) {
  if (isGamePaused() || state.turnIdx !== 0 || state.phase !== 'PLAY') return;
  const human = state.players[0];
  let card = null;

  const allHumanCards = [
    ...human.hand,
    ...state.stagingSlots.flatMap(s => s.cards)
  ];

  if (fromSlotIdx >= 0) {
    const slot = state.stagingSlots[fromSlotIdx];
    const idx = slot.cards.findIndex(c => c.id === cardId);
    if (idx === -1) return;
    card = slot.cards[idx];
  } else {
    const idx = human.hand.findIndex(c => c.id === cardId);
    if (idx === -1) return;
    card = human.hand[idx];
  }

  let usedJokerFallback = false;
  if (card.isJoker) {
    if (canDiscardJokerFallback(allHumanCards, human.isDown, state.tableMelds)) {
      usedJokerFallback = true;
    } else if (human.isDown && allHumanCards.every(c => c.isJoker)) {
      bounceJokerDiscard('You can lay off this Joker on a table meld!');
      return;
    } else {
      bounceJokerDiscard();
      return;
    }
  }

  if (fromSlotIdx >= 0) {
    const slot = state.stagingSlots[fromSlotIdx];
    const idx = slot.cards.findIndex(c => c.id === cardId);
    slot.cards.splice(idx, 1);
  } else {
    const idx = human.hand.findIndex(c => c.id === cardId);
    human.hand.splice(idx, 1);
  }

  state.newCardIds.delete(cardId);
  if (usedJokerFallback) {
    showToast('Last-card exception: discarded Joker (no other legal play).');
  }

  card.discardedBy = 0;
  state.discard.push(card);
  recordSeenCard(card);
  clearPendingTurnState();

  const remainingTotal = human.hand.length + state.stagingSlots.reduce((sum, s) => sum + s.cards.length, 0);
  if (remainingTotal === 0) {
    endRound(0);
    return;
  }

  advanceTurn();
}

/* -------------------- CONTRACT STAGING, SPLIT RUNS & MANUAL CONFIRM -------------------- */

function handleSplitRunClick() {
  if (isGamePaused()) return;
  const human = state.players[0];
  const roundDef = ROUNDS[state.roundIdx];
  if (!human || human.isDown || !roundDef || roundDef.runs < 2 || state.phase === 'ROUND_END') return;

  const targetReadyTurn = Math.max(
    (state.phase === 'PRE_ROUND' && state.turnIdx === 0) ? 2 : 1,
    (state.humanTurnNumber || 0) + 1
  );

  const emptyRunIdx = state.stagingSlots.findIndex(s => s.type === 'run' && s.cards.length === 0);
  if (emptyRunIdx !== -1) {
    for (let i = 0; i < state.stagingSlots.length; i++) {
      const slot = state.stagingSlots[i];
      if (slot.type !== 'run' || slot.cards.length < 8) continue;
      const split = splitRunCards(slot.cards);
      if (split) {
        slot.cards = split.firstCards;
        state.stagingSlots[emptyRunIdx].cards = split.secondCards;
        if (!state.splitRunDeclared) {
          state.splitRunDeclared = true;
          state.splitReadyOnHumanTurn = targetReadyTurn;
        }
        showToast(
          isHumanSplitReady()
            ? 'Split run into two consecutive runs!'
            : 'Split into two runs & announced! Lay down on your next turn.'
        );
        renderAll();
        autoSaveGame();
        return;
      }
    }
  }

  if (!state.splitRunDeclared) {
    state.splitRunDeclared = true;
    state.splitReadyOnHumanTurn = targetReadyTurn;
    showToast('Split Run announced! Eligible to lay down on your next turn.');
  } else {
    state.splitRunDeclared = false;
    state.splitReadyOnHumanTurn = null;
    showToast('Split Run announcement cleared.');
  }
  renderAll();
  autoSaveGame();
}

function clonePlain(val) {
  return JSON.parse(JSON.stringify(val));
}

function captureTurnBaseSnapshot() {
  return {
    humanHand: clonePlain(state.players[0].hand),
    humanIsDown: Boolean(state.players[0].isDown),
    stagingSlots: clonePlain(state.stagingSlots),
    tableMelds: clonePlain(state.tableMelds),
    seenCards: clonePlain(state.seenCards),
    playerPicked: clonePlain(state.playerPicked),
    meldIdCounter: Number(state.meldIdCounter || 1),
    newCardIds: Array.from(state.newCardIds)
  };
}

function ensureTurnBaseSnapshot() {
  if (!state.turnBaseSnapshot) {
    state.turnBaseSnapshot = captureTurnBaseSnapshot();
  }
}

function applyReplayableActions(base, actions) {
  if (!base) return null;
  const work = {
    hand: clonePlain(base.humanHand || []),
    isDown: Boolean(base.humanIsDown),
    stagingSlots: clonePlain(base.stagingSlots || []),
    tableMelds: clonePlain(base.tableMelds || []),
    seenCards: clonePlain(base.seenCards || []),
    playerPicked: clonePlain(base.playerPicked || [[], [], [], []]),
    meldIdCounter: Number(base.meldIdCounter || 1),
    newCardIds: new Set(base.newCardIds || []),
    pendingPlayCardIds: new Set(),
    pendingSwapMeldSlots: [],
    pendingContractDown: false
  };

  const recordSeenInWork = (c) => {
    if (c && !work.seenCards.some(x => x.id === c.id)) {
      work.seenCards.push(c);
    }
  };

  for (const act of actions) {
    if (!act || !act.type) return null;

    if (act.type === 'commit_contract') {
      if (work.isDown) return null;
      if (ROUNDS[state.roundIdx]?.mustGoOut && work.hand.length > 0) return null;
      const validated = [];
      for (const slot of work.stagingSlots) {
        const v = slot.type === 'set' ? validateSet(slot.cards) : validateRun(slot.cards);
        if (!v) return null;
        validated.push(v);
      }
      if (findDuplicateSetRanks(validated).size > 0) return null;
      const adjIdxs = findAdjacentSameSuitRunIndices(validated);
      for (const slot of work.stagingSlots) slot.cards = [];
      for (let i = 0; i < validated.length; i++) {
        const m = validated[i];
        work.tableMelds.push({
          id: work.meldIdCounter++,
          ownerIdx: 0,
          type: m.type,
          cards: m.cards,
          slots: m.slots || null,
          isSplit: adjIdxs.has(i)
        });
        m.cards.forEach(recordSeenInWork);
      }
      work.isDown = true;
      work.pendingContractDown = true;
      work.playerPicked[0] = [];
    } else if (act.type === 'layoff') {
      if (!work.isDown) return null;
      const cIdx = work.hand.findIndex(c => c.id === act.cardId);
      const meld = work.tableMelds.find(m => m.id === act.meldId);
      if (cIdx === -1 || !meld) return null;
      const card = work.hand[cIdx];
      const updated = extendMeld(meld, card, act.preferEnd || 'high');
      if (!updated) return null;
      meld.cards = updated.cards;
      meld.slots = updated.slots || null;
      work.hand.splice(cIdx, 1);
      work.newCardIds.delete(card.id);
      recordSeenInWork(card);
      work.pendingPlayCardIds.add(card.id);
    } else if (act.type === 'swap_joker') {
      if (!work.isDown) return null;
      const cIdx = work.hand.findIndex(c => c.id === act.cardId);
      const meld = work.tableMelds.find(m => m.id === act.meldId);
      if (cIdx === -1 || !meld) return null;
      const card = work.hand[cIdx];
      const swapIdx = canSwapJokerInMeld(card, meld);
      if (swapIdx === -1) return null;
      const claimedJoker = meld.slots[swapIdx].card;
      meld.slots[swapIdx].card = card;
      meld.cards = meld.slots.map(s => s.card);
      work.hand.splice(cIdx, 1, claimedJoker);
      work.newCardIds.delete(card.id);
      work.newCardIds.add(claimedJoker.id);
      recordSeenInWork(card);
      work.pendingSwapMeldSlots.push({ meldId: meld.id, cardId: card.id });
    } else {
      return null;
    }
  }

  return work;
}

function commitReplayedState(replayed, nextActions) {
  if (!replayed) return false;
  const human = state.players[0];
  if (state.sortMode) {
    human.hand = replayed.hand;
    applyActiveSort();
  } else {
    const currentIds = new Set(human.hand.map(c => c.id));
    const replayedMap = new Map(replayed.hand.map(c => [c.id, c]));
    const kept = human.hand.filter(c => replayedMap.has(c.id)).map(c => replayedMap.get(c.id));
    const added = replayed.hand.filter(c => !currentIds.has(c.id));
    human.hand = [...kept, ...added];
  }

  human.isDown = replayed.isDown;
  state.stagingSlots = replayed.stagingSlots;
  state.tableMelds = replayed.tableMelds;
  state.seenCards = replayed.seenCards;
  state.playerPicked = replayed.playerPicked;
  state.meldIdCounter = replayed.meldIdCounter;
  state.newCardIds = replayed.newCardIds;
  state.pendingPlayCardIds = replayed.pendingPlayCardIds;
  state.pendingSwapMeldSlots = replayed.pendingSwapMeldSlots;
  state.pendingContractDown = replayed.pendingContractDown;
  state.turnActions = nextActions;
  if (nextActions.length === 0) {
    state.turnBaseSnapshot = null;
  }
  return true;
}

function undoLastTurnPlay() {
  if (isGamePaused() || state.turnIdx !== 0 || state.phase !== 'PLAY' || !hasPendingTurnPlays()) return;
  const nextActions = state.turnActions.slice(0, -1);
  const replayed = applyReplayableActions(state.turnBaseSnapshot, nextActions);
  if (!commitReplayedState(replayed, nextActions)) return;
  setTicker('Undid last play — finish playing or drag a card to Discard to end turn.');
  renderAll();
  showToast('Undid last play.');
  autoSaveGame();
}

function flipPendingRunJoker(meldId, cardId) {
  if (isGamePaused() || state.turnIdx !== 0 || state.phase !== 'PLAY' || !state.turnBaseSnapshot) return;
  const targetIdx = state.turnActions.findIndex(
    a => a.type === 'layoff' && a.meldId === meldId && a.cardId === cardId
  );
  if (targetIdx === -1) return;

  const candidate = state.turnActions.map((a, idx) => (
    idx === targetIdx ? { ...a, preferEnd: a.preferEnd === 'low' ? 'high' : 'low' } : a
  ));
  const replayed = applyReplayableActions(state.turnBaseSnapshot, candidate);
  if (!replayed) {
    showToast('Undo later cards on this run first before moving this Joker.', true);
    return;
  }
  commitReplayedState(replayed, candidate);
  renderAll();

  const updatedMeld = state.tableMelds.find(m => m.id === meldId);
  const slot = updatedMeld?.slots?.find(s => s.card.id === cardId);
  if (slot) {
    const label = `${RANK_LABEL[slot.rank]}${SUIT_SYM[slot.suit]}`;
    showToast(`Moved Joker to ${label}!`);
    setTicker(`Joker now represents ${label} — drag to Discard when ready.`);
  }
  autoSaveGame();
}

function retractPendingCard(meldId, cardId) {
  if (isGamePaused() || state.turnIdx !== 0 || state.phase !== 'PLAY' || !state.turnBaseSnapshot) return;
  let targetIdx = -1;
  for (let i = state.turnActions.length - 1; i >= 0; i--) {
    const a = state.turnActions[i];
    if ((a.type === 'layoff' || a.type === 'swap_joker') && a.meldId === meldId && a.cardId === cardId) {
      targetIdx = i;
      break;
    }
  }
  if (targetIdx === -1) return;
  if (targetIdx === state.turnActions.length - 1) {
    undoLastTurnPlay();
    return;
  }

  const candidate = state.turnActions.filter((_, idx) => idx !== targetIdx);
  const replayed = applyReplayableActions(state.turnBaseSnapshot, candidate);
  if (!replayed) {
    showToast('Undo dependent plays first before taking this card back.', true);
    return;
  }
  commitReplayedState(replayed, candidate);
  renderAll();
  showToast('Returned card to hand.');
  setTicker('Returned card to hand — finish playing or drag to Discard.');
  autoSaveGame();
}

async function commitStagedContract() {
  if (isGamePaused()) return;
  const human = state.players[0];
  if (!human || human.isDown) return;

  if (state.turnIdx !== 0 || state.phase !== 'PLAY') {
    showToast('You can lay down during your Play phase after drawing.', true);
    return;
  }

  const validated = [];
  for (const slot of state.stagingSlots) {
    const v = slot.type === 'set' ? validateSet(slot.cards) : validateRun(slot.cards);
    if (!v) {
      showToast('Complete all required sets and runs before laying down.', true);
      return;
    }
    validated.push(v);
  }

  if (findDuplicateSetRanks(validated).size > 0) {
    showToast('You cannot lay down two sets of the same rank!', true);
    return;
  }

  const roundDef = ROUNDS[state.roundIdx];
  const adjacentRunIdxs = findAdjacentSameSuitRunIndices(validated);
  if (adjacentRunIdxs.size > 0 && !state.splitRunDeclared) {
    showToast('Tap Split now to announce — must announce 1 turn prior!', true);
    return;
  }
  if (adjacentRunIdxs.size > 0 && !isHumanSplitReady()) {
    showToast('Split Run announced! Wait until your next turn to lay it down.', true);
    return;
  }
  if (roundDef.mustGoOut && human.hand.length > 0) {
    showToast('Round 7: You must play every card in your hand across all 3 runs to lay down!', true);
    return;
  }

  ensureTurnBaseSnapshot();
  const session = state.sessionId;
  for (const slot of state.stagingSlots) slot.cards = [];
  for (let i = 0; i < validated.length; i++) {
    const m = validated[i];
    state.tableMelds.push({
      id: state.meldIdCounter++,
      ownerIdx: 0,
      type: m.type,
      cards: m.cards,
      slots: m.slots || null,
      isSplit: adjacentRunIdxs.has(i)
    });
    m.cards.forEach(c => recordSeenCard(c));
  }
  human.isDown = true;
  clearPlayerPicks(0);
  state.turnActions.push({ type: 'commit_contract' });
  state.pendingContractDown = true;

  if (adjacentRunIdxs.size > 0) {
    showToast(`Split Run staged — discard to lock it in!`);
    setTicker(`Split Run down! Undo anytime before discarding.`, true);
  } else {
    showToast(`${ROUNDS[state.roundIdx].name} down — discard to lock in!`);
    setTicker(`You laid down ${ROUNDS[state.roundIdx].name}! Undo anytime before discarding.`, true);
  }
  renderAll();
  autoSaveGame();

  const lockedEls = document.querySelectorAll('#stagingSlotsContainer .staging-slot.locked-meld');
  lockedEls.forEach(el => el.classList.add('lock-flash'));
  scheduleTimer(() => {
    if (!isSessionActive(session)) return;
    document.querySelectorAll('#stagingSlotsContainer .staging-slot.locked-meld.lock-flash')
      .forEach(el => el.classList.remove('lock-flash'));
  }, 700, session);

  if (human.hand.length === 0) {
    endRound(0);
  }
}

function applyContract(playerIdx, melds) {
  const player = state.players[playerIdx];
  const usedIds = new Set();
  const adjacentIdxs = findAdjacentSameSuitRunIndices(melds);
  for (let i = 0; i < melds.length; i++) {
    const m = melds[i];
    m.cards.forEach(c => usedIds.add(c.id));
    state.tableMelds.push({
      id: state.meldIdCounter++,
      ownerIdx: playerIdx,
      type: m.type,
      cards: m.cards,
      slots: m.slots || null,
      isSplit: adjacentIdxs.has(i)
    });
    m.cards.forEach(c => recordSeenCard(c));
  }
  player.hand = player.hand.filter(c => !usedIds.has(c.id));
  player.isDown = true;
  clearPlayerPicks(playerIdx);

  if (adjacentIdxs.size > 0) {
    setTicker(`${player.name} declares SPLIT and lays down ${ROUNDS[state.roundIdx].name}!`, true);
  } else {
    setTicker(`${player.name} laid down ${ROUNDS[state.roundIdx].name}!`, true);
  }
  renderAll();

  if (player.hand.length === 0) {
    endRound(playerIdx);
  }
}

/* -------------------- LAYING OFF & JOKER SWAPPING -------------------- */

async function dropCardOnTableMeld(cardId, meldId, fromRect = null, preferredEnd = null) {
  if (isGamePaused() || state.turnIdx !== 0 || state.phase !== 'PLAY' || !state.players[0].isDown) return;
  const session = state.sessionId;
  const human = state.players[0];
  const cIdx = human.hand.findIndex(c => c.id === cardId);
  if (cIdx === -1) return;
  const card = human.hand[cIdx];
  const meld = state.tableMelds.find(m => m.id === meldId);
  if (!meld) return;

  const meldRect = getValidRect(document.querySelector(`.meld-group[data-meld-id="${meldId}"]`)) || getValidRect('meldsContainer');

  const swapSlotIdx = canSwapJokerInMeld(card, meld);
  if (swapSlotIdx !== -1) {
    ensureTurnBaseSnapshot();
    const claimedJoker = meld.slots[swapSlotIdx].card;
    meld.slots[swapSlotIdx].card = card;
    meld.cards = meld.slots.map(s => s.card);
    human.hand.splice(cIdx, 1, claimedJoker);
    applyActiveSort();
    state.newCardIds.delete(cardId);
    state.newCardIds.add(claimedJoker.id);
    state.animatingCardIds.add(claimedJoker.id);
    recordSeenCard(card);
    state.turnActions.push({ type: 'swap_joker', meldId, cardId });
    state.pendingSwapMeldSlots.push({ meldId, cardId });
    showToast(`Swapped ${cardText(card)} for a Joker!`);
    setTicker(`Swapped ${cardText(card)} for Joker — tap it or Undo before discarding.`, true);
    renderAll();
    autoSaveGame();

    try {
      if (fromRect && meldRect) {
        await animateCardFlight(fromRect, meldRect, card, false, 320);
        if (!isSessionActive(session)) return;
      }
      const handTarget = document.querySelector(`.hand-card-wrap[data-card-id="${claimedJoker.id}"]`) || document.getElementById('handContainer');
      await animateCardFlight(meldRect || 'meldsContainer', handTarget, claimedJoker, false, 380);
    } finally {
      state.animatingCardIds.delete(claimedJoker.id);
      if (isSessionActive(session)) renderAll();
    }
    return;
  }

  const effEnd = (meld.type === 'run' && card.isJoker)
    ? (preferredEnd || chooseSmartJokerEnd(meld, human.hand))
    : 'high';
  const updated = extendMeld(meld, card, effEnd);
  if (updated) {
    ensureTurnBaseSnapshot();
    meld.cards = updated.cards;
    meld.slots = updated.slots || null;
    human.hand.splice(cIdx, 1);
    state.newCardIds.delete(cardId);
    recordSeenCard(card);
    state.turnActions.push({ type: 'layoff', meldId, cardId, preferEnd: effEnd });
    state.pendingPlayCardIds.add(cardId);

    const flipOpt = (meld.type === 'run' && card.isJoker) ? getRunJokerEndOptions(meld, cardId) : null;
    if (flipOpt) {
      const curSlot = flipOpt.currentEnd === 'low' ? meld.slots[0] : meld.slots[meld.slots.length - 1];
      const curLabel = `${RANK_LABEL[curSlot.rank]}${SUIT_SYM[curSlot.suit]}`;
      const altLabel = `${RANK_LABEL[flipOpt.otherRank]}${SUIT_SYM[flipOpt.suit]}`;
      setTicker(`Placed Joker as ${curLabel} — tap ⇄ ${altLabel} to switch ends or Undo before discarding.`, true);
    } else {
      setTicker(`You laid off ${cardText(card)}. Tap it or Undo to pull back before discarding.`);
    }
    renderAll();

    if (fromRect && meldRect) {
      await animateCardFlight(fromRect, meldRect, card, false, 340);
      if (!isSessionActive(session)) return;
    }
    if (human.hand.length === 0) {
      endRound(0);
    } else {
      autoSaveGame();
    }
  }
}

/* -------------------- AI TURN EXECUTION -------------------- */

async function completeAIStockDraw(idx, session = state.sessionId) {
  if (!isSessionActive(session) || state.phase === 'ROUND_END') return;
  const ai = state.players[idx];
  if (!ai || ai.isHuman) return;

  state.phase = 'ANIMATING';
  setTicker(`${ai.name} draws from Stock...`);
  showOppAction(idx, 'Drew Stock');
  renderAll();
  await animateCardFlight('stockSlot', idx, null, true, 860, { isAI: true });
  if (!isSessionActive(session)) return;

  const drawn = drawFromStock();
  if (drawn) ai.hand.push(drawn);
  finishDrawAndProceed(idx, session);
}

async function runAITurn(session = state.sessionId) {
  if (!isSessionActive(session) || state.phase === 'ROUND_END') return;
  const idx = state.turnIdx;
  const ai = state.players[idx];
  if (!ai || ai.isHuman) return;

  const pace = settings.animPace || 1;
  const discardAlreadyBought = state.discardBoughtForTurn;
  const forcedTake = state.forcedTakeDiscardForIdx === idx;
  state.discardBoughtForTurn = false;
  state.forcedTakeDiscardForIdx = -1;

  const topDiscard = state.discard[state.discard.length - 1];

  if (discardAlreadyBought) {
    await completeAIStockDraw(idx, session);
    return;
  }

  if (topDiscard && (forcedTake || aiShouldTakeDiscard(ai, topDiscard, state))) {
    const taken = state.discard.pop();
    setTicker(`${ai.name} takes ${cardText(taken)} from Discard...`);
    renderAll();
    showOppAction(idx, `Took ${cardText(taken)}`, 'buy');
    await animateCardFlight('discardSlot', idx, taken, false, 900, { isAI: true });
    if (!isSessionActive(session)) return;

    ai.hand.push(taken);
    recordPlayerPick(idx, taken);
    state.phase = 'PLAY';
    renderAll();
    autoSaveGame();
    await sleep(Math.round(650 * pace), session);
    if (!isSessionActive(session)) return;
    runAIPlayPhase(idx, session);
  } else {
    triggerBuyingWindow(idx, topDiscard, session);
  }
}

async function runAIPlayPhase(idx, session = state.sessionId) {
  if (!isSessionActive(session) || state.phase === 'ROUND_END') return;
  const ai = state.players[idx];
  const roundDef = ROUNDS[state.roundIdx];
  const pace = settings.animPace || 1;

  if (!ai.isDown) {
    const contract = findBestContract(ai.hand, roundDef);
    if (contract) {
      const hasSplit = findAdjacentSameSuitRunIndices(contract).size > 0;
      const aiTurn = ai.turnCount || 1;
      if (hasSplit && ai.splitReadyTurn == null) {
        ai.splitReadyTurn = aiTurn + 1;
        showOppAction(idx, 'SPLIT ANNOUNCED!', 'meld');
        setTicker(`${ai.name} announces Split Run! Can lay down next turn.`, true);
        renderAll();
        await sleep(Math.round(620 * pace));
        if (!isSessionActive(session)) return;
      } else if (!hasSplit || aiTurn >= ai.splitReadyTurn) {
        showOppAction(idx, hasSplit ? 'SPLIT! LAID DOWN' : 'LAID DOWN!', 'meld');
        setTicker(
          hasSplit
            ? `${ai.name} declares SPLIT and lays down ${roundDef.name}!`
            : `${ai.name} lays down ${roundDef.name}!`,
          true
        );
        const sampleCards = contract.slice(0, 2).map(m => m.cards[0]);
        await Promise.all(sampleCards.map((c, i) =>
          sleep(Math.round(i * 180 * pace)).then(() =>
            isSessionActive(session) ? animateCardFlight(idx, 'meldsContainer', c, false, 900, { isAI: true }) : null
          )
        ));
        if (!isSessionActive(session)) return;

        applyContract(idx, contract);
        if (state.phase === 'ROUND_END') return;
        await sleep(Math.round(700 * pace));
        if (!isSessionActive(session)) return;
      }
    }
  }

  if (ai.isDown) {
    let progressed = true;
    while (progressed && ai.hand.length > 0) {
      if (!isSessionActive(session)) return;
      progressed = false;

      // 1. Joker swaps first
      for (let i = 0; i < ai.hand.length; i++) {
        const c = ai.hand[i];
        const meld = state.tableMelds.find(m => canSwapJokerInMeld(c, m) !== -1);
        if (meld) {
          const sIdx = canSwapJokerInMeld(c, meld);
          const joker = meld.slots[sIdx].card;
          const meldTarget = getValidRect(document.querySelector(`.meld-group[data-meld-id="${meld.id}"]`)) || 'meldsContainer';
          showOppAction(idx, 'Swapped Joker!', 'buy');
          setTicker(`${ai.name} swaps ${cardText(c)} for a Joker!`, true);
          await animateCardFlight(idx, meldTarget, c, false, 840, { isAI: true });
          if (!isSessionActive(session)) return;
          await animateCardFlight(meldTarget, idx, joker, false, 840, { isAI: true });
          if (!isSessionActive(session)) return;

          meld.slots[sIdx].card = c;
          meld.cards = meld.slots.map(s => s.card);
          ai.hand.splice(i, 1, joker);
          recordSeenCard(c);
          renderAll();
          await sleep(Math.round(520 * pace));
          if (!isSessionActive(session)) return;
          progressed = true;
          break;
        }
      }
      if (progressed) continue;

      // 2. Layoffs (protect Jokers: prefer Runs over Sets; only play Joker on Set to win/avoid strand)
      const sorted = [...ai.hand].sort((a, b) => {
        if (a.isJoker !== b.isJoker) return a.isJoker ? -1 : 1;
        return cardPoints(b) - cardPoints(a);
      });
      for (const c of sorted) {
        let meld = null;
        if (c.isJoker) {
          meld = state.tableMelds.find(m => m.type === 'run' && canLayOffOnMeld(c, m));
          if (!meld && (ai.hand.length <= 2 || ai.hand.every(x => x.isJoker))) {
            meld = state.tableMelds.find(m => canLayOffOnMeld(c, m));
          }
        } else {
          meld = state.tableMelds.find(m => canLayOffOnMeld(c, m));
        }

        if (meld) {
          const meldTarget = getValidRect(document.querySelector(`.meld-group[data-meld-id="${meld.id}"]`)) || 'meldsContainer';
          showOppAction(idx, `Laid off ${cardText(c)}`, 'meld');
          setTicker(`${ai.name} lays off ${cardText(c)}.`);
          await animateCardFlight(idx, meldTarget, c, false, 820, { isAI: true });
          if (!isSessionActive(session)) return;

          const updated = extendMeld(meld, c);
          if (updated) {
            meld.cards = updated.cards;
            meld.slots = updated.slots || null;
            ai.hand = ai.hand.filter(x => x.id !== c.id);
            recordSeenCard(c);
            renderAll();
            await sleep(Math.round(520 * pace));
            if (!isSessionActive(session)) return;
            progressed = true;
            break;
          }
        }
      }
    }

    if (ai.hand.length === 0) {
      endRound(idx);
      return;
    }
  }

  const disc = aiChooseBestDiscard(ai, state);
  if (disc) {
    setTicker(`${ai.name} discards ${cardText(disc)}.`);
    ai.hand = ai.hand.filter(c => c.id !== disc.id);
    renderAll();
    showOppAction(idx, `Discarded ${cardText(disc)}`, 'discard');
    await animateCardFlight(idx, 'discardSlot', disc, false, 860, { isAI: true });
    if (!isSessionActive(session)) return;

    disc.discardedBy = idx;
    state.discard.push(disc);
    recordSeenCard(disc);
    renderAll();
    if (ai.hand.length === 0) {
      endRound(idx);
      return;
    }
    openPostDiscardBuyWindow(idx, (idx + 1) % 4, disc, session);
    return;
  }

  advanceTurn(session);
}

function advanceTurn(session = state.sessionId) {
  if (!isSessionActive(session)) return;
  sweepOrphanDragGhosts();
  clearPendingTurnState();
  state.turnIdx = (state.turnIdx + 1) % 4;
  state.phase = 'DRAW';
  const curPlayer = state.players[state.turnIdx];
  if (curPlayer) {
    curPlayer.turnCount = (curPlayer.turnCount || 0) + 1;
  }

  if (state.turnIdx === 0) {
    state.humanTurnNumber = (state.humanTurnNumber || 0) + 1;
    refreshAIWantBuyers();
    const top = state.discard[state.discard.length - 1];
    if (state.aiWantBuyers.length > 0 && top) {
      const names = state.aiWantBuyers.map(i => state.players[i].name).join(', ');
      setTicker(`Your turn! (${names} wants ${cardText(top)} if you pass)`, true);
    } else {
      setTicker('Your turn! Tap or drag Stock or Discard to draw.', true);
    }
    renderAll();
    autoSaveGame();
  } else {
    state.aiWantBuyers = [];
    renderAll();
    autoSaveGame();
    scheduleTimer(() => runAITurn(session), Math.round(780 * settings.animPace), session);
  }
}

/* -------------------- TUTORIAL CONTROLLER -------------------- */

function openTutorial() {
  if (state.tutorialOpen) return;
  cleanupDrag();
  closeHeaderMenu(false);
  ['settingsModal', 'scoreModal', 'rulesModal', 'discardModal', 'newGameModal', 'saveLoadModal'].forEach(closeModal);
  if (state.phase !== 'ROUND_END') closeModal('roundEndModal');
  if (state.modalPaused) state.modalPaused = false;
  pauseForTutorial();
  state.tutorialStep = 0;
  renderTutorialOverlay(TUTORIAL_STEPS);
  document.getElementById('tutorialCard')?.focus({ preventScroll: true });
}

function closeTutorial(restoreFocus = true) {
  if (!state.tutorialOpen) return;
  resumeFromTutorial();
  renderTutorialOverlay(TUTORIAL_STEPS);
  if (restoreFocus) {
    document.getElementById('btnHeaderMenu')?.focus({ preventScroll: true });
  }
}

function jumpToTutorialStep(stepIdx) {
  if (!state.tutorialOpen || !Number.isFinite(stepIdx)) return;
  state.tutorialStep = Math.max(0, Math.min(TUTORIAL_STEPS.length - 1, stepIdx));
  renderTutorialOverlay(TUTORIAL_STEPS);
}

function stepTutorial(delta) {
  const next = state.tutorialStep + delta;
  if (next >= TUTORIAL_STEPS.length) {
    closeTutorial(true);
    return;
  }
  state.tutorialStep = Math.max(0, next);
  renderTutorialOverlay(TUTORIAL_STEPS);
}

/* -------------------- ROUND END & SCORING -------------------- */

function endRound(winnerIdx) {
  state.phase = 'ROUND_END';
  clearPendingTurnState();
  state.aiWantBuyers = [];
  state.buyRace = null;
  state.buyDeniedText = '';
  state.discardBoughtForTurn = false;
  state.humanPassedBuyCardId = null;
  state.forcedTakeDiscardForIdx = -1;
  returnAllStagedCardsToHand();

  for (const p of state.players) {
    p.roundScore = handPoints(p.hand);
    p.totalScore += p.roundScore;
  }

  renderAll();
  renderRoundEndModal(winnerIdx);
  autoSaveGame();
  openModal('roundEndModal');
}

function nextRound() {
  closeModal('roundEndModal');
  if (state.roundIdx >= ROUNDS.length - 1) {
    startNewMatch();
  } else {
    state.roundIdx++;
    startRound();
  }
}

/* -------------------- HEADER SUBMENU POPOVER CONTROLLER -------------------- */

let headerMenuTrigger = null;
let headerMenuPopover = null;
let headerMenuSupportsPopover = false;

function closeHeaderMenu(restoreFocus = false) {
  if (!headerMenuPopover || !headerMenuTrigger) return;
  if (headerMenuSupportsPopover) {
    if (headerMenuPopover.matches(':popover-open')) {
      if (restoreFocus) headerMenuTrigger.focus({ preventScroll: true });
      headerMenuPopover.hidePopover();
    }
  } else if (headerMenuPopover.classList.contains('is-open')) {
    headerMenuPopover.classList.remove('is-open');
    headerMenuTrigger.setAttribute('aria-expanded', 'false');
    headerMenuPopover.style.left = '';
    headerMenuPopover.style.top = '';
    if (restoreFocus) headerMenuTrigger.focus({ preventScroll: true });
  }
}

function initHeaderMenu() {
  const trigger = document.getElementById('btnHeaderMenu');
  const popover = document.getElementById('headerMenu');
  const list = popover?.querySelector('.header-menu-list');
  if (!trigger || !popover || !list) return;

  const supportsPopover = Object.hasOwn(HTMLElement.prototype, 'popover');
  const supportsCommands = 'commandForElement' in HTMLButtonElement.prototype;
  const supportsAnchorPos = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('position-area: block-end');
  const supportsFocusgroup = 'focusGroup' in HTMLElement.prototype;

  headerMenuTrigger = trigger;
  headerMenuPopover = popover;
  headerMenuSupportsPopover = supportsPopover;

  const getItems = () => [...list.querySelectorAll('.header-menu-item')]
    .filter(item => !item.disabled && item.getAttribute('aria-disabled') !== 'true');
  const isMenuOpen = () => (supportsPopover ? popover.matches(':popover-open') : popover.classList.contains('is-open'));

  let enterOnOpen = false;
  let openedByPointer = false;

  const positionHeaderMenuFallback = () => {
    if (supportsAnchorPos || !isMenuOpen()) return;
    const rect = trigger.getBoundingClientRect();
    const menuW = Math.max(popover.offsetWidth || 176, 176);
    const menuH = popover.offsetHeight || 220;
    const pad = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = rect.right - menuW;
    left = Math.max(pad, Math.min(left, vw - menuW - pad));

    let top = rect.bottom + 6;
    if (top + menuH > vh - pad && rect.top - 6 - menuH >= pad) {
      top = rect.top - menuH - 6;
    }
    top = Math.max(pad, Math.min(top, vh - menuH - pad));

    popover.style.left = `${Math.round(left)}px`;
    popover.style.top = `${Math.round(top)}px`;
  };

  trigger.addEventListener('pointerdown', () => {
    openedByPointer = true;
    enterOnOpen = false;
  });

  if (supportsPopover && !supportsCommands) {
    trigger.removeAttribute('commandfor');
    trigger.removeAttribute('command');
    trigger.setAttribute('popovertarget', 'headerMenu');
    trigger.setAttribute('popovertargetaction', 'toggle');
  } else if (!supportsPopover) {
    trigger.removeAttribute('commandfor');
    trigger.removeAttribute('command');
    trigger.addEventListener('click', () => {
      const opening = !popover.classList.contains('is-open');
      popover.classList.toggle('is-open', opening);
      trigger.setAttribute('aria-expanded', String(opening));
      if (opening) {
        if (!supportsAnchorPos) positionHeaderMenuFallback();
        if (enterOnOpen) {
          enterOnOpen = false;
          openedByPointer = false;
          getItems()[0]?.focus({ preventScroll: true });
        } else if (openedByPointer) {
          openedByPointer = false;
          trigger.focus({ preventScroll: true });
        }
      } else {
        popover.style.left = '';
        popover.style.top = '';
      }
    });
    document.addEventListener('pointerdown', e => {
      if (!popover.classList.contains('is-open')) return;
      if (!popover.contains(e.target) && !trigger.contains(e.target)) {
        closeHeaderMenu(false);
      }
    });
  }

  if (supportsPopover) {
    popover.addEventListener('toggle', e => {
      const open = e.newState === 'open';
      trigger.setAttribute('aria-expanded', String(open));
      if (open) {
        if (!supportsAnchorPos) {
          requestAnimationFrame(() => {
            if (isMenuOpen()) positionHeaderMenuFallback();
          });
        }
        if (enterOnOpen) {
          enterOnOpen = false;
          openedByPointer = false;
          getItems()[0]?.focus({ preventScroll: true });
        } else if (openedByPointer) {
          openedByPointer = false;
          trigger.focus({ preventScroll: true });
        }
      } else {
        enterOnOpen = false;
        openedByPointer = false;
        popover.style.left = '';
        popover.style.top = '';
      }
    });
  }

  trigger.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') {
      openedByPointer = false;
      enterOnOpen = !isMenuOpen();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      openedByPointer = false;
      if (isMenuOpen()) {
        getItems()[0]?.focus({ preventScroll: true });
      } else {
        enterOnOpen = true;
        trigger.click();
      }
    } else if (e.key === 'Escape' && isMenuOpen()) {
      e.preventDefault();
      e.stopPropagation();
      closeHeaderMenu(true);
    }
  });

  list.addEventListener('pointermove', e => {
    const item = e.target.closest('.header-menu-item');
    if (!item || item.disabled) return;
    if (document.elementFromPoint(e.clientX, e.clientY)?.closest('.header-menu-item') !== item) return;
    if (document.activeElement !== item) item.focus({ preventScroll: true });
  });

  if (!supportsFocusgroup) {
    list.setAttribute('role', 'menu');
    getItems().forEach(item => item.setAttribute('role', 'menuitem'));
  }

  list.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeHeaderMenu(true);
      return;
    }
    if (e.key === 'Tab') {
      closeHeaderMenu(false);
      return;
    }
    const isNavKey = supportsFocusgroup
      ? (e.key === 'Home' || e.key === 'End')
      : ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key);
    if (!isNavKey) return;

    const items = getItems();
    if (items.length === 0) return;
    const cur = items.indexOf(document.activeElement);
    let next = 0;
    if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = items.length - 1;
    else if (cur < 0) next = e.key === 'ArrowUp' ? items.length - 1 : 0;
    else next = (cur + (e.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;

    e.preventDefault();
    if (!supportsFocusgroup) e.stopImmediatePropagation();
    items[next].focus({ preventScroll: true });
  });

  document.addEventListener('focusin', e => {
    if (!isMenuOpen()) return;
    if (!popover.contains(e.target) && !trigger.contains(e.target)) {
      closeHeaderMenu(false);
    }
  });

  window.addEventListener('resize', () => {
    if (isMenuOpen() && !supportsAnchorPos) positionHeaderMenuFallback();
  });
}

/* -------------------- SAVE / RESUME CONTROLLER -------------------- */

function autoSaveGame() {
  if (['PRE_ROUND', 'DRAW', 'PLAY', 'ROUND_END'].includes(state.phase)) {
    saveGameToStorage(state);
  }
}

function restoreSavedGame(rawSnapshot) {
  const snapshot = validateSaveSnapshot(rawSnapshot);
  if (!snapshot) return false;

  nextSession();
  cleanupDrag();
  clearAnimLayer();
  closeAllModals();
  closeHeaderMenu(false);

  state.modalPaused = false;
  state.tutorialOpen = false;
  document.getElementById('app')?.classList.remove('is-paused');
  state.tutorialStep = 0;
  renderTutorialOverlay(TUTORIAL_STEPS);

  state.roundIdx = snapshot.roundIdx;
  state.turnIdx = snapshot.turnIdx;
  state.phase = snapshot.phase;
  state.players = snapshot.players;
  state.stock = snapshot.stock;
  state.discard = snapshot.discard;
  state.tableMelds = snapshot.tableMelds;
  state.stagingSlots = snapshot.stagingSlots;
  state.seenCards = snapshot.seenCards;
  state.playerPicked = snapshot.playerPicked;
  state.meldIdCounter = snapshot.meldIdCounter;
  state.decksInPlay = snapshot.decksInPlay;
  state.nextCardId = snapshot.nextCardId;
  state.newCardIds = new Set(snapshot.newCardIds);
  state.animatingCardIds = new Set();
  state.aiWantBuyers = [];
  state.buyRace = null;
  state.buyDeniedText = '';
  state.sortMode = snapshot.sortMode;
  state.humanTurnNumber = snapshot.humanTurnNumber;
  state.splitRunDeclared = snapshot.splitRunDeclared;
  state.splitReadyOnHumanTurn = snapshot.splitReadyOnHumanTurn;
  state.discardBoughtForTurn = snapshot.discardBoughtForTurn;
  state.humanPassedBuyCardId = snapshot.humanPassedBuyCardId;
  state.forcedTakeDiscardForIdx = snapshot.forcedTakeDiscardForIdx;
  state.turnBaseSnapshot = snapshot.turnBaseSnapshot || null;
  state.turnActions = Array.isArray(snapshot.turnActions) ? snapshot.turnActions : [];
  state.pendingPlayCardIds = new Set(snapshot.pendingPlayCardIds || []);
  state.pendingSwapMeldSlots = Array.isArray(snapshot.pendingSwapMeldSlots) ? snapshot.pendingSwapMeldSlots : [];
  state.pendingContractDown = Boolean(snapshot.pendingContractDown);

  const session = state.sessionId;
  const roundDef = ROUNDS[state.roundIdx];
  renderAll();

  if (state.phase === 'PRE_ROUND') {
    const starter = state.players[state.turnIdx];
    setTicker(
      `Round ${roundDef.num}: ${roundDef.name} — ${starter.name} ${starter.idx === 0 ? 'go' : 'goes'} first. Tap "Flip to Begin"!`,
      true
    );
  } else if (state.phase === 'ROUND_END') {
    renderRoundEndModal(-1);
    openModal('roundEndModal');
  } else if (state.turnIdx === 0 && state.phase === 'DRAW') {
    refreshAIWantBuyers();
    const top = state.discard[state.discard.length - 1];
    if (state.aiWantBuyers.length > 0 && top) {
      const names = state.aiWantBuyers.map(i => state.players[i].name).join(', ');
      setTicker(`Your turn! (${names} wants ${cardText(top)} if you pass)`, true);
    } else {
      setTicker('Your turn! Tap or drag Stock or Discard to draw.', true);
    }
    renderAll();
  } else if (state.turnIdx === 0 && state.phase === 'PLAY') {
    setTicker('Your turn: Tap cards to play, or drag to Discard to end turn.');
  } else if (state.turnIdx !== 0 && state.phase === 'DRAW') {
    const ai = state.players[state.turnIdx];
    setTicker(`Round ${roundDef.num}: ${ai.name}'s turn...`);
    scheduleTimer(() => runAITurn(session), Math.round(780 * settings.animPace), session);
  } else if (state.turnIdx !== 0 && state.phase === 'PLAY') {
    const ai = state.players[state.turnIdx];
    setTicker(`Round ${roundDef.num}: ${ai.name}'s turn...`);
    scheduleTimer(() => runAIPlayPhase(state.turnIdx, session), Math.round(700 * settings.animPace), session);
  }

  return true;
}

/* -------------------- EVENT WIRING & BOOT -------------------- */

function bindUIEvents() {
  initHeaderMenu();

  document.querySelectorAll('[data-open-modal]').forEach(btn => {
    btn.addEventListener('click', () => {
      closeHeaderMenu(false);
      if (btn.dataset.openModal === 'settingsModal') syncSettingsUI();
      if (btn.dataset.openModal === 'saveLoadModal') {
        pauseForModal();
        syncSaveLoadUI();
      }
      openModal(btn.dataset.openModal);
    });
  });
  document.querySelectorAll('[data-close-modal]').forEach(btn => {
    btn.addEventListener('click', () => {
      closeModal(btn.dataset.closeModal);
      if (btn.dataset.closeModal === 'saveLoadModal') {
        resumeFromModal();
      }
    });
  });

  document.getElementById('btnSaveNow')?.addEventListener('click', () => {
    const snap = saveGameToStorage(state);
    if (!snap) {
      showToast('Wait for animation to finish before saving.', true);
      return;
    }
    syncSaveLoadUI();
    showToast('Game saved!');
  });

  document.getElementById('btnLoadSaved')?.addEventListener('click', () => {
    const saved = loadGameFromStorage();
    if (!saved) {
      showToast('No saved game found on this device.', true);
      syncSaveLoadUI();
      return;
    }
    if (restoreSavedGame(saved)) {
      showToast('Saved game resumed!');
    }
  });

  document.getElementById('btnDeleteSave')?.addEventListener('click', () => {
    clearSavedGame();
    syncSaveLoadUI();
    showToast('Saved game cleared.');
  });

  document.getElementById('btnCopySaveCode')?.addEventListener('click', async () => {
    const snap = saveGameToStorage(state) || loadGameFromStorage() || serializeGameState(state);
    if (!snap) {
      showToast('Wait for animation to finish before copying save code.', true);
      return;
    }
    const code = encodeSaveCode(snap);
    const input = document.getElementById('saveCodeInput');
    if (input) {
      input.value = code;
      input.focus();
      input.select();
    }
    let copied = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(code);
        copied = true;
      }
    } catch {
      copied = false;
    }
    syncSaveLoadUI();
    showToast(copied ? 'Save code copied!' : 'Save code generated — copy from the box below.');
  });

  document.getElementById('btnLoadSaveCode')?.addEventListener('click', () => {
    const input = document.getElementById('saveCodeInput');
    const snap = decodeSaveCode(input?.value || '');
    if (!snap) {
      showToast('Invalid save code.', true);
      return;
    }
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(SAVE_STORAGE_KEY, JSON.stringify(snap));
      }
    } catch {
      // Ignore storage access errors
    }
    if (restoreSavedGame(snap)) {
      showToast('Game loaded from save code!');
    }
  });

  document.getElementById('btnDiscardHistory')?.addEventListener('click', openDiscardHistory);
  document.getElementById('btnFlipBegin')?.addEventListener('click', flipToBegin);
  document.getElementById('btnUndoPlay')?.addEventListener('click', undoLastTurnPlay);
  document.getElementById('btnSplitRun')?.addEventListener('click', handleSplitRunClick);
  document.getElementById('btnLayDown')?.addEventListener('click', commitStagedContract);
  document.getElementById('btnBuyRace')?.addEventListener('click', handleHumanBuyClick);
  document.getElementById('btnSortSet')?.addEventListener('click', sortHandBySet);
  document.getElementById('btnSortRun')?.addEventListener('click', sortHandByRun);
  document.getElementById('btnNextRound')?.addEventListener('click', nextRound);
  document.getElementById('btnResetMatch')?.addEventListener('click', startNewMatch);

  document.getElementById('btnTutorial')?.addEventListener('click', openTutorial);
  document.getElementById('btnTutorialPrev')?.addEventListener('click', () => stepTutorial(-1));
  document.getElementById('btnTutorialNext')?.addEventListener('click', () => stepTutorial(1));
  document.getElementById('btnTutorialClose')?.addEventListener('click', () => closeTutorial(true));
  document.getElementById('tutDots')?.addEventListener('click', e => {
    const dot = e.target.closest('.tut-dot');
    if (dot) jumpToTutorialStep(Number(dot.dataset.tutStep));
  });

  document.addEventListener('keydown', e => {
    if (!state.tutorialOpen) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      closeTutorial(true);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      stepTutorial(1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      if (state.tutorialStep > 0) stepTutorial(-1);
    }
  });

  document.getElementById('sliderBuySpeed')?.addEventListener('input', e => {
    settings.aiBuyDelayMs = Number(e.target.value);
    saveSettings();
    syncSettingsUI();
  });
  document.getElementById('sliderAnimPace')?.addEventListener('input', e => {
    settings.animPace = Number(e.target.value);
    saveSettings();
    syncSettingsUI();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) autoSaveGame();
  });
  window.addEventListener('pagehide', autoSaveGame);
  window.addEventListener('resize', () => {
    renderHandOnly();
    fitTableMelds();
    if (state.tutorialOpen) positionTutorialOverlay(TUTORIAL_STEPS);
  });
}

function boot() {
  setPauseStateListener(() => renderBuyButton());
  syncSettingsUI();
  bindUIEvents();
  initDragEngine({
    drawStockToHuman,
    drawDiscardToHuman,
    stageHandCardWithAnim,
    returnStagedCardWithAnim,
    discardCardFromHuman,
    dropCardOnTableMeld,
    flipPendingRunJoker,
    retractPendingCard,
    saveProgress: autoSaveGame
  });

  const saved = loadGameFromStorage();
  if (saved && restoreSavedGame(saved)) {
    showToast(`Resumed saved game — Round ${ROUNDS[saved.roundIdx].num}!`);
  } else {
    startNewMatch();
  }
}

if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
