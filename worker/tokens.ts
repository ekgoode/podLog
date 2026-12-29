// Random tokens for invite links and claim codes. Only their SHA-256 is stored.

export function randomToken(bytes = 32): string {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  let binary = "";
  for (const b of data) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Claim codes are typed by hand, so compare them without spaces, dashes or case. */
export function normalizeClaimCode(code: string): string {
  return code.replace(/[\s-]/g, "").toUpperCase();
}

/** SQLite timestamp format used throughout the schema. */
export function sqlTime(date: Date): string {
  return date.toISOString();
}
