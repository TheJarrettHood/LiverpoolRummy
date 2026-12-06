import { ROUNDS, SUIT_SYM, RANK_LABEL } from './constants.js';
import { state, drag, settings } from './state.js';
import { cardText, handPoints, validateSet, validateRun, canLayOffOnMeld, canSwapJokerInMeld } from './rules.js';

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
          <div class="opp-name">${p.name} ${p.isDown ? '<span class="down-badge">DOWN</span>' : ''}</div>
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

  // 4. Persistent Contract Builder Tray (Docked left of Stock & Discard; locks contract in place when down)
  const contractTray = document.getElementById('contractTray');
  const stagingContainer = document.getElementById('stagingSlotsContainer');
  const titleLabel = document.getElementById('contractTitleLabel');
  const lockedBadge = document.getElementById('contractLockedBadge');
  const layDownBtn = document.getElementById('btnLayDown');
  const allSlotsValid = state.stagingSlots.length > 0 && state.stagingSlots.every(slot =>
    Boolean(slot.type === 'set' ? validateSet(slot.cards) : validateRun(slot.cards))
  );

  if (contractTray && stagingContainer && layDownBtn) {
    contractTray.classList.toggle('is-down', human.isDown);
    if (titleLabel) titleLabel.textContent = human.isDown ? 'YOUR CONTRACT' : 'CONTRACT BUILDER';
    stagingContainer.hidden = false;

    if (human.isDown) {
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
        const statusHTML = isSwap
          ? '<span class="meld-action-tag">SWAP JOKER</span>'
          : (isLay
              ? '<span class="meld-action-tag">+ LAY OFF</span>'
              : '<span class="staging-status locked-status">🔒 LOCKED</span>');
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

      stagingContainer.innerHTML = state.stagingSlots.map((slot, sIdx) => {
        const v = slot.type === 'set' ? validateSet(slot.cards) : validateRun(slot.cards);
        const minNeeded = slot.type === 'set' ? 3 : 4;
        let statusText = `0/${minNeeded}`;
        let cls = '';
        if (v) {
          statusText = '✓ VALID';
          cls = 'valid';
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

      const canLayDown = isHumanPlay && !human.isDown && allSlotsValid;
      layDownBtn.disabled = !canLayDown;
      layDownBtn.classList.toggle('ready', canLayDown);
      if (canLayDown) {
        layDownBtn.title = 'Confirm and lay down your contract';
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
