export type Role = "hero" | "arena" | "deck";

export interface Card {
  id: string;
  name: string;
  role: Role;
  pitch?: number;
  cost?: number;
  power?: number;
  block?: number;
  life?: number;
  intellect?: number;
  special?: { cost?: string; power?: string; block?: string };
  types: string[];
  subtypes?: string[];
  classes: string[];
  typeText: string;
  text?: string;
  keywords?: string[];
  nicknames?: string[];
  img: string;
  codes: string[];
  rarity: string;
  /** Bitmask over CardData.formats: legal and not banned. */
  legal: number;
  restricted?: number;
  /** Index into CardData.pools: the heroes that can play it. */
  pools: number;
  /** For a hero, which pool it belongs to. */
  pool?: string;
}

export interface CardData {
  formats: string[];
  pools: string[][];
  cards: Card[];
}

export const PITCH = ["", "red", "yellow", "blue", "purple"] as const;
export const pitchName = (c: Card) => PITCH[c.pitch ?? 0] ?? "";
export const label = (c: Card) => (c.pitch ? `${c.name} (${pitchName(c)})` : c.name);
export const imageUrl = (c: Card) => `https://content.fabrary.net/cards/${c.img}.webp`;

/** Lower-case, accent-free, punctuation-free, so "Fyendal's" matches "fyendals". */
export const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f'’`]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

export class CardDb {
  byId = new Map<string, Card>();
  byName = new Map<string, Card[]>();
  byCode = new Map<string, Card>();
  heroes: Card[];
  private haystacks = new Map<string, { name: string; type: string; text: string }>();

  constructor(public data: CardData) {
    for (const c of data.cards) {
      this.byId.set(c.id, c);
      const key = fold(c.name);
      this.byName.set(key, [...(this.byName.get(key) ?? []), c]);
      // A few printings have a deck card on one face and equipment on the other,
      // under one code. The equipment is what people almost always mean.
      for (const code of c.codes) if (!this.byCode.has(code) || (c.role === "arena" && this.byCode.get(code)!.role === "deck")) this.byCode.set(code, c);
      this.haystacks.set(c.id, {
        name: fold([c.name, ...(c.nicknames ?? [])].join(" ")),
        type: fold(c.typeText),
        text: fold(c.text ?? ""),
      });
    }
    this.heroes = data.cards.filter((c) => c.role === "hero").sort((a, b) => a.name.localeCompare(b.name));
  }

  isLegal(c: Card, format: string) {
    return !!(c.legal & (1 << this.data.formats.indexOf(format)));
  }
  isRestricted(c: Card, format: string) {
    return !!((c.restricted ?? 0) & (1 << this.data.formats.indexOf(format)));
  }
  canPlay(hero: Card, c: Card) {
    return !hero.pool || this.data.pools[c.pools].includes(hero.pool);
  }
  siblings(c: Card) {
    return (this.byName.get(fold(c.name)) ?? []).slice().sort((a, b) => (a.pitch ?? 0) - (b.pitch ?? 0));
  }
  hay(c: Card) {
    return this.haystacks.get(c.id)!;
  }
}

export interface CardNote {
  tags: string[];
  note?: string;
  /** Your own count of the Runechants one copy makes, over the one read from its text. */
  runechants?: number;
  updated: number;
}
export type Notes = Record<string, CardNote>;

export interface Filters {
  query: string;
  pitch: number[];
  type: string;
  tag: string;
  hero?: Card;
  format?: string;
  /** Include heroes in the results; the deck editor leaves them out. */
  heroes?: boolean;
}

export const TYPE_FILTERS: Record<string, (c: Card) => boolean> = {
  "Attack action": (c) => c.types.includes("Action") && !!c.subtypes?.includes("Attack"),
  "Non-attack action": (c) => c.types.includes("Action") && !c.subtypes?.includes("Attack"),
  "Attack reaction": (c) => c.types.includes("Attack Reaction"),
  "Defense reaction": (c) => c.types.includes("Defense Reaction"),
  Instant: (c) => c.types.includes("Instant"),
  Block: (c) => c.types.includes("Block"),
  Resource: (c) => c.types.includes("Resource"),
  Weapon: (c) => c.types.includes("Weapon"),
  Equipment: (c) => c.types.includes("Equipment"),
};

const STAT_TOKEN = /^(cost|pitch|power|block)(<=|>=|=|:|<|>)(\d+|red|yellow|blue)$/i;

function statTest(field: "cost" | "pitch" | "power" | "block", op: string, raw: string) {
  const named = PITCH.indexOf(raw.toLowerCase() as (typeof PITCH)[number]);
  const want = named > 0 ? named : Number(raw);
  return (c: Card) => {
    const v = c[field];
    if (v === undefined) return false;
    if (op === "<=") return v <= want;
    if (op === ">=") return v >= want;
    if (op === "<") return v < want;
    if (op === ">") return v > want;
    return v === want;
  };
}

/** Every word must match somewhere; where it matched decides the order. */
export function search(db: CardDb, notes: Notes, f: Filters): Card[] {
  const words: string[] = [];
  const tests: ((c: Card) => boolean)[] = [];
  for (const token of f.query.split(/\s+/).filter(Boolean)) {
    const m = token.match(STAT_TOKEN);
    if (m) tests.push(statTest(m[1].toLowerCase() as "cost", m[2], m[3]));
    else words.push(...fold(token).split(" ").filter(Boolean));
  }
  if (f.pitch.length) tests.push((c) => f.pitch.includes(c.pitch ?? 0));
  if (f.type) tests.push(TYPE_FILTERS[f.type] ?? (() => true));
  if (f.tag) tests.push((c) => !!notes[c.id]?.tags.includes(f.tag));
  if (f.format) tests.push((c) => db.isLegal(c, f.format!));
  if (f.hero) tests.push((c) => db.canPlay(f.hero!, c));
  const phrase = words.join(" ");

  const scored: [number, Card][] = [];
  for (const c of db.data.cards) {
    if (c.role === "hero" && !f.heroes) continue;
    if (!tests.every((t) => t(c))) continue;
    const h = db.hay(c);
    const n = notes[c.id];
    const mine = n ? fold([...n.tags, n.note ?? ""].join(" ")) : "";
    let score = 0;
    let ok = true;
    for (const w of words) {
      if (h.name.includes(w)) score += 0;
      else if (mine.includes(w)) score += 1;
      else if (h.type.includes(w)) score += 3;
      else if (h.text.includes(w)) score += 6;
      else {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    if (phrase && h.name === phrase) score -= 3;
    else if (phrase && h.name.startsWith(phrase)) score -= 2;
    else if (phrase && mine.includes(phrase)) score -= 1;
    scored.push([score, c]);
  }
  return scored
    .sort(([a, x], [b, y]) => a - b || x.name.localeCompare(y.name) || (x.pitch ?? 0) - (y.pitch ?? 0))
    .map(([, c]) => c);
}

export function allTags(notes: Notes): [string, number][] {
  const counts = new Map<string, number>();
  for (const n of Object.values(notes)) for (const t of n.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
  return [...counts].sort(([a], [b]) => a.localeCompare(b));
}
