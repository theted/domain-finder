// Shared between the server and the browser: what can be asked for, and the
// shape of the NDJSON events streamed back.

export const TLDS = ["com", "io", "ai", "co", "dev", "app", "se", "net", "org", "xyz"] as const;
export type Tld = (typeof TLDS)[number];

export const DEFAULT_TLDS: Tld[] = ["com", "io", "ai"];
export const MAX_TLDS = 5;

export const FEELS = ["warm", "playful", "premium", "technical", "minimal", "bold", "calm", "nordic"] as const;
export type Feel = (typeof FEELS)[number];
export const MAX_FEELS = 3;

export const DESCRIPTION_MIN = 3;
export const DESCRIPTION_MAX = 500;
export const NAMES_PER_BATCH = 12;
export const MAX_OWN_NAMES = 10;

export type Availability = "available" | "taken" | "unknown";

export type DomainResult = {
  domain: string;
  name: string;
  tld: Tld;
  status: Availability;
  // false when only DNS could be consulted (no registry RDAP for the TLD),
  // so "available" means "nothing resolves", not "the registry says free".
  certain: boolean;
  // When the browser received the answer, so a saved name can say how old it is.
  checkedAt?: number;
};

export type SearchRequest = {
  description: string;
  feels: Feel[];
  tlds: Tld[];
  exclude: string[];
};

export type CheckRequest = {
  names: string[];
  tlds: Tld[];
};

export type StreamEvent =
  | { type: "name"; name: string; why: string }
  | ({ type: "domain" } & DomainResult)
  // Sent once the model has finished suggesting; domain checks may still be running.
  | { type: "generated"; count: number }
  | { type: "done" }
  | { type: "error"; message: string };

export type HealthResponse = {
  ok: true;
  demo: boolean;
  model: string;
};

// Letters that Unicode doesn't split into a base letter and an accent, spelled the usual way.
const SPELLED: Record<string, string> = { ø: "o", æ: "ae", œ: "oe", ß: "ss", đ: "d", ð: "d", ł: "l", þ: "th", ı: "i" };

const KNOWN_ENDING = new RegExp(`\\.((ac|co|com|net|org)\\.[a-z]{2}|${TLDS.join("|")})$`);

// A name is the second-level label of a domain: lowercase letters, digits and inner hyphens,
// at most 63 characters. A pasted address is read down to that label. Returns null rather than
// guess: whatever comes back gets checked and may be shown as free, so it must be the name meant.
export const toLabel = (input: string): string | null => {
  const text = input
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/[/?#].*$/, "")
    .replace(/^www\./, "")
    // Only endings this app knows, or a country's second level, are taken off: in "next.js" the
    // dot is part of the name.
    .replace(KNOWN_ENDING, "")
    .replace(/\.(\s+|$)/g, "")
    .replace(/[øæœßđðłþı]/g, (letter) => SPELLED[letter]!);
  // A dot left over is a subdomain or an unknown ending, "@" is an email address, and a letter
  // outside a-z is a name we can't spell.
  if (/[.@]/.test(text) || /(?![a-z])\p{L}/u.test(text)) return null;

  const label = text.replace(/[^a-z0-9-]/g, "").replace(/^-+|-+$/g, "");
  // "--" in third and fourth place is reserved (punycode), so no registry will sell it.
  return label.length >= 2 && label.length <= 63 && label.slice(2, 4) !== "--" ? label : null;
};

export const isTld = (value: string): value is Tld => (TLDS as readonly string[]).includes(value);
