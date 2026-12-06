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

export function createDeck(rng = Math.random) {
  const deck = [];
  let id = 1;
  for (let d = 0; d < DECK_COUNT; d++) {
    for (const suit of SUITS) {
      for (let rank = 1; rank <= 13; rank++) {
        deck.push({ id: id++, rank, suit, isJoker: false });
      }
    }
    deck.push({ id: id++, rank: 0, suit: 'J', isJoker: true });
    deck.push({ id: id++, rank: 0, suit: 'J', isJoker: true });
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
 * - preferredStart / preferredEnd: optional bounds hint used when extending an existing table run so existing Jokers keep their slots.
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

    // Choose placement:
    // 1. If extending an existing run with known Joker slots, preserve existing Joker positions first.
    // 2. Otherwise respect preferLow (front-placed Joker) or default high-extension.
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

        // Preserve existing Joker card IDs in their slots when extending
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

export function extendMeld(meld, card) {
  if (meld.type === 'set') {
    return validateSet([...meld.cards, card]);
  }
  const existingJokerMap = new Map();
  const existingJokerVals = [];
  let preferredStart = null;
  let preferredEnd = null;
  if (meld.slots && meld.slots.length > 0) {
    preferredStart = meld.slots[0].val;
    preferredEnd = meld.slots[meld.slots.length - 1].val;
    for (const s of meld.slots) {
      if (s.card.isJoker) {
        existingJokerMap.set(s.val, s.card);
        existingJokerVals.push(s.val);
      }
    }
  }
  return validateRun([...meld.cards, card], {
    existingJokerMap,
    existingJokerVals,
    preferredStart,
    preferredEnd
  });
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
