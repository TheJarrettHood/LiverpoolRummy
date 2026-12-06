import { ROUNDS, SUIT_SYM, RANK_LABEL } from './constants.js';
import { state, drag, settings, isHumanSplitReady, loadGameFromStorage } from './state.js';
import {
  cardText,
  handPoints,
  validateSet,
  validateRun,
  findDuplicateSetRanks,
  findAdjacentSameSuitRunIndices,
  splitRunCards,
  canLayOffOnMeld,
  canSwapJokerInMeld
} from './rules.js';

let toastTimer = null;

export function setTicker(msg, highlight = false) {
  const el = document.getElementById('ticker');
  if (!el) return;
  el.textContent = msg;
  el.classList.toggle('highlight', highlight);
}

export function showToast(msg, isError = false) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.className = isError ? 'show error' : 'show';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

export function openModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.add('open');
}

export function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.remove('open');
}

export function closeAllModals() {
  document.querySelectorAll('.modal-backdrop.open').forEach(el => {
    el.classList.remove('open');
  });
}

export function renderCardHTML(card, size = 'md', extraClass = '', runSlot = null) {
  if (!card) return '';
  const colorCls = card.isJoker ? 'joker' : (card.suit === 'H' || card.suit === 'D' ? 'red' : 'black');
  const rankTxt = card.isJoker ? 'JK' : RANK_LABEL[card.rank];
  const suitTxt = card.isJoker ? '★' : SUIT_SYM[card.suit];
  const jokerRep = (runSlot && card.isJoker)
    ? `<div class="joker-rep">${RANK_LABEL[runSlot.rank]}${SUIT_SYM[runSlot.suit]}</div>`
    : '';
  const bottomRight = jokerRep || `<span class="corner bottom-right" aria-hidden="true">${rankTxt}</span>`;

  return `
    <div class="pcard ${size} ${colorCls} ${extraClass}">
      <span class="corner top-left">${rankTxt}</span>
      <span class="center-suit" aria-hidden="true">${suitTxt}</span>
      ${bottomRight}
    </div>
  `;
}

export function openDiscardHistory() {
  const count = state.discard.length;
  document.getElementById('discardModalTitle').textContent = `Discard Pile (${count} ${count === 1 ? 'card' : 'cards'})`;

  const grid = document.getElementById('discardHistoryGrid');
  if (count === 0) {
    grid.innerHTML = `<div style="font-size:12.5px; color:#94a3b8; padding:12px 0;">The discard pile is currently empty.</div>`;
  } else {
    const reversed = [...state.discard].reverse();
    grid.innerHTML = reversed.map((c, idx) => `
      <div class="discard-item ${idx === 0 ? 'top-card' : ''}">
        ${renderCardHTML(c, 'md')}
        <span class="discard-order-tag">${idx === 0 ? 'TOP' : `#${count - idx}`}</span>
      </div>
    `).join('');
  }
  openModal('discardModal');
}

export function renderBuyButton() {
  const btn = document.getElementById('btnBuyRace');
  const labelEl = document.getElementById('buyBtnLabel');
  const fillEl = document.getElementById('buyTimerFill');
  if (!btn || !labelEl || !fillEl) return;

  btn.classList.remove('buy-active', 'buy-denied');

  if (state.buyDeniedText) {
    btn.disabled = true;
    btn.classList.add('buy-denied');
    labelEl.textContent = state.buyDeniedText;
    fillEl.style.transition = 'none';
    fillEl.style.width = '0%';
    return;
  }

  const race = state.buyRace;
  if (race && !race.resolved && race.humanEligible) {
    const remainingMs = Math.max(80, race.deadline - Date.now());
    const pct = Math.max(0, Math.min(100, (remainingMs / race.durationMs) * 100));
    btn.disabled = false;
    btn.classList.add('buy-active');
    labelEl.textContent = `BUY ${cardText(race.passedCard)}`;
    fillEl.style.transition = 'none';
    fillEl.style.width = `${pct.toFixed(1)}%`;
    void fillEl.offsetWidth;
    fillEl.style.transition = `width ${remainingMs}ms linear`;
    fillEl.style.width = '0%';
  } else {
    btn.disabled = true;
    labelEl.textContent = 'BUY';
    fillEl.style.transition = 'none';
    fillEl.style.width = '0%';
  }
}

export function syncSettingsUI() {
  const buySlider = document.getElementById('sliderBuySpeed');
  const buyVal = document.getElementById('valBuySpeed');
  const paceSlider = document.getElementById('sliderAnimPace');
  const paceVal = document.getElementById('valAnimPace');
  if (buySlider) buySlider.value = String(settings.aiBuyDelayMs);
  if (buyVal) buyVal.textContent = `${(settings.aiBuyDelayMs / 1000).toFixed(1)}s`;
  if (paceSlider) paceSlider.value = String(settings.animPace);
  if (paceVal) paceVal.textContent = `${Number(settings.animPace).toFixed(1)}x`;
}

export function syncSortButtonsUI() {
  const btnSet = document.getElementById('btnSortSet');
  const btnRun = document.getElementById('btnSortRun');
  if (btnSet) {
    const isSet = state.sortMode === 'set';
    btnSet.classList.toggle('active', isSet);
    btnSet.setAttribute('aria-pressed', String(isSet));
  }
  if (btnRun) {
    const isRun = state.sortMode === 'run';
    btnRun.classList.toggle('active', isRun);
    btnRun.setAttribute('aria-pressed', String(isRun));
  }
}

export function renderTutorialOverlay(steps) {
  document.querySelectorAll('.tutorial-spotlight').forEach(el => el.classList.remove('tutorial-spotlight'));
  const overlay = document.getElementById('tutorialOverlay');
  if (!overlay) return;
  if (!state.tutorialOpen || !steps || steps.length === 0) {
    overlay.hidden = true;
    return;
  }
  overlay.hidden = false;
  const idx = Math.max(0, Math.min(steps.length - 1, state.tutorialStep));
  const step = steps[idx];
  document.getElementById('tutStepBadge').textContent = `Step ${idx + 1} / ${steps.length}`;
  document.getElementById('tutTitle').textContent = step.title;
  document.getElementById('tutBody').innerHTML = step.body;

  const prevBtn = document.getElementById('btnTutorialPrev');
  const nextBtn = document.getElementById('btnTutorialNext');
  if (prevBtn) prevBtn.disabled = idx === 0;
  if (nextBtn) nextBtn.textContent = idx === steps.length - 1 ? 'Finish' : 'Next';

  if (step.target) {
    const selectors = step.target.split(',').map(s => s.trim());
    for (const sel of selectors) {
      const targetEl = document.querySelector(sel);
      if (targetEl && !targetEl.hidden && !targetEl.closest('[hidden]')) {
        targetEl.classList.add('tutorial-spotlight');
        break;
      }
    }
  }
}

export function renderAll() {
  const roundDef = ROUNDS[state.roundIdx];
  const roundPill = document.getElementById('roundPill');
  if (roundPill) roundPill.textContent = `R${roundDef.num}/7 • ${roundDef.name}`;

  // 1. Opponents Bar
  const oppBar = document.getElementById('opponentsBar');
  oppBar.innerHTML = state.players.slice(1).map(p => {
    const isActive = state.turnIdx === p.idx && state.phase !== 'ROUND_END' && state.phase !== 'PRE_ROUND';
    const wantsBuy = state.aiWantBuyers.includes(p.idx);
    const cls = ['opp-card', isActive ? 'active-turn' : '', wantsBuy ? 'wants-buy' : ''].filter(Boolean).join(' ');
    return `
      <div class="${cls}" data-player-idx="${p.idx}">
        ${wantsBuy ? '<div class="wants-buy-badge">🙋 WANTS TO BUY</div>' : ''}
        <div class="opp-top">
          <div class="opp-name"><span class="opp-name-text">${p.name}</span>${p.isDown ? '<span class="down-badge">DOWN</span>' : (p.splitReadyTurn != null ? '<span class="split-badge">SPLIT</span>' : '')}</div>
          <span class="opp-cards-pill">${p.hand.length}🃏</span>
        </div>
        <div class="opp-stats">
          <span>Bought: ${p.buysUsed}</span>
          <span>${p.totalScore} pts</span>
        </div>
      </div>
    `;
  }).join('');

  // 2. Stock & Discard Piles
  const isHumanDraw = state.turnIdx === 0 && state.phase === 'DRAW';
  document.getElementById('stockCount').textContent = state.stock.length;
  document.getElementById('discardCount').textContent = state.discard.length;

  const stockSlot = document.getElementById('stockSlot');
  const discardSlot = document.getElementById('discardSlot');
  stockSlot.classList.toggle('pulse-gold', isHumanDraw);
  discardSlot.classList.toggle('pulse-gold', isHumanDraw && state.discard.length > 0);

  const topDiscard = state.discard[state.discard.length - 1];
  discardSlot.innerHTML = topDiscard
    ? renderCardHTML(topDiscard, 'md')
    : `<div class="empty-discard">Empty</div>`;

  // 3. Center Table Melds (Opponents' contracts; player's contract stays locked in Contract Builder)
  const human = state.players[0];
  const isHumanPlay = state.turnIdx === 0 && state.phase === 'PLAY';
  const draggingCard = (drag.started && (drag.source === 'hand' || drag.source === 'staging')) ? drag.card : null;
  const canInteractMelds = isHumanPlay && human.isDown && draggingCard;

  const meldsEl = document.getElementById('meldsContainer');
  const prevScrollTop = meldsEl.scrollTop;
  const opponentMelds = state.tableMelds.filter(m => m.ownerIdx !== 0);

  if (opponentMelds.length === 0) {
    meldsEl.innerHTML = human.isDown
      ? `
        <div class="melds-empty">
          <div>No opponent contracts laid down yet.</div>
          <div style="font-size:11px; opacity:0.8;">Your contract is locked below — lay off onto your sets/runs or opponents' melds when they go down!</div>
        </div>
      `
      : `
        <div class="melds-empty">
          <div>No contracts laid down yet.</div>
          <div style="font-size:11px; opacity:0.8;">Round ${roundDef.num} requires <strong>${roundDef.name}</strong>.</div>
        </div>
      `;
  } else {
    meldsEl.innerHTML = opponentMelds.map(m => {
      const isSwap = canInteractMelds && canSwapJokerInMeld(draggingCard, m) !== -1;
      const isLay = canInteractMelds && !isSwap && canLayOffOnMeld(draggingCard, m);

      const cls = isSwap ? 'can-swap' : (isLay ? 'can-layoff' : '');
      const tag = isSwap
        ? '<span class="meld-action-tag">SWAP JOKER</span>'
        : (isLay ? '<span class="meld-action-tag">+ LAY OFF</span>' : '');
      const cardsHTML = m.type === 'run' && m.slots
        ? m.slots.map(s => renderCardHTML(s.card, 'mini', '', s)).join('')
        : m.cards.map(c => renderCardHTML(c, 'mini')).join('');

      return `
        <div class="meld-group ${cls}" data-meld-id="${m.id}">
          <div class="meld-meta">
            <span>${state.players[m.ownerIdx].name} • ${m.type}</span>
            ${tag}
          </div>
          <div class="meld-cards">${cardsHTML}</div>
        </div>
      `;
    }).join('');
  }
  meldsEl.scrollTop = prevScrollTop;

  // 4. Persistent Contract Builder Tray (Locks contract in place when down)
  const contractTray = document.getElementById('contractTray');
  const stagingContainer = document.getElementById('stagingSlotsContainer');
  const lockedBadge = document.getElementById('contractLockedBadge');
  const layDownBtn = document.getElementById('btnLayDown');
  const splitBtn = document.getElementById('btnSplitRun');

  if (contractTray && stagingContainer && layDownBtn) {
    contractTray.classList.toggle('is-down', human.isDown);
    stagingContainer.hidden = false;

    if (human.isDown) {
      if (splitBtn) splitBtn.hidden = true;
      layDownBtn.hidden = true;
      if (lockedBadge) lockedBadge.hidden = false;

      const humanMelds = state.tableMelds.filter(m => m.ownerIdx === 0);
      stagingContainer.dataset.slotCount = String(humanMelds.length || state.stagingSlots.length);

      let setCount = 0;
      let runCount = 0;
      stagingContainer.innerHTML = humanMelds.map(m => {
        const slotLabel = m.type === 'set' ? `SET ${++setCount}` : `RUN ${++runCount}`;
        const isSwap = canInteractMelds && canSwapJokerInMeld(draggingCard, m) !== -1;
        const isLay = canInteractMelds && !isSwap && canLayOffOnMeld(draggingCard, m);
        const cls = isSwap ? 'can-swap' : (isLay ? 'can-layoff' : '');
        const lockedText = m.isSplit ? '🔒 SPLIT' : '🔒 LOCKED';
        const statusHTML = isSwap
          ? '<span class="meld-action-tag">SWAP JOKER</span>'
          : (isLay
              ? '<span class="meld-action-tag">+ LAY OFF</span>'
              : `<span class="staging-status locked-status">${lockedText}</span>`);
        const cardsHTML = m.type === 'run' && m.slots
          ? m.slots.map(s => renderCardHTML(s.card, 'mini', '', s)).join('')
          : m.cards.map(c => renderCardHTML(c, 'mini')).join('');

        return `
          <div class="staging-slot locked-meld meld-group ${cls}" data-meld-id="${m.id}">
            <div class="staging-head">
              <span>${slotLabel}</span>
              ${statusHTML}
            </div>
            <div class="staging-cards meld-cards">${cardsHTML}</div>
          </div>
        `;
      }).join('');
    } else {
      layDownBtn.hidden = false;
      if (lockedBadge) lockedBadge.hidden = true;
      stagingContainer.dataset.slotCount = String(state.stagingSlots.length);

      const validations = state.stagingSlots.map(slot =>
        slot.type === 'set' ? validateSet(slot.cards) : validateRun(slot.cards)
      );
      const dupSetRanks = findDuplicateSetRanks(validations);
      const adjacentRunIdxs = findAdjacentSameSuitRunIndices(validations);
      const hasEmptyRunSlot = state.stagingSlots.some(s => s.type === 'run' && s.cards.length === 0);
      const canAutoSplit = hasEmptyRunSlot && state.stagingSlots.some(
        s => s.type === 'run' && s.cards.length >= 8 && Boolean(splitRunCards(s.cards))
      );
      const splitReady = isHumanSplitReady();
      const splitPending = state.splitRunDeclared && !splitReady;

      if (splitBtn) {
        splitBtn.hidden = roundDef.runs < 2;
        const needsSplit = !state.splitRunDeclared && (adjacentRunIdxs.size > 0 || canAutoSplit);
        splitBtn.classList.toggle('active', splitReady);
        splitBtn.classList.toggle('pending', splitPending);
        splitBtn.classList.toggle('needs-split', needsSplit);
        splitBtn.setAttribute('aria-pressed', String(state.splitRunDeclared));
        splitBtn.textContent = splitReady ? '✓ Split' : (splitPending ? '⏳ Split' : 'Split');
        splitBtn.title = canAutoSplit
          ? 'Split your 8+ card run across two slots and announce a Split Run for next turn'
          : (splitReady
              ? 'Split Run ready — click to cancel'
              : (splitPending
                  ? 'Split announced — lay down available on your next turn (click to cancel)'
                  : 'Announce Split Run one turn before laying down two consecutive same-suit runs'));
      }

      stagingContainer.innerHTML = state.stagingSlots.map((slot, sIdx) => {
        const v = validations[sIdx];
        const minNeeded = slot.type === 'set' ? 3 : 4;
        let statusText = `0/${minNeeded}`;
        let cls = '';
        if (v) {
          if (slot.type === 'set' && dupSetRanks.has(v.rank)) {
            statusText = 'Dup rank!';
            cls = 'invalid';
          } else if (slot.type === 'run' && adjacentRunIdxs.has(sIdx) && !state.splitRunDeclared) {
            statusText = 'Tap Split';
            cls = 'needs-split';
          } else if (slot.type === 'run' && adjacentRunIdxs.has(sIdx) && !splitReady) {
            statusText = '⏳ Next Turn';
            cls = 'split-pending';
          } else {
            statusText = '✓ VALID';
            cls = 'valid';
          }
        } else if (slot.cards.length > 0 && slot.cards.length < minNeeded) {
          statusText = `Need ${minNeeded - slot.cards.length}`;
        } else if (slot.cards.length >= minNeeded) {
          statusText = `Invalid ${slot.type}`;
          cls = 'invalid';
        }

        const cardsHTML = slot.cards.length === 0
          ? `<div class="staging-placeholder">Tap or drag ${slot.type} cards</div>`
          : slot.cards.map(c => {
              const isDragSrc = drag.started && drag.source === 'staging' && drag.cardId === c.id;
              const isAnimHide = state.animatingCardIds.has(c.id);
              const extra = [isDragSrc ? 'dragging-source' : '', isAnimHide ? 'is-anim-hidden' : ''].filter(Boolean).join(' ');
              return `<div class="staging-card-wrap" data-slot-idx="${sIdx}" data-card-id="${c.id}">${renderCardHTML(c, 'mini', extra)}</div>`;
            }).join('');

        return `
          <div class="staging-slot ${cls}" data-slot-idx="${sIdx}">
            <div class="staging-head">
              <span>${slot.label}</span>
              <span class="staging-status">${statusText}</span>
            </div>
            <div class="staging-cards">${cardsHTML}</div>
          </div>
        `;
      }).join('');

      const allSlotsValid = state.stagingSlots.length > 0
        && validations.every(Boolean)
        && dupSetRanks.size === 0
        && (adjacentRunIdxs.size === 0 || splitReady);

      const canLayDown = isHumanPlay && !human.isDown && allSlotsValid;
      layDownBtn.disabled = !canLayDown;
      layDownBtn.classList.toggle('ready', canLayDown);
      if (canLayDown) {
        layDownBtn.title = 'Confirm and lock your contract';
      } else if (dupSetRanks.size > 0) {
        layDownBtn.title = 'Each set must be a different rank';
      } else if (adjacentRunIdxs.size > 0 && !state.splitRunDeclared) {
        layDownBtn.title = 'Press Split to announce two consecutive same-suit runs one turn ahead';
      } else if (adjacentRunIdxs.size > 0 && splitPending) {
        layDownBtn.title = 'Split announced — eligible to lay down next turn';
      } else if (!allSlotsValid) {
        layDownBtn.title = `Complete ${roundDef.name} to enable Lay Down`;
      } else {
        layDownBtn.title = 'Available during your Play phase after drawing';
      }
    }
  }

  // 5. Flip to Begin Overlay & Centered BUY Button
  const flipBar = document.getElementById('flipBeginBar');
  const flipInfo = document.getElementById('flipBeginInfo');
  if (flipBar) {
    flipBar.hidden = state.phase !== 'PRE_ROUND';
    if (state.phase === 'PRE_ROUND' && flipInfo) {
      const starter = state.players[state.turnIdx];
      flipInfo.textContent = `Round ${roundDef.num}: ${roundDef.name} • ${starter.name} ${starter.idx === 0 ? 'go' : 'goes'} first`;
    }
  }
  renderBuyButton();

  // 6. Player Hand & Points Badge
  const allHumanUnplayed = [...human.hand, ...state.stagingSlots.flatMap(s => s.cards)];
  const ptsBadge = document.getElementById('humanPtsBadge');
  if (ptsBadge) ptsBadge.textContent = `Hand: ${handPoints(allHumanUnplayed)} pts`;

  syncSortButtonsUI();
  renderHandOnly();

  // 7. Scoreboard Modal Table
  const sorted = [...state.players].sort((a, b) => a.totalScore - b.totalScore);
  document.getElementById('scoreTable').innerHTML = `
    <thead><tr><th>#</th><th>Player</th><th>Status</th><th>Total Pts</th></tr></thead>
    <tbody>
      ${sorted.map((p, i) => `
        <tr class="${p.isHuman ? 'me-row' : ''}">
          <td>${i + 1}</td>
          <td>${p.name}</td>
          <td>${p.isDown ? 'DOWN' : `${p.buysUsed} bought`}</td>
          <td><strong>${p.totalScore}</strong></td>
        </tr>
      `).join('')}
    </tbody>
  `;
}

export function renderHandOnly() {
  const human = state.players[0];
  if (!human) return;
  const handEl = document.getElementById('handContainer');
  const count = human.hand.length;
  const containerW = Math.max(260, handEl.clientWidth - 10);
  const vw = typeof window !== 'undefined' ? window.innerWidth : 400;
  const cardW = vw >= 960 ? 78 : (vw >= 640 ? 68 : 56);

  let marginLeft = 0;
  if (count > 1) {
    const needed = cardW * count;
    if (needed > containerW) {
      marginLeft = Math.floor((containerW - cardW) / (count - 1)) - cardW;
      const minNeg = -Math.round(cardW * 0.72);
      marginLeft = Math.max(minNeg, Math.min(-4, marginLeft));
    } else {
      marginLeft = -6;
    }
  }

  const items = [];
  for (let i = 0; i < count; i++) {
    if (drag.started && drag.insertIdx === i) {
      items.push(`<div class="hand-gap-slot" style="margin-left:${i === 0 ? 0 : Math.min(0, marginLeft + 10)}px;"></div>`);
    }
    const c = human.hand[i];
    const isSource = drag.started && drag.source === 'hand' && drag.cardId === c.id;
    const isNew = state.newCardIds.has(c.id);
    const isHidden = state.animatingCardIds.has(c.id);
    const ml = i === 0 ? 0 : marginLeft;
    const wrapCls = ['hand-card-wrap', isNew ? 'is-new' : '', isHidden ? 'is-anim-hidden' : ''].filter(Boolean).join(' ');
    const badgeHTML = isNew ? '<span class="new-badge">NEW</span>' : '';
    items.push(
      `<div class="${wrapCls}" data-card-id="${c.id}" style="z-index:${i + 1}; margin-left:${ml}px;">${badgeHTML}${renderCardHTML(c, 'hand-card', isSource ? 'dragging-source' : '')}</div>`
    );
  }
  if (drag.started && drag.insertIdx >= count) {
    items.push(`<div class="hand-gap-slot" style="margin-left:4px;"></div>`);
  }

  handEl.innerHTML = items.join('');
}

export function renderRoundEndModal(winnerIdx = -1) {
  const roundDef = ROUNDS[state.roundIdx];
  const isFinal = state.roundIdx === ROUNDS.length - 1;
  document.getElementById('roundEndTitle').textContent = isFinal
    ? '🏆 Match Complete!'
    : `Round ${roundDef.num} Complete`;

  const sorted = [...state.players].sort((a, b) => a.totalScore - b.totalScore);
  const winner = winnerIdx >= 0 && state.players[winnerIdx]
    ? state.players[winnerIdx]
    : state.players.find(p => p.hand.length === 0) || sorted[0];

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
}

export function syncSaveLoadUI() {
  const summaryEl = document.getElementById('saveSlotSummary');
  const loadBtn = document.getElementById('btnLoadSaved');
  const delBtn = document.getElementById('btnDeleteSave');
  if (!summaryEl) return;

  const saved = loadGameFromStorage();
  if (!saved) {
    summaryEl.textContent = 'No saved game on this device yet.';
    if (loadBtn) loadBtn.disabled = true;
    if (delBtn) delBtn.disabled = true;
    return;
  }

  const rDef = ROUNDS[saved.roundIdx] || ROUNDS[0];
  const human = saved.players[0];
  const elapsedSec = Math.max(0, Math.round((Date.now() - saved.savedAt) / 1000));
  let when = 'Just now';
  if (elapsedSec >= 3600) {
    when = `${Math.floor(elapsedSec / 3600)}h ago`;
  } else if (elapsedSec >= 60) {
    when = `${Math.floor(elapsedSec / 60)}m ago`;
  } else if (elapsedSec >= 10) {
    when = `${elapsedSec}s ago`;
  }

  summaryEl.textContent = `Round ${rDef.num}/7 (${rDef.name}) • ${human.hand.length} cards left • ${human.totalScore} pts • Saved ${when}`;
  if (loadBtn) loadBtn.disabled = false;
  if (delBtn) delBtn.disabled = false;
}
