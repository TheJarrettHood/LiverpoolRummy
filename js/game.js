import { ROUNDS, SUITS } from './constants.js';
import {
  state,
  nextSession,
  isSessionActive,
  scheduleTimer,
  sleep,
  recordSeenCard,
  recordPlayerPick,
  clearPlayerPicks
} from './state.js';
import {
  cardPoints,
  handPoints,
  cardText,
  createDeck,
  shuffleInPlace,
  validateSet,
  validateRun,
  extendMeld,
  canLayOffOnMeld,
  canSwapJokerInMeld,
  canDiscardJokerFallback
} from './rules.js';
import { findBestContract } from './solver.js';
import { aiShouldTakeDiscard, aiShouldBuy, aiChooseBestDiscard } from './ai.js';
import { animateCardFlight, showOppAction, clearAnimLayer } from './animations.js';
import {
  renderAll,
  renderHandOnly,
  renderCardHTML,
  setTicker,
  showToast,
  openModal,
  closeModal,
  closeAllModals
} from './ui.js';
import { initDragEngine, cleanupDrag, sortHandBySet, sortHandByRun } from './drag.js';

/* -------------------- DECK DRAW WITH RESHUFFLE -------------------- */

function drawFromStock() {
  if (state.stock.length === 0) {
    if (state.discard.length <= 1) return null;
    const top = state.discard.pop();
    state.stock = shuffleInPlace(state.discard.splice(0));
    state.discard = [top];
    showToast('Stock reshuffled from Discard pile!');
  }
  return state.stock.pop();
}

/* -------------------- GAME FLOW & INITIALIZATION -------------------- */

function startNewMatch() {
  nextSession();
  cleanupDrag();
  clearAnimLayer();
  closeAllModals();

  state.roundIdx = 0;
  state.players = [
    { idx: 0, name: 'You',    isHuman: true,  hand: [], isDown: false, buysUsed: 0, totalScore: 0, roundScore: 0 },
    { idx: 1, name: 'Cipher', isHuman: false, hand: [], isDown: false, buysUsed: 0, totalScore: 0, roundScore: 0 },
    { idx: 2, name: 'Viper',  isHuman: false, hand: [], isDown: false, buysUsed: 0, totalScore: 0, roundScore: 0 },
    { idx: 3, name: 'Nova',   isHuman: false, hand: [], isDown: false, buysUsed: 0, totalScore: 0, roundScore: 0 }
  ];
  startRound();
}

function startRound() {
  const session = nextSession();
  cleanupDrag();
  clearAnimLayer();
  document.getElementById('buySheet')?.classList.remove('open');

  const roundDef = ROUNDS[state.roundIdx];
  state.stock = createDeck();
  state.discard = [];
  state.tableMelds = [];
  state.seenCards = [];
  state.playerPicked = [[], [], [], []];
  state.pendingBuy = null;
  initStagingSlots(roundDef);

  for (const p of state.players) {
    p.hand = [];
    p.isDown = false;
    p.buysUsed = 0;
    p.roundScore = 0;
    for (let i = 0; i < roundDef.deal; i++) {
      p.hand.push(state.stock.pop());
    }
  }

  let firstDiscard = state.stock.pop();
  while (firstDiscard.isJoker) {
    state.stock.unshift(firstDiscard);
    firstDiscard = state.stock.pop();
  }
  state.discard.push(firstDiscard);
  recordSeenCard(firstDiscard);

  state.players[0].hand.sort((a, b) => {
    if (a.isJoker !== b.isJoker) return a.isJoker ? 1 : -1;
    if (a.rank !== b.rank) return a.rank - b.rank;
    return SUITS.indexOf(a.suit) - SUITS.indexOf(b.suit);
  });

  state.turnIdx = state.roundIdx % 4;
  state.phase = 'DRAW';

  setTicker(`Round ${roundDef.num}: ${roundDef.name} — ${state.players[state.turnIdx].name}'s turn`);
  renderAll();

  if (!state.players[state.turnIdx].isHuman) {
    scheduleTimer(() => runAITurn(session), 750, session);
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

/* -------------------- BUYING MECHANIC (UNLIMITED) -------------------- */

function triggerBuyingWindow(activePlayerIdx, passedCard, session = state.sessionId) {
  if (!isSessionActive(session)) return;
  if (!passedCard || state.discard.length === 0) {
    finishDrawAndProceed(activePlayerIdx, session);
    return;
  }

  const queue = [];
  for (let offset = 1; offset <= 3; offset++) {
    const idx = (activePlayerIdx + offset) % 4;
    const p = state.players[idx];
    if (!p.isDown) queue.push(idx);
  }

  if (queue.length === 0) {
    finishDrawAndProceed(activePlayerIdx, session);
    return;
  }

  state.phase = 'BUYING';
  state.pendingBuy = { passedCard, queue, activePlayerIdx, session };
  processNextBuyer();
}

function processNextBuyer() {
  if (!state.pendingBuy || !isSessionActive(state.pendingBuy.session)) return;

  if (state.pendingBuy.queue.length === 0) {
    const { activePlayerIdx, session } = state.pendingBuy;
    state.pendingBuy = null;
    finishDrawAndProceed(activePlayerIdx, session);
    return;
  }

  const { passedCard: card, activePlayerIdx, session } = state.pendingBuy;
  const buyerIdx = state.pendingBuy.queue.shift();
  const buyer = state.players[buyerIdx];

  if (buyer.isHuman) {
    document.getElementById('buySheetRemaining').textContent = `Unlimited • Bought: ${buyer.buysUsed}`;
    document.getElementById('buyPromptText').textContent = `${state.players[activePlayerIdx].name} passed ${cardText(card)}.`;
    document.getElementById('buyCardPreview').innerHTML = renderCardHTML(card, 'md');
    document.getElementById('buySheet').classList.add('open');
  } else {
    if (aiShouldBuy(buyer, card, state)) {
      state.pendingBuy = null;
      executeBuy(buyerIdx, session).then(() => {
        if (!isSessionActive(session)) return;
        scheduleTimer(() => finishDrawAndProceed(activePlayerIdx, session), 450, session);
      });
    } else {
      processNextBuyer();
    }
  }
}

function resolveHumanBuy(accepted) {
  document.getElementById('buySheet').classList.remove('open');
  if (!state.pendingBuy) return;
  const { activePlayerIdx, session } = state.pendingBuy;
  if (!isSessionActive(session)) return;

  if (accepted) {
    state.pendingBuy = null;
    executeBuy(0, session).then(() => {
      if (!isSessionActive(session)) return;
      finishDrawAndProceed(activePlayerIdx, session);
    });
  } else {
    processNextBuyer();
  }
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
    await Promise.all([
      animateCardFlight('discardSlot', buyerIdx, boughtCard, false, 480),
      sleep(140).then(() => isSessionActive(session) ? animateCardFlight('stockSlot', buyerIdx, null, true, 480) : null)
    ]);
  } else {
    await Promise.all([
      animateCardFlight('discardSlot', 0, boughtCard, false, 400),
      sleep(120).then(() => isSessionActive(session) ? animateCardFlight('stockSlot', 0, null, true, 400) : null)
    ]);
  }

  if (!isSessionActive(session)) return;

  buyer.hand.push(boughtCard);
  if (penaltyCard) buyer.hand.push(penaltyCard);
  buyer.buysUsed++;
  recordPlayerPick(buyerIdx, boughtCard);

  if (buyer.isHuman) {
    showToast(`Bought ${cardText(boughtCard)}${penaltyCard ? ' + 1 penalty card!' : '!'}`);
  }
  setTicker(`${buyer.name} bought ${cardText(boughtCard)}${penaltyCard ? ' (+1 penalty)' : ''}`);
  renderAll();
}

function finishDrawAndProceed(activeIdx, session = state.sessionId) {
  if (!isSessionActive(session)) return;
  state.phase = 'PLAY';
  renderAll();
  if (activeIdx === 0) {
    setTicker('Your turn: Tap cards to play, or drag to Discard to end turn.');
  } else {
    scheduleTimer(() => runAIPlayPhase(activeIdx, session), 650, session);
  }
}

/* -------------------- HUMAN ACTIONS -------------------- */

async function drawStockToHuman(insertIdx = -1) {
  if (state.turnIdx !== 0 || state.phase !== 'DRAW') return;
  const session = state.sessionId;
  state.phase = 'ANIMATING';
  const passedCard = state.discard[state.discard.length - 1];
  const drawn = drawFromStock();

  await animateCardFlight('stockSlot', 0, null, true, 320);
  if (!isSessionActive(session)) return;

  if (drawn) {
    const hand = state.players[0].hand;
    if (insertIdx >= 0 && insertIdx <= hand.length) hand.splice(insertIdx, 0, drawn);
    else hand.push(drawn);
    showToast(`Drew ${cardText(drawn)} from Stock`);
  }
  renderAll();
  triggerBuyingWindow(0, passedCard, session);
}

async function drawDiscardToHuman(insertIdx = -1) {
  if (state.turnIdx !== 0 || state.phase !== 'DRAW' || state.discard.length === 0) return;
  const session = state.sessionId;
  state.phase = 'ANIMATING';
  const card = state.discard.pop();
  renderAll();

  await animateCardFlight('discardSlot', 0, card, false, 320);
  if (!isSessionActive(session)) return;

  const hand = state.players[0].hand;
  if (insertIdx >= 0 && insertIdx <= hand.length) hand.splice(insertIdx, 0, card);
  else hand.push(card);
  recordPlayerPick(0, card);
  state.phase = 'PLAY';
  setTicker(`You took ${cardText(card)} from Discard. Tap to play or drag to Discard.`);
  renderAll();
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

  if (returnAllStagedCardsToHand()) {
    showToast('Returned incomplete staged cards to hand.');
  } else if (usedJokerFallback) {
    showToast('Last-card exception: discarded Joker (no other legal play).');
  }

  state.discard.push(card);
  recordSeenCard(card);

  if (human.hand.length === 0) {
    endRound(0);
    return;
  }

  advanceTurn();
}

/* -------------------- CONTRACT STAGING & AUTO-LOCK -------------------- */

function checkAndCommitStagedContract() {
  const human = state.players[0];
  if (human.isDown || state.turnIdx !== 0 || state.phase !== 'PLAY') return;

  const validated = [];
  for (const slot of state.stagingSlots) {
    const v = slot.type === 'set' ? validateSet(slot.cards) : validateRun(slot.cards);
    if (!v) return;
    validated.push(v);
  }

  for (const slot of state.stagingSlots) slot.cards = [];
  for (const m of validated) {
    state.tableMelds.push({
      id: state.meldIdCounter++,
      ownerIdx: 0,
      type: m.type,
      cards: m.cards,
      slots: m.slots || null
    });
    m.cards.forEach(c => recordSeenCard(c));
  }
  human.isDown = true;
  clearPlayerPicks(0);
  showToast(`Contract Locked! You laid down ${ROUNDS[state.roundIdx].name}!`);
  setTicker(`You laid down ${ROUNDS[state.roundIdx].name}!`, true);
  renderAll();

  if (human.hand.length === 0) {
    endRound(0);
  }
}

function applyContract(playerIdx, melds) {
  const player = state.players[playerIdx];
  const usedIds = new Set();
  for (const m of melds) {
    m.cards.forEach(c => usedIds.add(c.id));
    state.tableMelds.push({
      id: state.meldIdCounter++,
      ownerIdx: playerIdx,
      type: m.type,
      cards: m.cards,
      slots: m.slots || null
    });
    m.cards.forEach(c => recordSeenCard(c));
  }
  player.hand = player.hand.filter(c => !usedIds.has(c.id));
  player.isDown = true;
  clearPlayerPicks(playerIdx);

  setTicker(`${player.name} laid down ${ROUNDS[state.roundIdx].name}!`, true);
  renderAll();

  if (player.hand.length === 0) {
    endRound(playerIdx);
  }
}

/* -------------------- LAYING OFF & JOKER SWAPPING -------------------- */

async function dropCardOnTableMeld(cardId, meldId) {
  if (state.turnIdx !== 0 || state.phase !== 'PLAY' || !state.players[0].isDown) return;
  const session = state.sessionId;
  const human = state.players[0];
  const cIdx = human.hand.findIndex(c => c.id === cardId);
  if (cIdx === -1) return;
  const card = human.hand[cIdx];
  const meld = state.tableMelds.find(m => m.id === meldId);
  if (!meld) return;

  const swapSlotIdx = canSwapJokerInMeld(card, meld);
  if (swapSlotIdx !== -1) {
    const claimedJoker = meld.slots[swapSlotIdx].card;
    meld.slots[swapSlotIdx].card = card;
    meld.cards = meld.slots.map(s => s.card);
    human.hand.splice(cIdx, 1, claimedJoker);
    recordSeenCard(card);
    showToast(`Swapped ${cardText(card)} for a Joker!`);
    setTicker(`You swapped ${cardText(card)} and claimed a Joker!`, true);
    renderAll();
    await animateCardFlight('meldsContainer', 0, claimedJoker, false, 380);
    if (!isSessionActive(session)) return;
    return;
  }

  const updated = extendMeld(meld, card);
  if (updated) {
    meld.cards = updated.cards;
    meld.slots = updated.slots || null;
    human.hand.splice(cIdx, 1);
    recordSeenCard(card);
    setTicker(`You laid off ${cardText(card)}.`);
    renderAll();
    if (human.hand.length === 0) endRound(0);
  }
}

/* -------------------- AI TURN EXECUTION -------------------- */

async function runAITurn(session = state.sessionId) {
  if (!isSessionActive(session) || state.phase === 'ROUND_END') return;
  const idx = state.turnIdx;
  const ai = state.players[idx];
  if (!ai || ai.isHuman) return;

  const topDiscard = state.discard[state.discard.length - 1];
  if (topDiscard && aiShouldTakeDiscard(ai, topDiscard, state)) {
    const taken = state.discard.pop();
    setTicker(`${ai.name} takes ${cardText(taken)} from Discard...`);
    renderAll();
    showOppAction(idx, `Took ${cardText(taken)}`, 'buy');
    await animateCardFlight('discardSlot', idx, taken, false, 480);
    if (!isSessionActive(session)) return;

    ai.hand.push(taken);
    recordPlayerPick(idx, taken);
    state.phase = 'PLAY';
    renderAll();
    await sleep(450);
    if (!isSessionActive(session)) return;
    runAIPlayPhase(idx, session);
  } else {
    setTicker(`${ai.name} draws from Stock...`);
    showOppAction(idx, 'Drew Stock');
    await animateCardFlight('stockSlot', idx, null, true, 460);
    if (!isSessionActive(session)) return;

    const drawn = drawFromStock();
    if (drawn) ai.hand.push(drawn);
    renderAll();
    await sleep(350);
    if (!isSessionActive(session)) return;
    triggerBuyingWindow(idx, topDiscard, session);
  }
}

async function runAIPlayPhase(idx, session = state.sessionId) {
  if (!isSessionActive(session) || state.phase === 'ROUND_END') return;
  const ai = state.players[idx];
  const roundDef = ROUNDS[state.roundIdx];

  if (!ai.isDown) {
    const contract = findBestContract(ai.hand, roundDef);
    if (contract) {
      showOppAction(idx, 'LAID DOWN!', 'meld');
      setTicker(`${ai.name} lays down ${roundDef.name}!`, true);
      const sampleCards = contract.slice(0, 2).map(m => m.cards[0]);
      await Promise.all(sampleCards.map((c, i) =>
        sleep(i * 110).then(() => isSessionActive(session) ? animateCardFlight(idx, 'meldsContainer', c, false, 480) : null)
      ));
      if (!isSessionActive(session)) return;

      applyContract(idx, contract);
      if (state.phase === 'ROUND_END') return;
      await sleep(550);
      if (!isSessionActive(session)) return;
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
          showOppAction(idx, 'Swapped Joker!', 'buy');
          setTicker(`${ai.name} swaps ${cardText(c)} for a Joker!`, true);
          await Promise.all([
            animateCardFlight(idx, 'meldsContainer', c, false, 460),
            sleep(140).then(() => isSessionActive(session) ? animateCardFlight('meldsContainer', idx, joker, false, 460) : null)
          ]);
          if (!isSessionActive(session)) return;

          meld.slots[sIdx].card = c;
          meld.cards = meld.slots.map(s => s.card);
          ai.hand.splice(i, 1, joker);
          recordSeenCard(c);
          renderAll();
          await sleep(420);
          if (!isSessionActive(session)) return;
          progressed = true;
          break;
        }
      }
      if (progressed) continue;

      // 2. Layoffs (highest point value first)
      const sorted = [...ai.hand].sort((a, b) => cardPoints(b) - cardPoints(a));
      for (const c of sorted) {
        const meld = state.tableMelds.find(m => canLayOffOnMeld(c, m));
        if (meld) {
          showOppAction(idx, `Laid off ${cardText(c)}`, 'meld');
          setTicker(`${ai.name} lays off ${cardText(c)}.`);
          await animateCardFlight(idx, 'meldsContainer', c, false, 460);
          if (!isSessionActive(session)) return;

          const updated = extendMeld(meld, c);
          if (updated) {
            meld.cards = updated.cards;
            meld.slots = updated.slots || null;
            ai.hand = ai.hand.filter(x => x.id !== c.id);
            recordSeenCard(c);
            renderAll();
            await sleep(420);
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
    await animateCardFlight(idx, 'discardSlot', disc, false, 460);
    if (!isSessionActive(session)) return;

    state.discard.push(disc);
    recordSeenCard(disc);
    renderAll();
    if (ai.hand.length === 0) {
      endRound(idx);
      return;
    }
    await sleep(320);
    if (!isSessionActive(session)) return;
  }

  advanceTurn(session);
}

function advanceTurn(session = state.sessionId) {
  if (!isSessionActive(session)) return;
  state.turnIdx = (state.turnIdx + 1) % 4;
  state.phase = 'DRAW';
  renderAll();

  if (state.turnIdx === 0) {
    setTicker('Your turn! Drag Stock or Discard into your hand.', true);
  } else {
    scheduleTimer(() => runAITurn(session), 750, session);
  }
}

/* -------------------- ROUND END & SCORING -------------------- */

function endRound(winnerIdx) {
  state.phase = 'ROUND_END';
  const winner = state.players[winnerIdx];
  const roundDef = ROUNDS[state.roundIdx];

  for (const p of state.players) {
    p.roundScore = handPoints(p.hand);
    p.totalScore += p.roundScore;
  }

  renderAll();

  const isFinal = state.roundIdx === ROUNDS.length - 1;
  document.getElementById('roundEndTitle').textContent = isFinal
    ? '🏆 Match Complete!'
    : `Round ${roundDef.num} Complete`;

  const sorted = [...state.players].sort((a, b) => a.totalScore - b.totalScore);
  document.getElementById('roundEndSubtitle').textContent = isFinal
    ? `${sorted[0].name} wins the Grandmaster Match with ${sorted[0].totalScore} pts!`
    : `${winner.name} went out first!`;

  const tbl = document.getElementById('roundEndTable');
  tbl.innerHTML = `
    <thead><tr><th>Player</th><th>Cards Left</th><th>Round</th><th>Total</th></tr></thead>
    <tbody>
      ${sorted.map(p => `
        <tr class="${p.isHuman ? 'me-row' : ''}">
          <td>${p.name}</td>
          <td>${p.hand.length}</td>
          <td>+${p.roundScore}</td>
          <td><strong>${p.totalScore}</strong></td>
        </tr>
      `).join('')}
    </tbody>
  `;

  document.getElementById('btnNextRound').textContent = isFinal
    ? 'Play New Match'
    : `Deal Round ${state.roundIdx + 2}`;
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

/* -------------------- EVENT WIRING & BOOT -------------------- */

function bindUIEvents() {
  document.querySelectorAll('[data-open-modal]').forEach(btn => {
    btn.addEventListener('click', () => openModal(btn.dataset.openModal));
  });
  document.querySelectorAll('[data-close-modal]').forEach(btn => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });

  document.getElementById('btnSortSet')?.addEventListener('click', sortHandBySet);
  document.getElementById('btnSortRun')?.addEventListener('click', sortHandByRun);
  document.getElementById('btnBuyPass')?.addEventListener('click', () => resolveHumanBuy(false));
  document.getElementById('btnBuyAccept')?.addEventListener('click', () => resolveHumanBuy(true));
  document.getElementById('btnNextRound')?.addEventListener('click', nextRound);
  document.getElementById('btnResetMatch')?.addEventListener('click', startNewMatch);

  window.addEventListener('resize', renderHandOnly);
}

function boot() {
  bindUIEvents();
  initDragEngine({
    drawStockToHuman,
    drawDiscardToHuman,
    discardCardFromHuman,
    checkAndCommitStagedContract,
    dropCardOnTableMeld
  });
  startNewMatch();
}

if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
