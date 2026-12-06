import { SUITS, SUIT_SYM, RANK_LABEL, DECK_COUNT } from './constants.js';

export function cardPoints(card) {
  if (card.isJoker) return 50;
  if (card.rank === 1) return 20;
  if (card.rank >= 8) return 10;
  return 5;
}

export function handPoints(hand) {
  return hand.reduce((sum, c) => sum + cardPoints(c), 0);
}

export function cardText(c) {
  if (!c) return '';
  if (c.isJoker) return 'Joker';
  return RANK_LABEL[c.rank] + SUIT_SYM[c.suit];
}

export function shuffleInPlace(arr, rng = Math.random) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function createSingleDeck(nextIdFn = null, rng = Math.random) {
  const deck = [];
  let localId = 1;
  const alloc = nextIdFn || (() => localId++);
  for (const suit of SUITS) {
    for (let rank = 1; rank <= 13; rank++) {
      deck.push({ id: alloc(), rank, suit, isJoker: false, discardedBy: -1 });
    }
  }
  deck.push({ id: alloc(), rank: 0, suit: 'J', isJoker: true, discardedBy: -1 });
  deck.push({ id: alloc(), rank: 0, suit: 'J', isJoker: true, discardedBy: -1 });
  return shuffleInPlace(deck, rng);
}

export function createDeck(deckCount = DECK_COUNT, nextIdFn = null, rng = Math.random) {
  if (typeof deckCount === 'function') {
    rng = deckCount;
    deckCount = DECK_COUNT;
  }
  const deck = [];
  let localId = 1;
  const alloc = nextIdFn || (() => localId++);
  for (let d = 0; d < deckCount; d++) {
    for (const suit of SUITS) {
      for (let rank = 1; rank <= 13; rank++) {
        deck.push({ id: alloc(), rank, suit, isJoker: false, discardedBy: -1 });
      }
    }
    deck.push({ id: alloc(), rank: 0, suit: 'J', isJoker: true, discardedBy: -1 });
    deck.push({ id: alloc(), rank: 0, suit: 'J', isJoker: true, discardedBy: -1 });
  }
  return shuffleInPlace(deck, rng);
}

export function validateSet(cards) {
  if (!cards || cards.length < 3) return null;
  const naturals = cards.filter(c => !c.isJoker);
  const jokers = cards.filter(c => c.isJoker);
  if (naturals.length < 1) return null;
  if (jokers.length > naturals.length || jokers.length > 2) return null;
  const rank = naturals[0].rank;
  if (!naturals.every(c => c.rank === rank)) return null;
  return { type: 'set', rank, cards: [...naturals, ...jokers] };
}

/**
 * Validate a run of 4+ same-suit consecutive cards with optional Jokers.
 *
 * Options:
 * - preferLow: if true, extra Jokers extend downward before upward (e.g. when a player places a Joker at the front).
 * - preferredStart / preferredEnd: optional bounds hint used when creating a run from candidate slots.
 */
export function validateRun(cards, options = {}) {
  if (!cards || cards.length < 4) return null;
  const naturals = cards.filter(c => !c.isJoker);
  const jokers = cards.filter(c => c.isJoker);
  if (naturals.length < 2) return null;
  if (jokers.length > naturals.length) return null;

  const suit = naturals[0].suit;
  if (!naturals.every(c => c.suit === suit)) return null;

  const preferLow = options.preferLow ?? (cards.length > 0 && cards[0].isJoker && !cards[cards.length - 1].isJoker);
  const hasAce = naturals.some(c => c.rank === 1);
  const aceModes = hasAce ? [1, 14] : [1];

  let bestMatch = null;
  let bestOverlap = -1;

  for (const aceVal of aceModes) {
    const mapped = naturals
      .map(c => ({ card: c, val: c.rank === 1 ? aceVal : c.rank }))
      .sort((a, b) => a.val - b.val);

    let dup = false;
    for (let i = 1; i < mapped.length; i++) {
      if (mapped[i].val === mapped[i - 1].val) {
        dup = true;
        break;
      }
    }
    if (dup) continue;

    const minV = mapped[0].val;
    const maxV = mapped[mapped.length - 1].val;
    const span = maxV - minV + 1;
    if (span > cards.length) continue;

    const neededInside = span - mapped.length;
    if (neededInside > jokers.length) continue;

    const extraJokers = jokers.length - neededInside;
    const candidates = [];

    // Generate valid (startV, endV) placements for extra Jokers
    for (let lowExtra = 0; lowExtra <= extraJokers; lowExtra++) {
      const highExtra = extraJokers - lowExtra;
      const startV = minV - lowExtra;
      const endV = maxV + highExtra;
      if (startV >= 1 && endV <= 14) {
        candidates.push({ startV, endV, lowExtra, highExtra });
      }
    }
    if (candidates.length === 0) continue;

    for (const cand of candidates) {
      const byVal = new Map(mapped.map(m => [m.val, m.card]));
      let score = 0;

      if (options.existingJokerVals && options.existingJokerVals.length > 0) {
        for (const jv of options.existingJokerVals) {
          if (jv >= cand.startV && jv <= cand.endV && !byVal.has(jv)) {
            score += 100;
          }
        }
      }

      if (options.preferredStart != null && cand.startV === options.preferredStart) score += 10;
      if (options.preferredEnd != null && cand.endV === options.preferredEnd) score += 10;
      score += preferLow ? cand.lowExtra : cand.highExtra;

      if (score > bestOverlap) {
        bestOverlap = score;

        const existingByVal = options.existingJokerMap || new Map();
        const usedJokers = new Set();
        const slots = [];

        for (let v = cand.startV; v <= cand.endV; v++) {
          const normRank = v === 14 ? 1 : v;
          if (byVal.has(v)) {
            slots.push({ val: v, rank: normRank, suit, card: byVal.get(v) });
          } else {
            const prevJ = existingByVal.get(v);
            if (prevJ && jokers.some(j => j.id === prevJ.id) && !usedJokers.has(prevJ.id)) {
              usedJokers.add(prevJ.id);
              slots.push({ val: v, rank: normRank, suit, card: prevJ });
            } else {
              slots.push({ val: v, rank: normRank, suit, card: null });
            }
          }
        }

        const remainingJokers = jokers.filter(j => !usedJokers.has(j.id));
        let jIdx = 0;
        for (const s of slots) {
          if (!s.card) s.card = remainingJokers[jIdx++];
        }

        bestMatch = { type: 'run', suit, slots, cards: slots.map(s => s.card) };
      }
    }
  }

  return bestMatch;
}

/**
 * Extends a table meld while strictly locking existing run Joker ranks in place.
 * A natural card matching a locked Joker rank cannot slide the Joker — it can only swap.
 */
export function extendMeld(meld, card, preferredEnd = 'high') {
  if (meld.type === 'set') {
    return validateSet([...meld.cards, card]);
  }
  const slots = meld.slots;
  if (!slots || slots.length === 0) return null;

  const suit = slots[0].suit;
  const startVal = slots[0].val;
  const endVal = slots[slots.length - 1].val;

  if (card.isJoker) {
    const naturals = slots.filter(s => !s.card.isJoker).length;
    const jokers = slots.length - naturals;
    if (jokers + 1 > naturals) return null;

    const canHigh = endVal < 14;
    const canLow = startVal > 1;
    const tryOrder = preferredEnd === 'low' ? ['low', 'high'] : ['high', 'low'];

    for (const end of tryOrder) {
      if (end === 'high' && canHigh) {
        const nextVal = endVal + 1;
        const newSlots = [...slots, { val: nextVal, rank: nextVal === 14 ? 1 : nextVal, suit, card }];
        return { type: 'run', suit, slots: newSlots, cards: newSlots.map(s => s.card) };
      }
      if (end === 'low' && canLow) {
        const prevVal = startVal - 1;
        const newSlots = [{ val: prevVal, rank: prevVal, suit, card }, ...slots];
        return { type: 'run', suit, slots: newSlots, cards: newSlots.map(s => s.card) };
      }
    }
    return null;
  }

  if (card.suit !== suit) return null;

  if (startVal > 1) {
    const lowTargetRank = startVal - 1;
    if (card.rank === lowTargetRank) {
      const newSlots = [{ val: startVal - 1, rank: card.rank, suit, card }, ...slots];
      return { type: 'run', suit, slots: newSlots, cards: newSlots.map(s => s.card) };
    }
  }

  if (endVal < 14) {
    const highTargetVal = endVal + 1;
    const highTargetRank = highTargetVal === 14 ? 1 : highTargetVal;
    if (card.rank === highTargetRank) {
      const newSlots = [...slots, { val: highTargetVal, rank: card.rank, suit, card }];
      return { type: 'run', suit, slots: newSlots, cards: newSlots.map(s => s.card) };
    }
  }

  return null;
}

export function getRunJokerEndOptions(meld, cardId) {
  if (!meld || meld.type !== 'run' || !meld.slots || meld.slots.length === 0) return null;
  const first = meld.slots[0];
  const last = meld.slots[meld.slots.length - 1];

  if (last.card.id === cardId && last.card.isJoker && first.val > 1) {
    return {
      currentEnd: 'high',
      otherEnd: 'low',
      otherVal: first.val - 1,
      otherRank: first.val - 1,
      suit: first.suit
    };
  }
  if (first.card.id === cardId && first.card.isJoker && last.val < 14) {
    const nextVal = last.val + 1;
    return {
      currentEnd: 'low',
      otherEnd: 'high',
      otherVal: nextVal,
      otherRank: nextVal === 14 ? 1 : nextVal,
      suit: first.suit
    };
  }
  return null;
}

export function chooseSmartJokerEnd(meld, hand = []) {
  if (!meld || meld.type !== 'run' || !meld.slots || meld.slots.length === 0) return 'high';
  const startVal = meld.slots[0].val;
  const endVal = meld.slots[meld.slots.length - 1].val;
  const suit = meld.slots[0].suit;

  if (startVal <= 1) return 'high';
  if (endVal >= 14) return 'low';

  const highNextRank = (endVal + 1) === 14 ? 1 : (endVal + 1);
  const lowPrevRank = startVal - 1;

  const hasHighDirect = hand.some(c => !c.isJoker && c.suit === suit && c.rank === highNextRank);
  const hasLowDirect = hand.some(c => !c.isJoker && c.suit === suit && c.rank === lowPrevRank);

  if (hasHighDirect && !hasLowDirect) return 'low';
  if (hasLowDirect && !hasHighDirect) return 'high';

  const hasLowBridge = startVal - 2 >= 1 && hand.some(c => !c.isJoker && c.suit === suit && c.rank === startVal - 2);
  const highBridgeRank = (endVal + 2) === 14 ? 1 : (endVal + 2);
  const hasHighBridge = endVal + 2 <= 14 && hand.some(c => !c.isJoker && c.suit === suit && c.rank === highBridgeRank);

  if (hasLowBridge && !hasHighBridge) return 'low';
  return 'high';
}

export function canLayOffOnMeld(card, meld) {
  return extendMeld(meld, card) !== null;
}

export function canSwapJokerInMeld(card, meld) {
  if (card.isJoker || meld.type !== 'run' || !meld.slots) return -1;
  return meld.slots.findIndex(s => s.card.isJoker && s.rank === card.rank && s.suit === card.suit);
}

/**
 * Checks if a player holding only Joker(s) has any legal table play (layoff)
 * before allowing an emergency last-card Joker discard to prevent softlocks.
 */
export function canDiscardJokerFallback(hand, isDown, tableMelds) {
  if (hand.length === 0) return false;
  if (!hand.every(c => c.isJoker)) return false;
  if (!isDown) return true;
  return !hand.some(j => tableMelds.some(m => canLayOffOnMeld(j, m)));
}

/**
 * Returns a Set of ranks that appear in more than one set meld within validatedMelds.
 */
export function findDuplicateSetRanks(validatedMelds) {
  const counts = new Map();
  const dups = new Set();
  for (const m of validatedMelds) {
    if (!m || m.type !== 'set') continue;
    const prev = counts.get(m.rank) || 0;
    counts.set(m.rank, prev + 1);
    if (prev >= 1) dups.add(m.rank);
  }
  return dups;
}

/**
 * Returns a Set of slot indices whose valid runs share the same suit and form
 * directly adjacent sequences (e.g. A-2-3-4♠ and 5-6-7-8♠).
 */
export function findAdjacentSameSuitRunIndices(validatedSlots) {
  const indices = new Set();
  for (let i = 0; i < validatedSlots.length; i++) {
    const a = validatedSlots[i];
    if (!a || a.type !== 'run' || !a.slots || a.slots.length === 0) continue;
    const aStart = a.slots[0].val;
    const aEnd = a.slots[a.slots.length - 1].val;
    for (let j = i + 1; j < validatedSlots.length; j++) {
      const b = validatedSlots[j];
      if (!b || b.type !== 'run' || b.suit !== a.suit || !b.slots || b.slots.length === 0) continue;
      const bStart = b.slots[0].val;
      const bEnd = b.slots[b.slots.length - 1].val;
      if (aEnd + 1 === bStart || bEnd + 1 === aStart) {
        indices.add(i);
        indices.add(j);
      }
    }
  }
  return indices;
}

/**
 * Splits a valid 8+ card run into two valid 4+ card runs of the same suit.
 */
export function splitRunCards(cards) {
  if (!cards || cards.length < 8) return null;
  const v = validateRun(cards);
  if (!v || !v.slots || v.slots.length < 8) return null;

  const slots = v.slots;
  const n = slots.length;
  const mid = Math.floor(n / 2);
  const candidates = [];
  for (let d = 0; d <= n; d++) {
    const left = mid - d;
    if (left >= 4 && left <= n - 4) candidates.push(left);
    if (d > 0) {
      const right = mid + d;
      if (right >= 4 && right <= n - 4) candidates.push(right);
    }
  }

  for (const k of candidates) {
    const firstCards = slots.slice(0, k).map(s => s.card);
    const secondCards = slots.slice(k).map(s => s.card);
    if (validateRun(firstCards) && validateRun(secondCards)) {
      return { firstCards, secondCards };
    }
  }
  return null;
}
