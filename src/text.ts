import { type Card, type CardDb, fold, label } from "./cards";
import { type Deck, type Slot, addCount, entries, isArena, newDeck } from "./deck";

export interface Unresolved {
  line: string;
  n: number;
  slot: Slot;
  options: Card[];
}
export interface Parsed {
  deck: Deck;
  unresolved: Unresolved[];
}

const COLOUR: Record<string, number> = { red: 1, r: 1, "1": 1, yellow: 2, y: 2, "2": 2, blue: 3, b: 3, "3": 3, purple: 4 };
const HEADING = /^(arena|deck|main ?deck|sideboard|side|inventory|equipment|weapons?|maybe(?:board)?|considering)(?: cards)?(?:\s*\(\d+\))?:?$/i;
const CODE = /^[A-Z0-9]{3}\d{3}(?:-[A-Z]+)?$/i;

const byCode = (db: CardDb, code: string) => db.byCode.get(code.toUpperCase().replace(/-[A-Z]+$/, ""));

/** Finds the card a line means, or the candidates when it could mean several or none. */
function findCard(db: CardDb, raw: string): Card | Card[] {
  let text = raw.trim();
  const code = text.match(/[[(]([A-Z0-9]{3}\d{3})[\])]\s*$/i);
  if (code) {
    const hit = byCode(db, code[1]);
    if (hit) return hit;
    text = text.slice(0, code.index).trim();
  }
  if (CODE.test(text)) {
    const hit = byCode(db, text);
    if (hit) return hit;
  }
  let pitch: number | undefined;
  const paren = text.match(/^(.*?)\s*[([](red|yellow|blue|purple|[ryb123])[)\]]$/i);
  const exact = db.byName.get(fold(text));
  if (paren) {
    text = paren[1];
    pitch = COLOUR[paren[2].toLowerCase()];
  } else if (!exact) {
    const bare = text.match(/^(.*?)[\s,-]+(red|yellow|blue|purple)$/i);
    if (bare) {
      text = bare[1];
      pitch = COLOUR[bare[2].toLowerCase()];
    }
  }
  const named = db.byName.get(fold(text)) ?? [];
  const match = pitch ? named.filter((c) => c.pitch === pitch) : named;
  if (match.length === 1) return match[0];
  if (named.length) return named;
  return similar(db, text, pitch);
}

function similar(db: CardDb, text: string, pitch?: number): Card[] {
  const grams = (s: string) => new Set(Array.from({ length: Math.max(1, s.length - 1) }, (_, i) => s.slice(i, i + 2)));
  const want = grams(fold(text));
  const scored: [number, Card][] = [];
  for (const [name, cards] of db.byName) {
    const have = grams(name);
    let shared = 0;
    for (const g of want) if (have.has(g)) shared++;
    const score = (2 * shared) / (want.size + have.size);
    if (score > 0.5) for (const c of cards) scored.push([score + (pitch && c.pitch === pitch ? 0.05 : 0), c]);
  }
  return scored.sort((a, b) => b[0] - a[0]).slice(0, 6).map(([, c]) => c);
}

function put(db: CardDb, deck: Deck, card: Card, n: number, slot: Slot): Deck {
  if (card.role !== "hero") return addCount(deck, card.id, slot, n);
  return deck.hero ? deck : { ...deck, hero: card.id, format: db.isLegal(card, deck.format) ? deck.format : bestFormat(db, card) };
}

const bestFormat = (db: CardDb, hero: Card) => ["Classic Constructed", "Silver Age", "Blitz", "Living Legend"].find((f) => db.isLegal(hero, f)) ?? "Open";

/** Reads Fabrary's text export, plain "3 Sink Below red" lists, set codes, or a Fabrary import link. */
export function parseDeck(db: CardDb, text: string): Parsed {
  let deck = newDeck({ name: "Imported deck" });
  const unresolved: Unresolved[] = [];
  let slot: Slot = "main";
  let format: string | undefined;

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^[\s*•-]+/, "").trim();
    if (!line) continue;
    const header = line.match(/^(name|hero|format|class|talent)\s*:\s*(.*)$/i);
    if (header) {
      const [, key, value] = header;
      if (/^name$/i.test(key)) deck.name = value || deck.name;
      if (/^format$/i.test(key)) format = db.data.formats.find((f) => fold(f) === fold(value));
      if (/^hero$/i.test(key)) {
        const hero = findCard(db, value);
        const list = Array.isArray(hero) ? hero.filter((c) => c.role === "hero") : [hero];
        if (list.length === 1 && list[0].role === "hero" && fold(list[0].name) === fold(value)) deck = { ...deck, hero: list[0].id };
        else unresolved.push({ line, n: 1, slot: "main", options: list });
      }
      continue;
    }
    const heading = line.match(HEADING);
    if (heading) {
      const h = heading[1].toLowerCase();
      slot = /^(side|inventory)/.test(h) ? "side" : /^(maybe|considering)/.test(h) ? "maybe" : "main";
      continue;
    }
    if (/^https?:\/\//i.test(line)) {
      const codes = URL.canParse(line) ? new URL(line).searchParams.getAll("cards") : [];
      if (codes.length) {
        const params = new URL(line).searchParams;
        deck.name = params.get("name") || deck.name;
        format = db.data.formats.find((f) => slug(f) === params.get("format")) ?? format;
        for (const c of codes) {
          const card = byCode(db, c);
          if (card) deck = put(db, deck, card, 1, slot);
          else unresolved.push({ line: c, n: 1, slot, options: [] });
        }
      } else unresolved.push({ line, n: 1, slot, options: [] });
      continue;
    }
    if (/^(made with|see the full deck)/i.test(line)) continue;
    const lead = line.match(/^\(?(\d{1,2})\)?\s*[x×]?\s+(.+)$/i);
    const trail = lead ? null : line.match(/^(.+?)\s+[x×]\s*(\d{1,2})$/i);
    const n = lead ? Number(lead[1]) : trail ? Number(trail[2]) : 1;
    const hit = findCard(db, lead ? lead[2] : trail ? trail[1] : line);
    if (Array.isArray(hit)) unresolved.push({ line, n, slot, options: hit });
    else if (n > 0) deck = put(db, deck, hit, n, slot);
  }
  const hero = deck.hero ? db.byId.get(deck.hero) : undefined;
  deck.format = format ?? (hero && !db.isLegal(hero, deck.format) ? bestFormat(db, hero) : deck.format);
  return { deck, unresolved };
}

export function resolve(db: CardDb, p: Parsed, picks: (string | undefined)[]): Deck {
  return p.unresolved.reduce((d, u, i) => {
    const card = picks[i] ? db.byId.get(picks[i]!) : undefined;
    return card ? put(db, d, card, u.n, u.slot) : d;
  }, p.deck);
}

/** Same layout as Fabrary's own text export; the sideboard is folded in, as Fabrary does. */
export function exportText(db: CardDb, d: Deck): string {
  const all = entries(db, d, "main", "side");
  const deckCards = all.filter((e) => !isArena(e)).sort((a, b) => (a.card.pitch ?? 0) - (b.card.pitch ?? 0));
  const lines = (list: typeof all) => list.map((e) => `${e.n}x ${label(e.card)}`);
  const hero = d.hero ? db.byId.get(d.hero) : undefined;
  return [`Name: ${d.name}`, ...(hero ? [`Hero: ${hero.name}`] : []), `Format: ${d.format}`, "", "Arena cards", ...lines(all.filter(isArena)), "", "Deck cards", ...lines(deckCards), ""].join("\n");
}

const slug = (format: string) => format.toLowerCase().replace(/ /g, "");

/** Set codes are shared by the two faces of a card, so pick one that leads back to this card. */
const codeFor = (db: CardDb, c: Card) => c.codes.find((code) => db.byCode.get(code) === c) ?? c.codes[0];

export function fabraryUrl(db: CardDb, d: Deck): string {
  const q = new URLSearchParams({ tab: "import", format: slug(d.format), name: d.name });
  const hero = d.hero ? db.byId.get(d.hero) : undefined;
  if (hero) q.append("cards", codeFor(db, hero));
  for (const { card, n } of entries(db, d, "main", "side")) for (let i = 0; i < n; i++) q.append("cards", codeFor(db, card));
  return `https://fabrary.net/decks?${q}`;
}

