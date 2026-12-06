import { SUITS, RUN_SUIT_ORDER } from './constants.js';
import { state, drag } from './state.js';
import { canLayOffOnMeld, canSwapJokerInMeld } from './rules.js';
import { renderAll, renderHandOnly, renderCardHTML, showToast, openDiscardHistory } from './ui.js';

let gameActions = null;

export function sortHandBySet() {
  const human = state.players[0];
  if (!human) return;
  human.hand.sort((a, b) => {
    if (a.isJoker !== b.isJoker) return a.isJoker ? 1 : -1;
    if (a.rank !== b.rank) return a.rank - b.rank;
    return SUITS.indexOf(a.suit) - SUITS.indexOf(b.suit);
  });
  renderHandOnly();
}

export function sortHandByRun() {
  const human = state.players[0];
  if (!human) return;
  human.hand.sort((a, b) => {
    if (a.isJoker !== b.isJoker) return a.isJoker ? 1 : -1;
    const suitDiff = RUN_SUIT_ORDER.indexOf(a.suit) - RUN_SUIT_ORDER.indexOf(b.suit);
    if (suitDiff !== 0) return suitDiff;
    return a.rank - b.rank;
  });
  renderHandOnly();
}

function cardFitsStagingSlot(card, slot) {
  const naturals = slot.cards.filter(c => !c.isJoker);
  const jokers = slot.cards.filter(c => c.isJoker);
  if (slot.type === 'set') {
    if (naturals.length === 0) return !card.isJoker;
    if (card.isJoker) return jokers.length < naturals.length && jokers.length < 2;
    return card.rank === naturals[0].rank;
  } else {
    if (naturals.length === 0) return !card.isJoker;
    if (card.isJoker) return jokers.length < naturals.length && jokers.length < 2;
    if (card.suit !== naturals[0].suit) return false;
    return !naturals.some(c => c.rank === card.rank);
  }
}

function handleHumanHandCardTap(cardId) {
  if (state.turnIdx !== 0 || state.phase !== 'PLAY') return;
  const human = state.players[0];
  const idx = human.hand.findIndex(c => c.id === cardId);
  if (idx === -1) return;
  const card = human.hand[idx];

  // 1. If already down: auto-play onto table meld (Joker swap first, then Lay Off). Never discard!
  if (human.isDown) {
    const swapMeld = state.tableMelds.find(m => canSwapJokerInMeld(card, m) !== -1);
    if (swapMeld) {
      gameActions.dropCardOnTableMeld(cardId, swapMeld.id);
      return;
    }
    const layMeld = state.tableMelds.find(m => canLayOffOnMeld(card, m));
    if (layMeld) {
      gameActions.dropCardOnTableMeld(cardId, layMeld.id);
      return;
    }
    showToast('No table play for this card — drag to Discard to end turn.');
    return;
  }

  // 2. If not down yet: auto-slot into a matching Contract Staging Slot (never discard!)
  let targetSlotIdx = -1;

  for (let i = 0; i < state.stagingSlots.length; i++) {
    const slot = state.stagingSlots[i];
    if (slot.cards.length > 0 && cardFitsStagingSlot(card, slot)) {
      targetSlotIdx = i;
      break;
    }
  }

  if (targetSlotIdx === -1 && !card.isJoker) {
    const sameRankCount = human.hand.filter(c => !c.isJoker && c.rank === card.rank).length;
    const suitedNeighbors = human.hand.filter(c =>
      !c.isJoker && c.suit === card.suit && c.id !== card.id &&
      (Math.abs(c.rank - card.rank) <= 2 || (card.rank === 1 && c.rank >= 12) || (c.rank === 1 && card.rank >= 12))
    ).length;

    const emptySetIdx = state.stagingSlots.findIndex(s => s.type === 'set' && s.cards.length === 0);
    const emptyRunIdx = state.stagingSlots.findIndex(s => s.type === 'run' && s.cards.length === 0);

    if (emptySetIdx !== -1 && sameRankCount >= 2 && (emptyRunIdx === -1 || sameRankCount >= suitedNeighbors)) {
      targetSlotIdx = emptySetIdx;
    } else if (emptyRunIdx !== -1 && suitedNeighbors >= 1) {
      targetSlotIdx = emptyRunIdx;
    }
  }

  if (targetSlotIdx !== -1) {
    const [moved] = human.hand.splice(idx, 1);
    state.stagingSlots[targetSlotIdx].cards.push(moved);
    renderAll();
    gameActions.checkAndCommitStagedContract();
  } else {
    showToast('No matching play slot — drag to a slot or Discard.');
  }
}

function beginDragSession(e, info) {
  if (e.button && e.button !== 0) return;
  drag.active = true;
  drag.started = false;
  drag.pointerId = e.pointerId;
  drag.source = info.source;
  drag.card = info.card;
  drag.cardId = info.cardId;
  drag.fromSlotIdx = info.fromSlotIdx ?? -1;
  drag.startX = e.clientX;
  drag.startY = e.clientY;
  drag.insertIdx = -1;
  drag.hoverTarget = null;
}

function createDragGhost(x, y) {
  const ghost = document.createElement('div');
  ghost.className = 'drag-ghost';
  if (drag.source === 'stock' || !drag.card) {
    ghost.innerHTML = `<div class="stock-back" style="width:56px;height:82px;font-size:12px;"><span>DRAW</span></div>`;
  } else {
    ghost.innerHTML = renderCardHTML(drag.card, 'hand-card');
    const inner = ghost.firstElementChild;
    if (inner) inner.style.marginLeft = '0';
  }
  ghost.style.left = `${x}px`;
  ghost.style.top = `${y}px`;
  document.body.appendChild(ghost);
  drag.ghostEl = ghost;
}

function computeHandInsertIndex(clientX) {
  const wraps = [...document.querySelectorAll('#handContainer .hand-card-wrap')];
  if (wraps.length === 0) return 0;
  for (let i = 0; i < wraps.length; i++) {
    const r = wraps[i].getBoundingClientRect();
    if (clientX < r.left + r.width / 2) return i;
  }
  return wraps.length;
}

function updateDragHoverTargets(x, y) {
  document.querySelectorAll('.drop-hover').forEach(el => el.classList.remove('drop-hover'));
  drag.hoverTarget = null;

  const isPlay = state.turnIdx === 0 && state.phase === 'PLAY';
  const human = state.players[0];

  const handTray = document.getElementById('handTray');
  const hRect = handTray.getBoundingClientRect();
  if (x >= hRect.left && x <= hRect.right && y >= hRect.top - 16 && y <= hRect.bottom + 20) {
    handTray.classList.add('drop-hover');
    drag.hoverTarget = { kind: 'hand' };
    const newIdx = computeHandInsertIndex(x);
    if (newIdx !== drag.insertIdx) {
      drag.insertIdx = newIdx;
      renderHandOnly();
    }
    return;
  } else if (drag.insertIdx !== -1) {
    drag.insertIdx = -1;
    renderHandOnly();
  }

  if (drag.source === 'stock' || drag.source === 'discard') return;
  if (!isPlay) return;

  const discSlot = document.getElementById('discardSlot');
  const dRect = discSlot.getBoundingClientRect();
  if (x >= dRect.left - 14 && x <= dRect.right + 14 && y >= dRect.top - 14 && y <= dRect.bottom + 14) {
    discSlot.classList.add('drop-hover');
    drag.hoverTarget = { kind: 'discard' };
    return;
  }

  if (!human.isDown) {
    const slotEls = document.querySelectorAll('.staging-slot');
    for (const el of slotEls) {
      const r = el.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
        el.classList.add('drop-hover');
        drag.hoverTarget = { kind: 'staging', id: Number(el.dataset.slotIdx) };
        return;
      }
    }
  }

  if (human.isDown && drag.card) {
    const meldEls = document.querySelectorAll('.meld-group');
    for (const el of meldEls) {
      const r = el.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
        const mId = Number(el.dataset.meldId);
        const meld = state.tableMelds.find(m => m.id === mId);
        if (meld && (canSwapJokerInMeld(drag.card, meld) !== -1 || canLayOffOnMeld(drag.card, meld))) {
          el.classList.add('drop-hover');
          drag.hoverTarget = { kind: 'meld', id: mId };
          return;
        }
      }
    }
  }
}

function onGlobalPointerMove(e) {
  if (!drag.active || e.pointerId !== drag.pointerId) return;
  const dx = e.clientX - drag.startX;
  const dy = e.clientY - drag.startY;

  if (!drag.started) {
    if (Math.hypot(dx, dy) < 6) return;
    if (drag.source === 'discard' && !(state.turnIdx === 0 && state.phase === 'DRAW' && state.discard.length > 0)) {
      return;
    }
    drag.started = true;
    createDragGhost(e.clientX, e.clientY);
    renderAll();
  }

  e.preventDefault();
  if (drag.ghostEl) {
    drag.ghostEl.style.left = `${e.clientX}px`;
    drag.ghostEl.style.top = `${e.clientY}px`;
  }

  updateDragHoverTargets(e.clientX, e.clientY);
}

function onGlobalPointerUp(e) {
  if (!drag.active || e.pointerId !== drag.pointerId) return;

  const wasStarted = drag.started;
  const source = drag.source;
  const cardId = drag.cardId;
  const fromSlotIdx = drag.fromSlotIdx;
  const target = drag.hoverTarget;
  const insertIdx = drag.insertIdx;

  cleanupDrag();

  if (!wasStarted) {
    if (source === 'stock') {
      gameActions.drawStockToHuman(-1);
    } else if (source === 'discard') {
      openDiscardHistory();
    } else if (source === 'hand') {
      handleHumanHandCardTap(cardId);
    } else if (source === 'staging' && fromSlotIdx >= 0) {
      const slot = state.stagingSlots[fromSlotIdx];
      const idx = slot.cards.findIndex(c => c.id === cardId);
      if (idx !== -1) {
        const [c] = slot.cards.splice(idx, 1);
        state.players[0].hand.push(c);
        renderAll();
      }
    }
    return;
  }

  if (source === 'stock') {
    if (target && target.kind === 'hand') gameActions.drawStockToHuman(insertIdx);
    else renderAll();
    return;
  }

  if (source === 'discard') {
    if (target && target.kind === 'hand') gameActions.drawDiscardToHuman(insertIdx);
    else renderAll();
    return;
  }

  if (source === 'hand') {
    if (target && target.kind === 'hand') {
      const hand = state.players[0].hand;
      const oldIdx = hand.findIndex(c => c.id === cardId);
      if (oldIdx !== -1) {
        const [moved] = hand.splice(oldIdx, 1);
        let toIdx = insertIdx;
        if (toIdx < 0) toIdx = hand.length;
        if (oldIdx < toIdx) toIdx--;
        hand.splice(Math.max(0, Math.min(hand.length, toIdx)), 0, moved);
      }
      renderAll();
    } else if (target && target.kind === 'discard') {
      gameActions.discardCardFromHuman(cardId, -1);
      renderAll();
    } else if (target && target.kind === 'staging') {
      const hand = state.players[0].hand;
      const oldIdx = hand.findIndex(c => c.id === cardId);
      if (oldIdx !== -1) {
        const [moved] = hand.splice(oldIdx, 1);
        state.stagingSlots[target.id].cards.push(moved);
        renderAll();
        gameActions.checkAndCommitStagedContract();
      }
    } else if (target && target.kind === 'meld') {
      gameActions.dropCardOnTableMeld(cardId, target.id);
    } else {
      renderAll();
    }
    return;
  }

  if (source === 'staging' && fromSlotIdx >= 0) {
    const fromSlot = state.stagingSlots[fromSlotIdx];
    const sIdx = fromSlot.cards.findIndex(c => c.id === cardId);
    if (sIdx === -1) {
      renderAll();
      return;
    }

    if (target && target.kind === 'hand') {
      const [moved] = fromSlot.cards.splice(sIdx, 1);
      const hand = state.players[0].hand;
      const toIdx = insertIdx >= 0 ? Math.min(hand.length, insertIdx) : hand.length;
      hand.splice(toIdx, 0, moved);
      renderAll();
    } else if (target && target.kind === 'staging' && target.id !== fromSlotIdx) {
      const [moved] = fromSlot.cards.splice(sIdx, 1);
      state.stagingSlots[target.id].cards.push(moved);
      renderAll();
      gameActions.checkAndCommitStagedContract();
    } else if (target && target.kind === 'discard') {
      gameActions.discardCardFromHuman(cardId, fromSlotIdx);
      renderAll();
    } else {
      renderAll();
    }
  }
}

function onGlobalPointerCancel() {
  if (!drag.active) return;
  cleanupDrag();
  renderAll();
}

export function cleanupDrag() {
  if (drag.ghostEl) {
    drag.ghostEl.remove();
    drag.ghostEl = null;
  }
  document.querySelectorAll('.drop-hover').forEach(el => el.classList.remove('drop-hover'));
  drag.active = false;
  drag.started = false;
  drag.pointerId = null;
  drag.insertIdx = -1;
  drag.hoverTarget = null;
}

export function initDragEngine(actions) {
  gameActions = actions;

  const stockSlot = document.getElementById('stockSlot');
  const discardSlot = document.getElementById('discardSlot');
  const handContainer = document.getElementById('handContainer');
  const meldsContainer = document.getElementById('meldsContainer');

  stockSlot.addEventListener('pointerdown', e => {
    if (state.turnIdx !== 0 || state.phase !== 'DRAW') return;
    beginDragSession(e, { source: 'stock', card: null, cardId: null });
  });

  discardSlot.addEventListener('pointerdown', e => {
    const canDrawDiscard = state.turnIdx === 0 && state.phase === 'DRAW' && state.discard.length > 0;
    const topCard = state.discard[state.discard.length - 1] || null;
    beginDragSession(e, {
      source: 'discard',
      card: canDrawDiscard ? topCard : null,
      cardId: topCard ? topCard.id : null
    });
  });

  handContainer.addEventListener('pointerdown', e => {
    const wrap = e.target.closest('.hand-card-wrap');
    if (!wrap) return;
    const cardId = Number(wrap.dataset.cardId);
    const card = state.players[0]?.hand.find(c => c.id === cardId);
    if (!card) return;
    beginDragSession(e, { source: 'hand', card, cardId, fromSlotIdx: -1 });
  });

  meldsContainer.addEventListener('pointerdown', e => {
    const wrap = e.target.closest('.staging-card-wrap');
    if (!wrap) return;
    const slotIdx = Number(wrap.dataset.slotIdx);
    const cardId = Number(wrap.dataset.cardId);
    const slot = state.stagingSlots[slotIdx];
    const card = slot?.cards.find(c => c.id === cardId);
    if (!card) return;
    beginDragSession(e, { source: 'staging', card, cardId, fromSlotIdx: slotIdx });
  });

  window.addEventListener('pointermove', onGlobalPointerMove, { passive: false });
  window.addEventListener('pointerup', onGlobalPointerUp);
  window.addEventListener('pointercancel', onGlobalPointerCancel);
}
