import { state, isSessionActive, waitUntilUnpaused, scheduleTimer, settings } from './state.js';
import { renderCardHTML } from './ui.js';

export function getTargetElement(target) {
  if (!target) return null;
  if (typeof target === 'number') {
    if (target === 0) return document.getElementById('handContainer');
    return document.querySelector(`.opp-card[data-player-idx="${target}"]`);
  }
  if (typeof target === 'string') {
    return document.getElementById(target) || document.querySelector(target);
  }
  return null;
}

export function getValidRect(target) {
  if (!target) return null;
  if (typeof target === 'object' && 'left' in target && 'width' in target) {
    return (target.width > 0 || target.height > 0) ? target : null;
  }
  let el = null;
  if (typeof target === 'object' && typeof target.getBoundingClientRect === 'function') {
    el = target;
  } else {
    el = getTargetElement(target);
  }
  if (!el || typeof el.getBoundingClientRect !== 'function') return null;
  const rect = el.getBoundingClientRect();
  return (rect && (rect.width > 0 || rect.height > 0)) ? rect : null;
}

export function animateCardFlight(fromTarget, toTarget, card, faceDown = false, duration = 480, options = {}) {
  return new Promise(resolve => {
    const session = state.sessionId;
    const finishAndResolve = () => waitUntilUnpaused(session).then(() => {
      if (isSessionActive(session)) resolve();
    });

    const appEl = document.getElementById('app');
    const layer = document.getElementById('animLayer');
    const fRect = getValidRect(fromTarget);
    const tRect = getValidRect(toTarget);

    if (!appEl || !layer || !fRect || !tRect) {
      finishAndResolve();
      return;
    }

    const appRect = appEl.getBoundingClientRect();
    const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 960;
    const flyW = isDesktop ? 56 : 44;
    const flyH = isDesktop ? 80 : 62;

    const startX = fRect.left - appRect.left + fRect.width / 2 - flyW / 2;
    const startY = fRect.top - appRect.top + fRect.height / 2 - flyH / 2;
    const endX = tRect.left - appRect.left + tRect.width / 2 - flyW / 2;
    const endY = tRect.top - appRect.top + tRect.height / 2 - flyH / 2;

    const pace = options.isAI ? (settings.animPace || 1) : 1;
    const effDuration = Math.max(160, Math.round((duration || (options.isAI ? 900 : 420)) * pace));
    const endScale = options.scale ?? 0.94;

    const wrapper = document.createElement('div');
    wrapper.className = options.isAI ? 'flying-card ai-flight' : 'flying-card';
    wrapper.style.left = `${startX}px`;
    wrapper.style.top = `${startY}px`;
    wrapper.style.width = `${flyW}px`;
    wrapper.style.height = `${flyH}px`;
    wrapper.style.transform = 'translate3d(0, 0, 0)';
    wrapper.style.transitionDuration = `${effDuration}ms`;

    if (faceDown || !card) {
      wrapper.innerHTML = `<div class="stock-back" style="border-width:2px; font-size:10px; border-radius:9px; box-shadow:none;"><span>★</span></div>`;
    } else {
      wrapper.innerHTML = renderCardHTML(card, 'mini');
      const innerCard = wrapper.firstElementChild;
      if (innerCard) {
        innerCard.style.width = `${flyW}px`;
        innerCard.style.height = `${flyH}px`;
        innerCard.style.marginLeft = '0';
        innerCard.style.borderRadius = '9px';
        innerCard.style.boxShadow = 'none';
      }
    }

    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      try {
        wrapper.remove();
      } catch {
        // Ignore DOM removal errors
      }
      finishAndResolve();
    };

    try {
      layer.appendChild(wrapper);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          wrapper.style.transform = `translate3d(${endX - startX}px, ${endY - startY}px, 0) scale(${endScale})`;
          wrapper.style.opacity = '0.95';
        });
      });

      setTimeout(() => {
        wrapper.style.opacity = '0';
        setTimeout(finish, 120);
      }, effDuration);

      // Guaranteed cleanup fallback
      setTimeout(finish, effDuration + 280);
    } catch {
      finish();
    }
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
  const durMs = Math.round(2400 * (settings.animPace || 1));

  const pill = document.createElement('div');
  pill.className = `opp-action-pill ${variant}`;
  pill.dataset.playerIdx = String(playerIdx);
  pill.textContent = text;
  pill.style.setProperty('--pill-dur', `${durMs}ms`);
  pill.style.left = `${cRect.left - appRect.left + cRect.width / 2}px`;
  pill.style.top = `${cRect.bottom - appRect.top - 4}px`;

  layer.appendChild(pill);
  scheduleTimer(() => {
    if (pill.parentNode) pill.remove();
  }, durMs + 60, state.sessionId);
}

export function clearAnimLayer() {
  const layer = document.getElementById('animLayer');
  if (layer) layer.innerHTML = '';
}
