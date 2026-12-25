import { randomInt } from "node:crypto";

/** No 0/O or 1/I/L: students often type the code from a board or a photo. */
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 8;

export function createPublicCode(): string {
  return Array.from({ length: CODE_LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
}

/**
 * Only letters, digits and hyphens may reach the case-insensitive lookup: it runs as ILIKE,
 * where "%" and "_" are wildcards and would match classes the student has no code for.
 */
export function isPublicCode(value: string): boolean {
  return value.length <= 64 && /^[A-Za-z0-9-]+$/.test(value);
}
