import { ROUNDS, SUITS, DECK_COUNT, SAVE_STORAGE_KEY } from './constants.js';
import {
  state,
  settings,
  saveSettings,
  allocCardId,
  nextSession,
  isSessionActive,
  scheduleTimer,
  pauseForTutorial,
  resumeFromTutorial,
  pauseForModal,
  resumeFromModal,
  isHumanSplitReady,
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
  renderBuyButton,
  syncSettingsUI,
  syncSaveLoadUI,
  renderRoundEndModal,
  renderTutorialOverlay,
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
    title: '1. Progressive Contracts',
    body: 'Liverpool Rummy spans <strong>7 progressive rounds</strong>, starting with 2 Sets and ending with 3 Runs. A <em>Set</em> is 3+ cards of the same rank; a <em>Run</em> is 4+ consecutive same-suit cards. Starting player rotates clockwise each round.'
  },
  {
    target: '#btnFlipBegin, .piles-row',
    title: '2. Flip to Begin & Deck Expansion',
    body: 'Review and organize your hand first, then tap <strong>Flip to Begin</strong>. Tap or drag <strong>Stock</strong> or <strong>Discard</strong> to draw (use <strong>History</strong> under Discard to inspect). When Stock empties, a fresh 54-card deck is added—Discard is never reshuffled.'
  },
  {
    target: '#btnBuyRace',
    title: '3. Reflex Buying & DENIED! Veto',
    body: 'When a player draws from Stock, hit the <strong>BUY</strong> button fast to claim the passed card (+1 penalty from Stock). You get unlimited buys, but can never buy your own discard. If an AI claims it first, <strong>BUY</strong> flashes <strong>DENIED!</strong> On your draw, <strong>🙋 WANTS TO BUY</strong> marks AIs eyeing the discard.'
  },
  {
    target: '#handTray',
    title: '4. NEW Highlights (Two-Tap)',
    body: 'Any card entering your hand glows <strong>NEW</strong> across turns until you hover it for &gt;0.5s or tap it. On your turn, the <strong>first tap</strong> clears the NEW highlight and the <strong>second tap</strong> plays it.'
  },
  {
    target: '#contractTray',
    title: '5. Contract Builder & Lay Down',
    body: 'Tap or drag cards into the <strong>Contract Builder</strong> across turns—cards stay there until you pull them back or lay down. On rounds requiring 2+ Runs, tap <strong>Split</strong> to announce a consecutive same-suit split run <strong>one turn prior</strong>. Once every slot is valid during your Play phase, press <strong>Lay Down</strong> to lock your contract in place (you and AIs can still lay off cards or swap Jokers on it).'
  },
  {
    target: '#discardSlot',
    title: '6. Locked Jokers & Drag-to-Discard',
    body: 'Jokers in a table run stay <strong>locked</strong> to their exact card—only swapping with that exact natural card frees them. Discarding a Joker is taboo (unless stuck with only Jokers). You must <strong>drag</strong> a card onto Discard to end your turn.'
  },
  {
    target: '#btnHeaderMenu',
    title: '7. Menu, Save & Scoring',
    body: 'Tap the <strong>⚙️ Menu</strong> gear icon in the top-right for <strong>Save / Load</strong>, <strong>Tutorial</strong>, <strong>Settings</strong> (AI Buy Speed &amp; Animation Pace), <strong>Scores</strong>, <strong>Rules</strong>, and <strong>New Game</strong>. Lowest total wins: <strong>2–7 = 5 pts</strong>, <strong>8–K = 10 pts</strong>, <strong>Ace = 20 pts</strong>, <strong>Joker = 50 pts</strong>.'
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

  state.tutorialOpen = false;
  state.modalPaused = false;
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
  if (state.phase !== 'PRE_ROUND') return;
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
    clearTimeout(state.buyDeniedTimerId);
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
    timerId: null
  };
  state.buyRace = race;

  setTicker(`${state.players[discarderIdx].name} discarded ${cardText(discCard)} — tap BUY fast!`, true);
  renderAll();

  race.timerId = scheduleTimer(() => {
    if (!isSessionActive(session) || race.resolved) return;
    race.resolved = true;
    state.buyRace = null;
    state.humanPassedBuyCardId = discCard.id;
    advanceTurn(session);
  }, durationMs, session);
}

async function triggerBuyingWindow(activePlayerIdx, passedCard, session = state.sessionId) {
  if (!isSessionActive(session)) return;
  state.aiWantBuyers = [];

  if (!passedCard || state.discard.length === 0) {
    state.humanPassedBuyCardId = null;
    finishDrawAndProceed(activePlayerIdx, session);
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
    finishDrawAndProceed(activePlayerIdx, session);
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
      await sleep(Math.round(520 * settings.animPace));
      if (!isSessionActive(session)) return;
      await executeBuy(interestedAIs[0].idx, session);
      if (!isSessionActive(session)) return;
    }
    finishDrawAndProceed(activePlayerIdx, session);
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
    timerId: null
  };
  state.buyRace = race;

  setTicker(`${state.players[activePlayerIdx].name} passed ${cardText(passedCard)} — tap BUY fast!`, true);
  renderAll();

  race.timerId = scheduleTimer(async () => {
    if (!isSessionActive(session) || race.resolved) return;
    race.resolved = true;
    state.buyRace = null;
    if (race.interestedAIs.length > 0) {
      await executeBuy(race.interestedAIs[0].idx, session);
      if (!isSessionActive(session)) return;
    }
    finishDrawAndProceed(activePlayerIdx, session);
  }, durationMs, session);
}

async function handleHumanBuyClick() {
  const topDiscard = state.discard[state.discard.length - 1];
  if ((!state.buyRace || state.buyRace.resolved) && topDiscard && topDiscard.discardedBy === 0) {
    showToast("You can't buy a card you discarded!", true);
    return;
  }
  const race = state.buyRace;
  if (!race || race.resolved || !isSessionActive(race.session)) return;

  race.resolved = true;
  if (race.timerId) {
    clearTimeout(race.timerId);
    race.timerId = null;
  }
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

  const vetoAI = race.interestedAIs.find(entry => entry.aheadOfHuman || entry.gain >= 52);
  if (vetoAI) {
    flashBuyDenied(vetoAI.idx, race.passedCard, race.session);
    await executeBuy(vetoAI.idx, race.session);
    if (!isSessionActive(race.session)) return;
    finishDrawAndProceed(race.activePlayerIdx, race.session);
    return;
  }

  await executeBuy(0, race.session);
  if (!isSessionActive(race.session)) return;
  finishDrawAndProceed(race.activePlayerIdx, race.session);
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
  if (state.turnIdx !== 0 || state.phase !== 'DRAW') return;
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
  if (state.turnIdx !== 0 || state.phase !== 'DRAW' || state.discard.length === 0) return;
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
  if (state.turnIdx !== 0 || state.phase !== 'PLAY') return;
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

  const remainingTotal = human.hand.length + state.stagingSlots.reduce((sum, s) => sum + s.cards.length, 0);
  if (remainingTotal === 0) {
    endRound(0);
    return;
  }

  advanceTurn();
}

/* -------------------- CONTRACT STAGING, SPLIT RUNS & MANUAL CONFIRM -------------------- */

function handleSplitRunClick() {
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

async function commitStagedContract() {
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

  const adjacentRunIdxs = findAdjacentSameSuitRunIndices(validated);
  if (adjacentRunIdxs.size > 0 && !state.splitRunDeclared) {
    showToast('Tap Split now to announce — must announce 1 turn prior!', true);
    return;
  }
  if (adjacentRunIdxs.size > 0 && !isHumanSplitReady()) {
    showToast('Split Run announced! Wait until your next turn to lay it down.', true);
    return;
  }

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
  if (adjacentRunIdxs.size > 0) {
    showToast(`Split Run Declared! ${ROUNDS[state.roundIdx].name} Locked!`);
    setTicker(`Split Run declared! You locked in ${ROUNDS[state.roundIdx].name}!`, true);
  } else {
    showToast(`Contract Locked! ${ROUNDS[state.roundIdx].name}!`);
    setTicker(`You locked in ${ROUNDS[state.roundIdx].name}!`, true);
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

async function dropCardOnTableMeld(cardId, meldId, fromRect = null) {
  if (state.turnIdx !== 0 || state.phase !== 'PLAY' || !state.players[0].isDown) return;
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
    const claimedJoker = meld.slots[swapSlotIdx].card;
    meld.slots[swapSlotIdx].card = card;
    meld.cards = meld.slots.map(s => s.card);
    human.hand.splice(cIdx, 1, claimedJoker);
    applyActiveSort();
    state.newCardIds.delete(cardId);
    state.newCardIds.add(claimedJoker.id);
    state.animatingCardIds.add(claimedJoker.id);
    recordSeenCard(card);
    showToast(`Swapped ${cardText(card)} for a Joker!`);
    setTicker(`You swapped ${cardText(card)} and claimed a Joker!`, true);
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

  const updated = extendMeld(meld, card);
  if (updated) {
    meld.cards = updated.cards;
    meld.slots = updated.slots || null;
    human.hand.splice(cIdx, 1);
    state.newCardIds.delete(cardId);
    recordSeenCard(card);
    setTicker(`You laid off ${cardText(card)}.`);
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
    setTicker(`${ai.name} draws from Stock...`);
    showOppAction(idx, 'Drew Stock');
    await animateCardFlight('stockSlot', idx, null, true, 860, { isAI: true });
    if (!isSessionActive(session)) return;

    const drawn = drawFromStock();
    if (drawn) ai.hand.push(drawn);
    state.phase = 'PLAY';
    renderAll();
    await sleep(Math.round(520 * pace));
    if (!isSessionActive(session)) return;
    runAIPlayPhase(idx, session);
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
    await sleep(Math.round(650 * pace));
    if (!isSessionActive(session)) return;
    runAIPlayPhase(idx, session);
  } else {
    setTicker(`${ai.name} draws from Stock...`);
    showOppAction(idx, 'Drew Stock');
    await animateCardFlight('stockSlot', idx, null, true, 860, { isAI: true });
    if (!isSessionActive(session)) return;

    const drawn = drawFromStock();
    if (drawn) ai.hand.push(drawn);
    renderAll();
    await sleep(Math.round(520 * pace));
    if (!isSessionActive(session)) return;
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
  closeHeaderMenu(false);
  pauseForTutorial();
  state.tutorialStep = 0;
  renderTutorialOverlay(TUTORIAL_STEPS);
}

function closeTutorial() {
  resumeFromTutorial();
  renderTutorialOverlay(TUTORIAL_STEPS);
}

function stepTutorial(delta) {
  const next = state.tutorialStep + delta;
  if (next >= TUTORIAL_STEPS.length) {
    closeTutorial();
    return;
  }
  state.tutorialStep = Math.max(0, next);
  renderTutorialOverlay(TUTORIAL_STEPS);
}

/* -------------------- ROUND END & SCORING -------------------- */

function endRound(winnerIdx) {
  state.phase = 'ROUND_END';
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
  document.getElementById('btnTutorialClose')?.addEventListener('click', closeTutorial);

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
  window.addEventListener('resize', renderHandOnly);
}

function boot() {
  syncSettingsUI();
  bindUIEvents();
  initDragEngine({
    drawStockToHuman,
    drawDiscardToHuman,
    stageHandCardWithAnim,
    returnStagedCardWithAnim,
    discardCardFromHuman,
    dropCardOnTableMeld,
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
