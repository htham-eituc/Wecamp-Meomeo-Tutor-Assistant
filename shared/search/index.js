import Fuse from "fuse.js";

function normalize(value) {
  return value.trim().toLowerCase().normalize("NFD")
    .replace(/\p{Diacritic}/gu, "").replace(/\u0111/g, "d").replace(/\s+/g, " ");
}

// Keep literal matches first. Never guess phone digits or short names.
export function fuzzySearch(items, query, fields, phones) {
  const needle = normalize(query);
  if (!needle) return query.trim() ? [] : [...items];
  const digits = /^[+()\d .-]+$/.test(needle) ? needle.replace(/\D/g, "") : "";
  const threshold = digits || needle.length <= 4 ? 0 : needle.length <= 7 ? 0.25 : 0.34;
  const exact = [];
  const partial = [];
  const candidates = [];
  for (const item of items) {
    const values = fields(item).filter(Boolean).map(normalize);
    if (values[0] === needle) {
      exact.push(item);
    } else if (values.some(value => value.includes(needle)) ||
        (digits && phones?.(item).some(phone => phone?.replace(/\D/g, "").includes(digits)))) {
      partial.push(item);
    } else if (threshold > 0) {
      candidates.push({ item, values });
    }
  }
  const literal = exact.concat(partial);
  if (!candidates.length) return literal;
  const index = new Fuse(candidates, {
    keys: ["values"], ignoreLocation: true, threshold, ignoreFieldNorm: true,
  });
  return literal.concat(index.search(needle).map(hit => hit.item.item));
}
