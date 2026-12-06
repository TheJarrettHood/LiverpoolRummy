import { ROUNDS, SUITS, DECK_COUNT } from './constants.js';
import { cardPoints, handPoints, canLayOffOnMeld, canSwapJokerInMeld } from './rules.js';
import { findBestContract } from './solver.js';
import { state } from './state.js';

/**
 * Counts visible cards (seenCards + the evaluating player's own hand, deduplicated by id)
 * so the AI can estimate how many live copies remain unseen in stock or opponents' hands.
 */
export function buildKnownCardCounts(seenCards = [], hand = [], decksInPlay = state.decksInPlay || DECK_COUNT) {
  const unique = new Map();
  for (const c of seenCards) {
    if (c && !c.isJoker) unique.set(c.id, c);
  }
  for (const c of hand) {
    if (c && !c.isJoker) unique.set(c.id, c);
  }

  const byRank = {};
  const bySuitRank = {};
  const copiesPerCard = decksInPlay;
  const copiesPerRank = decksInPlay * SUITS.length;

  for (const c of unique.values()) {
    byRank[c.rank] = (byRank[c.rank] || 0) + 1;
    const key = `${c.suit}:${c.rank}`;
    bySuitRank[key] = (bySuitRank[key] || 0) + 1;
  }

  return {
    copiesPerRank,
    liveCopiesOfRank(rank) {
      return Math.max(0, copiesPerRank - (byRank[rank] || 0));
    },
    liveCopiesOfCard(suit, rank) {
      const normRank = rank === 14 ? 1 : rank;
      return Math.max(0, copiesPerCard - (bySuitRank[`${suit}:${normRank}`] || 0));
    }
  };
}

export function evaluateHandQuality(
  hand,
  roundDef,
  seenCards = state.seenCards,
  decksInPlay = state.decksInPlay || DECK_COUNT
) {
  if (findBestContract(hand, roundDef)) return 10000 - handPoints(hand);

  const counts = buildKnownCardCounts(seenCards, hand, decksInPlay);
  let score = -handPoints(hand) * 0.4;
  const jokers = hand.filter(c => c.isJoker).length;
  score += jokers * 55;

  const rankCounts = {};
  for (const c of hand) {
    if (!c.isJoker) rankCounts[c.rank] = (rankCounts[c.rank] || 0) + 1;
  }

  if (roundDef.sets > 0) {
    for (const r in rankCounts) {
      const rank = Number(r);
      if (rankCounts[r] >= 3) {
        score += 65;
      } else if (rankCounts[r] === 2) {
        const live = counts.liveCopiesOfRank(rank);
        const liveFactor = live === 0 ? 0.2 : Math.min(1.15, 0.5 + live * 0.12);
        score += 24 * liveFactor;
      }
    }
  }

  if (roundDef.runs > 0) {
    for (const suit of SUITS) {
      const vals = [...new Set(hand.filter(c => !c.isJoker && c.suit === suit).map(c => c.rank))].sort((a, b) => a - b);
      if (vals.includes(1)) vals.push(14);
      let streak = 1;
      for (let i = 1; i < vals.length; i++) {
        const diff = vals[i] - vals[i - 1];
        if (diff === 1) {
          streak++;
          if (streak === 2) score += 16;
          if (streak === 3) {
            const lowLive = vals[i] - 3 >= 1 ? counts.liveCopiesOfCard(suit, vals[i] - 3) : 0;
            const highLive = vals[i] + 1 <= 14 ? counts.liveCopiesOfCard(suit, vals[i] + 1) : 0;
            const liveMult = (lowLive + highLive) > 0 ? 1 : 0.45;
            score += 45 * liveMult;
          }
          if (streak >= 4) score += 85;
        } else if (diff === 2) {
          const gapVal = vals[i - 1] + 1;
          const gapLive = counts.liveCopiesOfCard(suit, gapVal);
          score += gapLive > 0 ? 12 : 3;
          streak = 1;
        } else {
          streak = 1;
        }
      }
    }
  }

  return score;
}

export function aiShouldTakeDiscard(player, topCard, ctx = state) {
  if (!topCard) return false;
  if (topCard.isJoker) return true;
  const roundDef = ROUNDS[ctx.roundIdx];
  const decks = ctx.decksInPlay || DECK_COUNT;

  if (player.isDown) {
    return ctx.tableMelds.some(m => canLayOffOnMeld(topCard, m) || canSwapJokerInMeld(topCard, m) !== -1);
  }

  if (roundDef.mustGoOut && findBestContract([...player.hand, topCard], roundDef)) {
    return true;
  }

  const baseQ = evaluateHandQuality(player.hand, roundDef, ctx.seenCards, decks);
  const newQ = evaluateHandQuality([...player.hand, topCard], roundDef, ctx.seenCards, decks);
  return (newQ - baseQ) >= 22;
}

export function aiBuyGain(player, card, ctx = state) {
  if (!player || player.isDown || !card || card.discardedBy === player.idx) return -Infinity;
  if (card.isJoker) return 200;
  const roundDef = ROUNDS[ctx.roundIdx];
  const decks = ctx.decksInPlay || DECK_COUNT;
  const baseQ = evaluateHandQuality(player.hand, roundDef, ctx.seenCards, decks);
  const newQ = evaluateHandQuality([...player.hand, card], roundDef, ctx.seenCards, decks);
  return newQ - baseQ;
}

export function aiShouldBuy(player, card, ctx = state) {
  if (!player || player.isDown || !card || card.discardedBy === player.idx) return false;
  if (card.isJoker) return true;
  const threshold = 34 + (player.buysUsed * 5);
  return aiBuyGain(player, card, ctx) >= threshold;
}

export function aiChooseBestDiscard(player, ctx = state) {
  if (!player.hand || player.hand.length === 0) return null;

  const roundDef = ROUNDS[ctx.roundIdx];
  const decks = ctx.decksInPlay || DECK_COUNT;
  const candidates = player.hand.filter(c => !c.isJoker);

  // Emergency fallback: if the AI only holds Joker(s) and no layoffs were available,
  // discard one rather than silently skipping its discard and desyncing turn flow.
  if (candidates.length === 0) return player.hand[0];

  const counts = buildKnownCardCounts(ctx.seenCards, player.hand, decks);
  const nextPlayerIdx = (player.idx + 1) % ctx.players.length;

  let bestCard = candidates[0];
  let bestScore = -Infinity;

  for (const c of candidates) {
    const rem = player.hand.filter(x => x.id !== c.id);
    let score = player.isDown
      ? -handPoints(rem) * 2
      : evaluateHandQuality(rem, roundDef, ctx.seenCards, decks);

    // Strongly avoid discarding cards that can immediately lay off or swap on the table
    const playableOnTable = ctx.tableMelds.some(m => canLayOffOnMeld(c, m) || canSwapJokerInMeld(c, m) !== -1);
    if (playableOnTable) score -= 180;

    // Defensive discard tracking against all opponents' picked/bought cards
    for (let oppIdx = 0; oppIdx < ctx.players.length; oppIdx++) {
      if (oppIdx === player.idx) continue;
      const opp = ctx.players[oppIdx];
      if (!opp || opp.isDown) continue;
      const pickedList = (ctx.playerPicked && ctx.playerPicked[oppIdx]) || [];
      const weight = oppIdx === nextPlayerIdx ? 1.2 : 0.75;

      for (const picked of pickedList) {
        if (picked.rank === c.rank) score -= 35 * weight;
        if (picked.suit === c.suit) {
          const dist = Math.min(
            Math.abs(picked.rank - c.rank),
            picked.rank === 1 ? Math.abs(14 - c.rank) : 99,
            c.rank === 1 ? Math.abs(picked.rank - 14) : 99
          );
          if (dist <= 2) score -= 30 * weight;
        }
      }
    }

    // Prefer shedding "dead" cards (fewer live copies remaining) when otherwise tied
    const deadCopies = counts.copiesPerRank - counts.liveCopiesOfRank(c.rank);
    score += deadCopies * 1.5;

    // Prefer shedding higher-point deadwood
    score += cardPoints(c) * 1.4;

    if (score > bestScore) {
      bestScore = score;
      bestCard = c;
    }
  }

  return bestCard;
}
