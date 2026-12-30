export function fuzzySearch<T>(
  items: readonly T[],
  query: string,
  fields: (item: T) => readonly (string | null | undefined)[],
  phones?: (item: T) => readonly (string | null | undefined)[],
): T[];
