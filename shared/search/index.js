import Fuse from "fuse.js";

function normalize(value) {
  return value.trim().toLowerCase().normalize("NFD")
    .replace(/\p{Diacritic}/gu, "").replace(/\u0111/g, "d").replace(/\s+/g, " ");
}

const tolerance = length => length <= 4 ? 0 : length <= 7 ? 0.25 : 0.34;

// Match every query word to a distinct word within one field. Short words must be exact.
function tokenScore(tokens, value, fuzzy, queryThreshold = 0) {
  const words = value.split(" ");
  if (tokens.length > words.length) return null;
  const options = tokens.map(token => {
    // Preserve phrase-level typo tolerance for longer words; never fuzz short words.
    const threshold = token.length <= 4 ? 0 : Math.max(tolerance(token.length), queryThreshold);
    return words.flatMap((word, index) => {
      if (token === word) return [{ index, score: 0 }];
      if (!fuzzy || !threshold) return [];
      const hit = new Fuse([word], {
        threshold, ignoreLocation: true, ignoreFieldNorm: true, includeScore: true,
      }).search(token)[0];
      return hit ? [{ index, score: hit.score ?? 0 }] : [];
    }).sort((a, b) => a.score - b.score);
  });
  const assigned = new Map();
  function assign(tokenIndex, visited) {
    for (const option of options[tokenIndex]) {
      if (visited.has(option.index)) continue;
      visited.add(option.index);
      const previous = assigned.get(option.index);
      if (!previous || assign(previous.tokenIndex, visited)) {
        assigned.set(option.index, { tokenIndex, score: option.score });
        return true;
      }
    }
    return false;
  }
  if (!tokens.every((_, index) => assign(index, new Set()))) return null;
  return [...assigned.values()].reduce((sum, match) => sum + match.score, 0) / tokens.length;
}

// Rank exact fields, reordered words, literal substrings, then fuzzy matches.
// Multiword fuzzy matches require distinct words in the same field.
export function fuzzySearch(items, query, fields, phones) {
  const needle = normalize(query);
  if (!needle) return query.trim() ? [] : [...items];
  const digits = /^[+()\d .-]+$/.test(needle) ? needle.replace(/\D/g, "") : "";
  const threshold = digits ? 0 : tolerance(needle.length);
  const tokens = !digits && needle.includes(" ") ? needle.split(" ") : null;
  const exact = [];
  const reordered = [];
  const partial = [];
  const tokenMatches = [];
  const candidates = [];
  for (const item of items) {
    const values = fields(item).filter(Boolean).map(normalize);
    if (values[0] === needle) {
      exact.push(item);
    } else if (tokens && values.some(value => tokenScore(tokens, value, false) !== null)) {
      reordered.push(item);
    } else if (values.some(value => value.includes(needle)) ||
        (digits && phones?.(item).some(phone => phone?.replace(/\D/g, "").includes(digits)))) {
      partial.push(item);
    } else if (tokens) {
      const scores = values.map(value => tokenScore(tokens, value, true, threshold)).filter(score => score !== null);
      if (scores.length) tokenMatches.push({ item, score: Math.min(...scores) });
    } else if (threshold > 0) {
      candidates.push({ item, values });
    }
  }
  const literal = exact.concat(reordered, partial);
  if (tokens) return literal.concat(tokenMatches.sort((a, b) => a.score - b.score).map(hit => hit.item));
  if (!candidates.length) return literal;
  const index = new Fuse(candidates, {
    keys: ["values"], ignoreLocation: true, threshold, ignoreFieldNorm: true,
  });
  return literal.concat(index.search(needle).map(hit => hit.item.item));
}
