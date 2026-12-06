import { scheduleTimer } from './state.js';
import { renderCardHTML } from './ui.js';

export function getTargetElement(target) {
  if (typeof target === 'number') {
    if (target === 0) return document.getElementById('handContainer');
    return document.querySelector(`.opp-card[data-player-idx="${target}"]`);
  }
  return document.getElementById(target);
}

export function animateCardFlight(fromTarget, toTarget, card, faceDown = false, duration = 460) {
  return new Promise(resolve => {
    const appEl = document.getElementById('app');
    const layer = document.getElementById('animLayer');
    const fromEl = getTargetElement(fromTarget);
    const toEl = getTargetElement(toTarget);

    if (!appEl || !layer || !fromEl || !toEl) {
      resolve();
      return;
    }

    const appRect = appEl.getBoundingClientRect();
    const fRect = fromEl.getBoundingClientRect();
    const tRect = toEl.getBoundingClientRect();

    const startX = fRect.left - appRect.left + fRect.width / 2 - 22;
    const startY = fRect.top - appRect.top + fRect.height / 2 - 31;
    const endX = tRect.left - appRect.left + tRect.width / 2 - 22;
    const endY = tRect.top - appRect.top + tRect.height / 2 - 31;

    const wrapper = document.createElement('div');
    wrapper.className = 'flying-card';
    wrapper.style.left = `${startX}px`;
    wrapper.style.top = `${startY}px`;
    wrapper.style.width = '44px';
    wrapper.style.height = '62px';
    wrapper.style.transitionDuration = `${duration}ms`;

    if (faceDown || !card) {
      wrapper.innerHTML = `<div class="stock-back" style="border-width:2px; font-size:10px;"><span>★</span></div>`;
    } else {
      wrapper.innerHTML = renderCardHTML(card, 'mini');
      const innerCard = wrapper.firstElementChild;
      if (innerCard) {
        innerCard.style.width = '44px';
        innerCard.style.height = '62px';
        innerCard.style.marginLeft = '0';
      }
    }

    layer.appendChild(wrapper);

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        wrapper.style.transform = `translate(${endX - startX}px, ${endY - startY}px) scale(0.92)`;
        wrapper.style.opacity = '0.92';
      });
    });

    setTimeout(() => {
      wrapper.style.opacity = '0';
      setTimeout(() => {
        wrapper.remove();
        resolve();
      }, 110);
    }, duration);
  });
}

/**
 * Displays a floating AI action pill inside #animLayer positioned beneath the opponent's card,
 * so full opponent bar re-renders never wipe out the pill mid-animation.
 */
export function showOppAction(playerIdx, text, variant = '') {
  if (playerIdx === 0) return;
  const appEl = document.getElementById('app');
  const layer = document.getElementById('animLayer');
  const cardEl = document.querySelector(`.opp-card[data-player-idx="${playerIdx}"]`);
  if (!appEl || !layer || !cardEl) return;

  const existing = layer.querySelector(`.opp-action-pill[data-player-idx="${playerIdx}"]`);
  if (existing) existing.remove();

  const appRect = appEl.getBoundingClientRect();
  const cRect = cardEl.getBoundingClientRect();

  const pill = document.createElement('div');
  pill.className = `opp-action-pill ${variant}`;
  pill.dataset.playerIdx = String(playerIdx);
  pill.textContent = text;
  pill.style.left = `${cRect.left - appRect.left + cRect.width / 2}px`;
  pill.style.top = `${cRect.bottom - appRect.top - 4}px`;

  layer.appendChild(pill);
  scheduleTimer(() => {
    if (pill.parentNode) pill.remove();
  }, 1450);
}

export function clearAnimLayer() {
  const layer = document.getElementById('animLayer');
  if (layer) layer.innerHTML = '';
}
