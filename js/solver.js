import { SUITS } from './constants.js';
import { handPoints, validateSet, validateRun } from './rules.js';

function combinations(arr, k, maxResults = 24) {
  const out = [];
  const cur = [];
  function dfs(start) {
    if (out.length >= maxResults) return;
    if (cur.length === k) {
      out.push([...cur]);
      return;
    }
    for (let i = start; i <= arr.length - (k - cur.length); i++) {
      cur.push(arr[i]);
      dfs(i + 1);
      cur.pop();
    }
  }
  if (k <= arr.length && k > 0) dfs(0);
  return out;
}

/**
 * Generates candidate sets keeping Jokers fungible (via jokersNeeded) so multiple
 * Jokers in hand can be allocated independently across multiple melds in a contract.
 */
export function generateCandidateSets(hand) {
  const results = [];
  const jokerCount = hand.filter(c => c.isJoker).length;
  const byRank = {};

  for (const c of hand) {
    if (!c.isJoker) {
      if (!byRank[c.rank]) byRank[c.rank] = [];
      byRank[c.rank].push(c);
    }
  }

  for (const rankStr in byRank) {
    const rank = Number(rankStr);
    const list = byRank[rank];

    // 3-card natural sets
    if (list.length >= 3) {
      for (const naturals of combinations(list, 3)) {
        results.push({ type: 'set', rank, naturals, jokersNeeded: 0 });
      }
    }
    // 4-card natural sets
    if (list.length >= 4) {
      for (const naturals of combinations(list, 4)) {
        results.push({ type: 'set', rank, naturals, jokersNeeded: 0 });
      }
    }
    // 2 naturals + 1 Joker
    if (list.length >= 2 && jokerCount >= 1) {
      for (const naturals of combinations(list, 2)) {
        results.push({ type: 'set', rank, naturals, jokersNeeded: 1 });
      }
    }
  }

  return results;
}

/**
 * Generates candidate runs (length 4..7) keeping Jokers fungible (via jokersNeeded)
 * and supporting 2-deck duplicate cards so a duplicate can split between a set and a run.
 */
export function generateCandidateRuns(hand, maxRunLen = 7) {
  const results = [];
  const jokerCount = hand.filter(c => c.isJoker).length;
  const seenKeys = new Set();

  for (const suit of SUITS) {
    const suited = hand.filter(c => !c.isJoker && c.suit === suit);
    if (suited.length < 2) continue;

    // Map rank value (1..14) -> array of matching cards (up to 2 copies in 2-deck game)
    const cardsByVal = new Map();
    for (const c of suited) {
      if (!cardsByVal.has(c.rank)) cardsByVal.set(c.rank, []);
      cardsByVal.get(c.rank).push(c);
      if (c.rank === 1) {
        if (!cardsByVal.has(14)) cardsByVal.set(14, []);
        cardsByVal.get(14).push(c);
      }
    }

    const maxLen = Math.min(maxRunLen, suited.length + Math.min(2, jokerCount));
    for (let len = 4; len <= maxLen; len++) {
      for (let start = 1; start <= 15 - len; start++) {
        const end = start + len - 1;
        const slotOptions = [];
        let missing = 0;

        for (let v = start; v <= end; v++) {
          const opts = cardsByVal.get(v);
          if (opts && opts.length > 0) {
            slotOptions.push(opts);
          } else {
            missing++;
          }
        }

        const naturalCount = slotOptions.length;
        if (naturalCount < 2) continue;
        if (missing > jokerCount || missing > 2 || missing > naturalCount) continue;

        // Expand duplicate-card choices (capped safely for performance)
        const variants = [];
        const cur = [];
        const usedIds = new Set();

        function expand(slotIdx) {
          if (variants.length >= 4) return;
          if (slotIdx === slotOptions.length) {
            variants.push([...cur]);
            return;
          }
          for (const card of slotOptions[slotIdx]) {
            if (usedIds.has(card.id)) continue;
            usedIds.add(card.id);
            cur.push(card);
            expand(slotIdx + 1);
            cur.pop();
            usedIds.delete(card.id);
          }
        }
        expand(0);

        for (const naturals of variants) {
          const idKey = naturals.map(c => c.id).sort((a, b) => a - b).join(',');
          const key = `${suit}:${start}-${end}:${missing}:${idKey}`;
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);

          results.push({
            type: 'run',
            suit,
            startV: start,
            endV: end,
            naturals,
            jokersNeeded: missing
          });
        }
      }
    }
  }

  return results;
}

/**
 * Finds the deadwood-minimizing contract solution for the given hand and round definition.
 * Materializes distinct Joker cards only after choosing the optimal meld assignment.
 */
export function findBestContract(hand, roundDef) {
  const reqs = [];
  for (let i = 0; i < roundDef.sets; i++) reqs.push('set');
  for (let i = 0; i < roundDef.runs; i++) reqs.push('run');

  const jokers = hand.filter(c => c.isJoker);
  const naturalsInHand = hand.filter(c => !c.isJoker);
  const candSets = roundDef.sets > 0 ? generateCandidateSets(hand) : [];
  const candRuns = roundDef.runs > 0 ? generateCandidateRuns(hand, roundDef.mustGoOut ? 13 : 7) : [];

  let bestChoice = null;
  let bestScore = Infinity;

  function backtrack(idx, usedNaturalIds, usedSetRanks, jokersLeft, chosen, lastSetIdx, lastRunIdx) {
    if (idx === reqs.length) {
      let leftoverDeadwood = jokersLeft * 50;
      let naturalsLeft = 0;
      for (const c of naturalsInHand) {
        if (!usedNaturalIds.has(c.id)) {
          leftoverDeadwood += handPoints([c]);
          naturalsLeft++;
        }
      }
      const cardsLeftCount = naturalsLeft + jokersLeft;
      if (roundDef.mustGoOut && cardsLeftCount > 0) return;

      let jokersInSets = 0;
      let jokersInRuns = 0;
      for (const c of chosen) {
        if (c.type === 'set') jokersInSets += c.jokersNeeded;
        else jokersInRuns += c.jokersNeeded;
      }

      // Joker Etiquette: avoid burning/killing a Joker in a Set unless it wins the round immediately
      let score = leftoverDeadwood * 10 + jokersInRuns * 45;
      score += (cardsLeftCount > 1) ? (jokersInSets * 600) : (jokersInSets * 5);

      if (score < bestScore) {
        bestScore = score;
        bestChoice = [...chosen];
      }
      return;
    }

    const type = reqs[idx];
    const pool = type === 'set' ? candSets : candRuns;
    const startIdx = type === 'set' ? lastSetIdx + 1 : lastRunIdx + 1;

    for (let i = startIdx; i < pool.length; i++) {
      const cand = pool[i];
      if (cand.jokersNeeded > jokersLeft) continue;
      if (type === 'set' && usedSetRanks.has(cand.rank)) continue;
      if (cand.naturals.some(c => usedNaturalIds.has(c.id))) continue;

      for (const c of cand.naturals) usedNaturalIds.add(c.id);
      if (type === 'set') usedSetRanks.add(cand.rank);
      chosen.push(cand);

      backtrack(
        idx + 1,
        usedNaturalIds,
        usedSetRanks,
        jokersLeft - cand.jokersNeeded,
        chosen,
        type === 'set' ? i : lastSetIdx,
        type === 'run' ? i : lastRunIdx
      );

      chosen.pop();
      if (type === 'set') usedSetRanks.delete(cand.rank);
      for (const c of cand.naturals) usedNaturalIds.delete(c.id);
    }
  }

  backtrack(0, new Set(), new Set(), jokers.length, [], -1, -1);
  if (!bestChoice) return null;

  // Materialize real validated melds with distinct Joker objects
  let jokerCursor = 0;
  const materialized = [];
  for (const cand of bestChoice) {
    const assignedJokers = jokers.slice(jokerCursor, jokerCursor + cand.jokersNeeded);
    jokerCursor += cand.jokersNeeded;
    const cards = [...cand.naturals, ...assignedJokers];
    const meld = cand.type === 'set'
      ? validateSet(cards)
      : validateRun(cards, { preferredStart: cand.startV, preferredEnd: cand.endV });
    if (!meld) return null;
    materialized.push(meld);
  }

  return materialized;
}
