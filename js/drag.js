import { SUITS, RUN_SUIT_ORDER } from './constants.js';
import { state, drag, isGamePaused } from './state.js';
import { canLayOffOnMeld, canSwapJokerInMeld } from './rules.js';
import { getValidRect } from './animations.js';
import { renderAll, renderHandOnly, renderCardHTML, showToast, syncSortButtonsUI } from './ui.js';

let gameActions = null;
let hoverNewTimer = null;
let hoverNewCardId = null;

function clearHoverNewTimer() {
  if (hoverNewTimer) {
    clearTimeout(hoverNewTimer);
    hoverNewTimer = null;
  }
  hoverNewCardId = null;
}

export function applyActiveSort() {
  const human = state.players[0];
  if (!human || (state.sortMode !== 'set' && state.sortMode !== 'run')) return false;
  if (state.sortMode === 'set') {
    human.hand.sort((a, b) => {
      if (a.isJoker !== b.isJoker) return a.isJoker ? 1 : -1;
      if (a.rank !== b.rank) return a.rank - b.rank;
      return SUITS.indexOf(a.suit) - SUITS.indexOf(b.suit);
    });
  } else {
    human.hand.sort((a, b) => {
      if (a.isJoker !== b.isJoker) return a.isJoker ? 1 : -1;
      const suitDiff = RUN_SUIT_ORDER.indexOf(a.suit) - RUN_SUIT_ORDER.indexOf(b.suit);
      if (suitDiff !== 0) return suitDiff;
      return a.rank - b.rank;
    });
  }
  return true;
}

export function sortHandBySet() {
  if (state.sortMode === 'set') {
    state.sortMode = null;
    syncSortButtonsUI();
    return;
  }
  state.sortMode = 'set';
  applyActiveSort();
  syncSortButtonsUI();
  renderHandOnly();
}

export function sortHandByRun() {
  if (state.sortMode === 'run') {
    state.sortMode = null;
    syncSortButtonsUI();
    return;
  }
  state.sortMode = 'run';
  applyActiveSort();
  syncSortButtonsUI();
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

function handleHumanHandCardTap(cardId, cardEl = null) {
  if (state.phase === 'ROUND_END') return;
  const human = state.players[0];
  if (!human) return;
  const idx = human.hand.findIndex(c => c.id === cardId);
  if (idx === -1) return;

  // Two-tap acknowledgment: first tap on a NEW card only clears the highlight
  if (state.newCardIds.has(cardId)) {
    state.newCardIds.delete(cardId);
    renderHandOnly();
    return;
  }

  const card = human.hand[idx];
  const fromRect = getValidRect(cardEl) || getValidRect(document.querySelector(`.hand-card-wrap[data-card-id="${cardId}"]`));

  // 1. If already down: auto-play onto table meld (Joker swap first, then Lay Off) during Play phase. Never discard!
  if (human.isDown) {
    if (state.turnIdx !== 0 || state.phase !== 'PLAY') return;
    const swapMeld = state.tableMelds.find(m => canSwapJokerInMeld(card, m) !== -1);
    if (swapMeld) {
      gameActions.dropCardOnTableMeld(cardId, swapMeld.id, fromRect);
      return;
    }
    const layMeld = state.tableMelds.find(m => canLayOffOnMeld(card, m));
    if (layMeld) {
      gameActions.dropCardOnTableMeld(cardId, layMeld.id, fromRect);
      return;
    }
    showToast('No table play for this card — drag to Discard to end turn.');
    return;
  }

  // 2. If not down yet: auto-slot into a matching Contract Builder slot anytime (never auto-commits or discards!)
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
    gameActions.stageHandCardWithAnim(cardId, targetSlotIdx, fromRect);
  } else {
    showToast('No matching play slot — drag to a slot or Discard.');
  }
}

function beginDragSession(e, info) {
  if (isGamePaused()) return;
  if (e.button && e.button !== 0) return;
  if (drag.active) return;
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

export function sweepOrphanDragGhosts() {
  if (!drag.active) {
    document.querySelectorAll('.drag-ghost').forEach(el => el.remove());
  }
}

function createDragGhost(x, y) {
  document.querySelectorAll('.drag-ghost').forEach(el => el.remove());
  const ghost = document.createElement('div');
  ghost.className = 'drag-ghost';
  if (drag.source === 'stock' || !drag.card) {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 400;
    const gw = vw >= 960 ? 78 : (vw >= 640 ? 68 : 56);
    const gh = vw >= 960 ? 112 : (vw >= 640 ? 98 : 82);
    ghost.innerHTML = `<div class="stock-back" style="width:${gw}px;height:${gh}px;font-size:12px;"><span>DRAW</span></div>`;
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

  if (drag.source !== 'stock' && drag.source !== 'discard' && !human.isDown && state.phase !== 'ROUND_END') {
    const slotEls = document.querySelectorAll('#stagingSlotsContainer .staging-slot');
    for (const el of slotEls) {
      const r = el.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
        if (drag.insertIdx !== -1) {
          drag.insertIdx = -1;
          renderHandOnly();
        }
        el.classList.add('drop-hover');
        drag.hoverTarget = { kind: 'staging', id: Number(el.dataset.slotIdx) };
        return;
      }
    }
  }

  const handTray = document.getElementById('handTray');
  const hRect = handTray.getBoundingClientRect();
  const handTopThreshold = (drag.source === 'stock' || drag.source === 'discard') ? hRect.top - 16 : hRect.top;
  if (x >= hRect.left && x <= hRect.right && y >= handTopThreshold && y <= hRect.bottom + 20) {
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

  if (human.isDown && drag.card) {
    const meldEls = document.querySelectorAll('.meld-group');
    for (const el of meldEls) {
      const r = el.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
        const mId = Number(el.dataset.meldId);
        const meld = state.tableMelds.find(m => m.id === mId);
        if (meld && (canSwapJokerInMeld(drag.card, meld) !== -1 || canLayOffOnMeld(drag.card, meld))) {
          el.classList.add('drop-hover');
          const preferEnd = (meld.type === 'run' && drag.card.isJoker)
            ? (x < (r.left + r.width / 2) ? 'low' : 'high')
            : null;
          drag.hoverTarget = { kind: 'meld', id: mId, preferEnd };
          return;
        }
      }
    }
  }
}

function onGlobalPointerMove(e) {
  if (!drag.active || e.pointerId !== drag.pointerId) return;
  if (e.pointerType === 'mouse' && e.buttons === 0) {
    onGlobalPointerCancel();
    return;
  }
  const dx = e.clientX - drag.startX;
  const dy = e.clientY - drag.startY;

  if (!drag.started) {
    if (Math.hypot(dx, dy) < 6) return;
    if (drag.source === 'discard' && !(state.turnIdx === 0 && state.phase === 'DRAW' && state.discard.length > 0)) {
      return;
    }
    drag.started = true;
    clearHoverNewTimer();
    if (drag.source === 'hand' && drag.cardId != null) {
      state.newCardIds.delete(drag.cardId);
    }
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

  let wasStarted = false;
  let source = null;
  let cardId = null;
  let fromSlotIdx = -1;
  let target = null;
  let insertIdx = -1;

  try {
    if (drag.started) {
      updateDragHoverTargets(e.clientX, e.clientY);
    }
    wasStarted = drag.started;
    source = drag.source;
    cardId = drag.cardId;
    fromSlotIdx = drag.fromSlotIdx;
    target = drag.hoverTarget;
    insertIdx = drag.insertIdx;
  } finally {
    cleanupDrag();
  }

  if (!wasStarted) {
    if (source === 'stock') {
      if (state.turnIdx === 0 && state.phase === 'DRAW') gameActions.drawStockToHuman(-1);
    } else if (source === 'discard') {
      if (state.turnIdx === 0 && state.phase === 'DRAW' && state.discard.length > 0) {
        gameActions.drawDiscardToHuman(-1);
      }
    } else if (source === 'hand') {
      const cardEl = document.querySelector(`.hand-card-wrap[data-card-id="${cardId}"]`);
      handleHumanHandCardTap(cardId, cardEl);
    } else if (source === 'staging' && fromSlotIdx >= 0 && state.phase !== 'ROUND_END') {
      const fromRect = getValidRect(
        document.querySelector(`.staging-card-wrap[data-slot-idx="${fromSlotIdx}"][data-card-id="${cardId}"]`)
      ) || getValidRect(document.querySelector(`.staging-slot[data-slot-idx="${fromSlotIdx}"]`));
      gameActions.returnStagedCardWithAnim(fromSlotIdx, cardId, fromRect);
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
        const finalIdx = Math.max(0, Math.min(hand.length, toIdx));
        hand.splice(finalIdx, 0, moved);
        if (finalIdx !== oldIdx) state.sortMode = null;
      }
      renderAll();
      gameActions?.saveProgress?.();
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
        gameActions?.saveProgress?.();
      }
    } else if (target && target.kind === 'meld') {
      gameActions.dropCardOnTableMeld(cardId, target.id, null, target.preferEnd ?? null);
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
      if (state.sortMode) {
        hand.push(moved);
        applyActiveSort();
      } else {
        const toIdx = insertIdx >= 0 ? Math.min(hand.length, insertIdx) : hand.length;
        hand.splice(toIdx, 0, moved);
      }
      renderAll();
      gameActions?.saveProgress?.();
    } else if (target && target.kind === 'staging' && target.id !== fromSlotIdx) {
      const [moved] = fromSlot.cards.splice(sIdx, 1);
      state.stagingSlots[target.id].cards.push(moved);
      renderAll();
      gameActions?.saveProgress?.();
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
  clearHoverNewTimer();
  document.querySelectorAll('.drag-ghost').forEach(el => el.remove());
  drag.ghostEl = null;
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
  const stagingContainer = document.getElementById('stagingSlotsContainer');

  stockSlot.addEventListener('pointerdown', e => {
    if (state.turnIdx !== 0 || state.phase !== 'DRAW') return;
    beginDragSession(e, { source: 'stock', card: null, cardId: null });
  });

  discardSlot.addEventListener('pointerdown', e => {
    if (state.turnIdx !== 0 || state.phase !== 'DRAW' || state.discard.length === 0) return;
    const topCard = state.discard[state.discard.length - 1];
    beginDragSession(e, {
      source: 'discard',
      card: topCard,
      cardId: topCard.id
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

  handContainer.addEventListener('pointerover', e => {
    if (drag.started || isGamePaused()) return;
    const wrap = e.target.closest('.hand-card-wrap');
    if (!wrap) return;
    const cardId = Number(wrap.dataset.cardId);
    if (!state.newCardIds.has(cardId)) return;
    if (hoverNewCardId === cardId && hoverNewTimer) return;
    clearHoverNewTimer();
    hoverNewCardId = cardId;
    hoverNewTimer = setTimeout(() => {
      hoverNewTimer = null;
      hoverNewCardId = null;
      if (state.newCardIds.delete(cardId)) {
        const el = handContainer.querySelector(`.hand-card-wrap[data-card-id="${cardId}"]`);
        if (el) {
          el.classList.remove('is-new');
          el.querySelector('.new-badge')?.remove();
        }
      }
    }, 520);
  });

  handContainer.addEventListener('pointerout', e => {
    const wrap = e.target.closest('.hand-card-wrap');
    if (!wrap) return;
    const related = e.relatedTarget?.closest?.('.hand-card-wrap');
    if (related === wrap) return;
    if (Number(wrap.dataset.cardId) === hoverNewCardId) {
      clearHoverNewTimer();
    }
  });

  handContainer.addEventListener('pointerleave', clearHoverNewTimer);

  const handleMeldAreaClick = (e) => {
    if (isGamePaused() || state.turnIdx !== 0 || state.phase !== 'PLAY') return;
    const flipBtn = e.target.closest('.meld-flip-btn');
    if (flipBtn) {
      e.stopPropagation();
      gameActions?.flipPendingRunJoker?.(Number(flipBtn.dataset.flipMeldId), Number(flipBtn.dataset.flipCardId));
      return;
    }
    const pendingCardEl = e.target.closest('.pcard.pending-card[data-pending-card-id]');
    if (pendingCardEl) {
      e.stopPropagation();
      gameActions?.retractPendingCard?.(Number(pendingCardEl.dataset.meldId), Number(pendingCardEl.dataset.pendingCardId));
    }
  };

  document.getElementById('meldsContainer')?.addEventListener('click', handleMeldAreaClick);
  stagingContainer?.addEventListener('click', handleMeldAreaClick);

  stagingContainer?.addEventListener('pointerdown', e => {
    if (state.players[0]?.isDown) return;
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
  window.addEventListener('blur', onGlobalPointerCancel);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) onGlobalPointerCancel();
  });
  window.addEventListener('contextmenu', () => {
    if (drag.active) onGlobalPointerCancel();
  });
}
