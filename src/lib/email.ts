export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Same pattern as plainEmail() in firestore.rules and Core.js: exactly one address, no list separators. */
export const PLAIN_EMAIL = /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/;

export function isPlausibleEmail(email: string): boolean {
  return PLAIN_EMAIL.test(email.trim());
}
