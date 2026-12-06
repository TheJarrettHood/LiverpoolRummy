import { ROUNDS, SUIT_SYM, RANK_LABEL } from './constants.js';
import { state, drag } from './state.js';
import { handPoints, validateSet, validateRun, canLayOffOnMeld, canSwapJokerInMeld } from './rules.js';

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
  document.querySelectorAll('.modal-backdrop.open, .buy-sheet-backdrop.open').forEach(el => {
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

  return `
    <div class="pcard ${size} ${colorCls} ${extraClass}">
      <div class="corner">
        <span>${rankTxt}</span>
        ${size !== 'mini' ? `<span>${suitTxt}</span>` : ''}
      </div>
      <div class="center-suit">${suitTxt}</div>
      ${jokerRep}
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

export function renderAll() {
  const roundDef = ROUNDS[state.roundIdx];
  document.getElementById('roundPill').textContent = `R${roundDef.num}/7 • ${roundDef.name}`;

  // 1. Opponents Bar
  const oppBar = document.getElementById('opponentsBar');
  oppBar.innerHTML = state.players.slice(1).map(p => {
    const isActive = state.turnIdx === p.idx && state.phase !== 'ROUND_END';
    return `
      <div class="opp-card ${isActive ? 'active-turn' : ''}" data-player-idx="${p.idx}">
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

  // 3. Table Melds & Staging Slots (preserve scroll position across re-renders)
  const human = state.players[0];
  const isHumanPlay = state.turnIdx === 0 && state.phase === 'PLAY';
  const draggingCard = (drag.started && (drag.source === 'hand' || drag.source === 'staging')) ? drag.card : null;
  const canInteractMelds = isHumanPlay && human.isDown && draggingCard;

  const meldsEl = document.getElementById('meldsContainer');
  const prevScrollTop = meldsEl.scrollTop;
  const htmlParts = [];

  if (isHumanPlay && !human.isDown) {
    const slotsHTML = state.stagingSlots.map((slot, sIdx) => {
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
            const dim = (drag.started && drag.source === 'staging' && drag.cardId === c.id) ? 'dragging-source' : '';
            return `<div class="staging-card-wrap" data-slot-idx="${sIdx}" data-card-id="${c.id}" style="display:flex; touch-action:none;">${renderCardHTML(c, 'mini', dim)}</div>`;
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

    htmlParts.push(`<div class="staging-bar">${slotsHTML}</div>`);
  }

  if (state.tableMelds.length === 0) {
    if (htmlParts.length === 0) {
      htmlParts.push(`
        <div class="melds-empty">
          <div>No contracts laid down yet.</div>
          <div style="font-size:11px; opacity:0.8;">Round ${roundDef.num} requires <strong>${roundDef.name}</strong>.</div>
        </div>
      `);
    }
  } else {
    htmlParts.push(state.tableMelds.map(m => {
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
    }).join(''));
  }

  meldsEl.innerHTML = htmlParts.join('');
  meldsEl.scrollTop = prevScrollTop;

  // 4. Player Hand & Badges
  document.getElementById('humanDownBadge').style.display = human.isDown ? 'inline-block' : 'none';
  document.getElementById('humanBuysBadge').textContent = `Buys: ∞ (${human.buysUsed})`;
  document.getElementById('humanPtsBadge').textContent = `Hand: ${handPoints(human.hand)} pts`;
  document.getElementById('humanScoreBadge').textContent = `Total: ${human.totalScore}`;

  const hintEl = document.getElementById('handHint');
  if (isHumanDraw) {
    hintEl.textContent = 'Drag Stock or Discard into hand • Tap Discard for history';
  } else if (isHumanPlay) {
    hintEl.textContent = human.isDown
      ? 'Tap a card to auto-play on table • Drag to Discard to end turn'
      : 'Tap cards to auto-slot contract • Drag to Discard to end turn';
  } else {
    hintEl.textContent = 'Drag cards to organize • Use Sort buttons below';
  }

  renderHandOnly();

  // 5. Scoreboard Modal Table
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
  const cardW = 56;

  let marginLeft = 0;
  if (count > 1) {
    const needed = cardW * count;
    if (needed > containerW) {
      marginLeft = Math.floor((containerW - cardW) / (count - 1)) - cardW;
      marginLeft = Math.max(-40, Math.min(-4, marginLeft));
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
    const ml = i === 0 ? 0 : marginLeft;
    items.push(
      `<div class="hand-card-wrap" data-card-id="${c.id}" style="z-index:${i + 1}; margin-left:${ml}px;">${renderCardHTML(c, 'hand-card', isSource ? 'dragging-source' : '')}</div>`
    );
  }
  if (drag.started && drag.insertIdx >= count) {
    items.push(`<div class="hand-gap-slot" style="margin-left:4px;"></div>`);
  }

  handEl.innerHTML = items.join('');
}
