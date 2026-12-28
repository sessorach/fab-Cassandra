import { type Card, type CardDb, type Notes, TYPE_FILTERS, label } from "./cards";

export type Slot = "main" | "side" | "maybe";
export type Counts = Partial<Record<Slot, number>>;

export interface Deck {
  id: string;
  name: string;
  hero?: string;
  format: string;
  notes?: string;
  /** Deck this one was cloned from, so it can be compared with it. */
  parent?: string;
  cards: Record<string, Counts>;
  created: number;
  updated: number;
}

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

export function newDeck(over: Partial<Deck> = {}): Deck {
  const now = Date.now();
  return { id: newId(), name: "New deck", format: "Classic Constructed", cards: {}, created: now, updated: now, ...over };
}

export function cloneDeck(d: Deck): Deck {
  return newDeck({ name: `${d.name} (copy)`, hero: d.hero, format: d.format, notes: d.notes, parent: d.id, cards: structuredClone(d.cards) });
}

/** Files can be edited by hand on GitHub, so nothing about their shape is assumed. */
export function readDeck(raw: unknown, id: string): Deck | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!r.cards || typeof r.cards !== "object") return null;
  const cards: Deck["cards"] = {};
  for (const [cid, v] of Object.entries(r.cards as Record<string, Record<string, unknown>>)) {
    const counts: Counts = {};
    for (const slot of ["main", "side", "maybe"] as Slot[]) {
      const n = Math.floor(Number(v?.[slot]));
      if (n > 0) counts[slot] = n;
    }
    if (Object.keys(counts).length) cards[cid] = counts;
  }
  return newDeck({
    id,
    name: String(r.name ?? "Untitled deck"),
    format: String(r.format ?? "Classic Constructed"),
    hero: typeof r.hero === "string" ? r.hero : undefined,
    notes: typeof r.notes === "string" ? r.notes : undefined,
    parent: typeof r.parent === "string" ? r.parent : undefined,
    cards,
    created: Number(r.created) || Date.now(),
    updated: Number(r.updated) || Date.now(),
  });
}

export function setCount(d: Deck, id: string, slot: Slot, n: number): Deck {
  const counts = { ...d.cards[id], [slot]: Math.max(0, n) };
  if (!counts[slot]) delete counts[slot];
  const cards = { ...d.cards, [id]: counts };
  if (!Object.keys(counts).length) delete cards[id];
  return { ...d, cards };
}

export const addCount = (d: Deck, id: string, slot: Slot, by: number) => setCount(d, id, slot, (d.cards[id]?.[slot] ?? 0) + by);

export function move(d: Deck, id: string, from: Slot, to: Slot): Deck {
  if (!d.cards[id]?.[from]) return d;
  return addCount(addCount(d, id, from, -1), id, to, 1);
}

export interface Entry {
  card: Card;
  n: number;
}

export function entries(db: CardDb, d: Deck, ...slots: Slot[]): Entry[] {
  const out: Entry[] = [];
  for (const [id, counts] of Object.entries(d.cards)) {
    const card = db.byId.get(id);
    const n = slots.reduce((sum, s) => sum + (counts[s] ?? 0), 0);
    if (card && n) out.push({ card, n });
  }
  return out.sort((a, b) => a.card.name.localeCompare(b.card.name) || (a.card.pitch ?? 0) - (b.card.pitch ?? 0));
}

export const total = (list: Entry[]) => list.reduce((s, e) => s + e.n, 0);
export const isArena = (e: Entry) => e.card.role === "arena";
export const drawable = (db: CardDb, d: Deck) => entries(db, d, "main").filter((e) => !isArena(e));

export function groupByType(list: Entry[]): [string, Entry[]][] {
  const groups = new Map<string, Entry[]>();
  const order = ["Weapon", "Equipment", ...Object.keys(TYPE_FILTERS).filter((k) => k !== "Weapon" && k !== "Equipment"), "Other"];
  for (const e of list) {
    const key = order.find((k) => TYPE_FILTERS[k]?.(e.card)) ?? "Other";
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  return order.filter((k) => groups.has(k)).map((k) => [k, groups.get(k)!]);
}

// Tournament rules 7, read 2026-12-28: https://rules.fabtcg.com/en/trp/07-constructed-formats/
// Golden Age isn't on that page; it is assumed to build like Classic Constructed.
interface Rules {
  min: number;
  max?: number;
  pool?: number;
  copies?: number;
}
const CLASSIC: Rules = { min: 60, pool: 80, copies: 3 };
export const RULES: Record<string, Rules> = {
  "Classic Constructed": CLASSIC,
  "Living Legend": CLASSIC,
  "Golden Age": CLASSIC,
  Blitz: { min: 40, max: 40, pool: 52, copies: 1 },
  "Silver Age": { min: 40, max: 40, pool: 55, copies: 2 },
  Draft: { min: 30 },
  Sealed: { min: 30 },
};

export function problems(db: CardDb, d: Deck): string[] {
  const out: string[] = [];
  const hero = d.hero ? db.byId.get(d.hero) : undefined;
  if (!hero) out.push("Pick a hero.");
  else if (!db.isLegal(hero, d.format)) out.push(`${hero.name} isn't legal in ${d.format}.`);
  const rules = RULES[d.format];
  const pool = entries(db, d, "main", "side");
  const deckSize = total(drawable(db, d));
  if (rules) {
    if (deckSize < rules.min) out.push(`${rules.min - deckSize} more cards needed in the main deck (${deckSize} of ${rules.min}).`);
    if (rules.max && deckSize > rules.max) out.push(`Main deck is ${deckSize - rules.max} over ${rules.max}.`);
    if (rules.pool && total(pool) > rules.pool) out.push(`${total(pool)} cards in total with equipment and sideboard; the limit is ${rules.pool}.`);
  }
  for (const { card, n } of pool) {
    if (!db.isLegal(card, d.format)) out.push(`${label(card)} isn't legal in ${d.format}.`);
    if (hero && !db.canPlay(hero, card)) out.push(`${hero.name} can't play ${label(card)}.`);
    if (card.keywords?.includes("Unlimited")) continue;
    const single = card.keywords?.includes("Legendary") || db.isRestricted(card, d.format);
    const limit = single ? 1 : rules?.copies;
    if (limit && n > limit) out.push(`${n} copies of ${label(card)}; the limit is ${limit}.`);
  }
  for (const id of Object.keys(d.cards)) if (!db.byId.has(id)) out.push(`Unknown card "${id}" is being ignored.`);
  return out;
}

export interface Change {
  card: Card;
  from: number;
  to: number;
}
/** What to change to turn `a` into `b`, counting main deck and sideboard together. */
export function diff(db: CardDb, a: Deck, b: Deck): Change[] {
  const from = new Map(entries(db, a, "main", "side").map((e) => [e.card.id, e]));
  const to = new Map(entries(db, b, "main", "side").map((e) => [e.card.id, e]));
  const out: Change[] = [];
  for (const id of new Set([...from.keys(), ...to.keys()])) {
    out.push({ card: (from.get(id) ?? to.get(id))!.card, from: from.get(id)?.n ?? 0, to: to.get(id)?.n ?? 0 });
  }
  return out.sort((x, y) => x.card.name.localeCompare(y.card.name) || (x.card.pitch ?? 0) - (y.card.pitch ?? 0));
}

export interface Group {
  key: string;
  label: string;
  has: (c: Card) => boolean;
}

/** The kinds of card the odds panel can ask about, limited to ones the deck runs. */
export function oddsGroups(list: Entry[], notes: Notes): Group[] {
  const tags = [...new Set(list.flatMap((e) => notes[e.card.id]?.tags ?? []))].sort();
  const all: Group[] = [
    { key: "red", label: "Red", has: (c) => c.pitch === 1 },
    { key: "yellow", label: "Yellow", has: (c) => c.pitch === 2 },
    { key: "blue", label: "Blue", has: (c) => c.pitch === 3 },
    ...tags.map((t) => ({ key: `tag:${t}`, label: `Tag: ${t}`, has: (c: Card) => !!notes[c.id]?.tags.includes(t) })),
    ...Object.entries(TYPE_FILTERS).map(([k, has]) => ({ key: k, label: k, has })),
    { key: "block3", label: "Blocks for 3+", has: (c) => (c.block ?? 0) >= 3 },
    { key: "noblock", label: "Doesn't block", has: (c) => !c.block && !c.special?.block },
    { key: "goagain", label: "Go again", has: (c) => !!c.keywords?.includes("Go again") },
    { key: "free", label: "Costs 0", has: (c) => c.cost === 0 },
    ...list.map((e) => ({ key: `card:${e.card.id}`, label: label(e.card), has: (c: Card) => c.id === e.card.id })),
  ];
  return all.filter((g) => list.some((e) => g.has(e.card)));
}

export interface Stats {
  size: number;
  pitch: [number, number, number];
  cost: number[];
  block: number[];
  avgPitch: number;
  avgBlock: number;
  avgCost: number;
  avgPower: number;
}
export function stats(list: Entry[]): Stats {
  const size = total(list);
  const sum = (f: (c: Card) => number) => list.reduce((s, e) => s + e.n * f(e.card), 0);
  const buckets = (max: number, f: (c: Card) => number | undefined) => {
    const b = Array<number>(max + 1).fill(0);
    for (const e of list) {
      const v = f(e.card);
      if (v !== undefined) b[Math.min(v, max)] += e.n;
    }
    return b;
  };
  const attacks = list.filter((e) => TYPE_FILTERS["Attack action"](e.card) && e.card.power !== undefined);
  const costed = list.filter((e) => e.card.cost !== undefined);
  const mean = (l: Entry[], f: (c: Card) => number) => (total(l) ? l.reduce((s, e) => s + e.n * f(e.card), 0) / total(l) : 0);
  return {
    size,
    pitch: [1, 2, 3].map((p) => sum((c) => (c.pitch === p ? 1 : 0))) as Stats["pitch"],
    cost: buckets(4, (c) => c.cost),
    block: buckets(4, (c) => c.block ?? 0),
    avgPitch: mean(list, (c) => c.pitch ?? 0),
    avgBlock: mean(list, (c) => c.block ?? 0),
    avgCost: mean(costed, (c) => c.cost!),
    avgPower: mean(attacks, (c) => c.power!),
  };
}
