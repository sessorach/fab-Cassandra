import type { Card, CardDb, Notes } from "./cards";
import { type Deck, type Entry, drawable, entries, isArena } from "./deck";

/** What one copy of a card makes, read from its text. A rough count, not a rules engine. */
export interface Runechants {
  /** Made just by playing (or pitching, discarding, destroying) the card. */
  sure: number;
  /** Extra if its condition is met: it hits, something else was played, and so on. */
  maybe: number;
  /** Also makes a number the text leaves open, like X. */
  open: boolean;
  /** Can make them turn after turn: heroes, weapons and "once per turn" equipment. */
  repeats: boolean;
}

const AMOUNT = /\bcreates? (?:(an?|\d+|x|that many) )?runechants?\b/gi;
const OPEN = /\b(equal to|for each)\b/i;
const CONDITION = /\b(if|when|whenever|may|next|first time|hits)\b/i;
/** Things that happen to any copy you play, so they aren't conditions. */
const ALWAYS = /\bwhen this (attacks|enters the arena|is pitched|leaves the arena|is destroyed)( or hits)?,/gi;

/** Undefined when the card has nothing to do with making Runechants. */
export function readRunechants(card: Card): Runechants | undefined {
  const text = (card.text ?? "").replace(/\*\*/g, "").replace(/[“”]/g, '"');
  const out: Runechants = { sure: 0, maybe: 0, open: false, repeats: false };
  let found = false;
  const counters = text.match(/enters the arena with (an?|\d+) verse counters?/i)?.[1];
  const verses = counters ? Number(counters) || 1 : 1;
  if (/\bcounts as a runechant\b/i.test(text)) {
    found = true;
    out.sure++;
  }
  for (const line of text.split("\n")) {
    const sentences = line.split(/(?<=[.!]"?)\s+/);
    sentences.forEach((sentence, i) => {
      // "Create that many plus 1" adds to other cards; it makes none by itself.
      if (/\bwould create\b/i.test(sentence)) {
        found = out.open = true;
        return;
      }
      for (const [, amount] of sentence.matchAll(AMOUNT)) {
        found = true;
        if (card.role === "hero" || card.types.includes("Weapon") || /once per turn action/i.test(line)) out.repeats = true;
        const fixed = /^an?$/i.test(amount ?? "") ? 1 : Number(amount);
        if (!fixed || OPEN.test(sentence)) {
          out.open = true;
          continue;
        }
        const perVerse = /remove a verse counter/i.test(sentences[i - 1] ?? "");
        // "If you do" is only as certain as the sentence before it, and a card always has its own counters.
        const before = /^if you do,/i.test(sentence) ? (sentences[i - 1] ?? "") + " " : "";
        const rest = (before + sentence).replace(/\bif you do,/gi, perVerse ? "" : "if").replace(ALWAYS, "");
        const n = fixed * (perVerse ? verses : 1);
        if (CONDITION.test(rest)) out.maybe += n;
        else out.sure += n;
        if (/\bwhen this attacks or hits,/i.test(before + sentence)) out.maybe += n;
      }
      if (found && /repeat this process x/i.test(sentence)) out.open = true;
    });
  }
  return found ? out : undefined;
}

export interface RunechantLine extends Entry {
  /** What one copy makes: your own number if you set one, otherwise the text's. */
  each: Runechants;
  yours: boolean;
}

export const runechantsFor = (card: Card, notes: Notes): Omit<RunechantLine, "n" | "card"> | undefined => {
  const own = notes[card.id]?.runechants;
  const read = readRunechants(card);
  if (own === undefined) return read && { each: read, yours: false };
  return { each: { sure: own, maybe: 0, open: false, repeats: read?.repeats ?? false }, yours: true };
};

/** Every source in the main deck and arena, and the total if each card is used once. */
export function deckRunechants(db: CardDb, deck: Deck, notes: Notes) {
  const hero = deck.hero ? db.byId.get(deck.hero) : undefined;
  const list = [...(hero ? [{ card: hero, n: 1 }] : []), ...entries(db, deck, "main").filter(isArena), ...drawable(db, deck)];
  const lines: RunechantLine[] = list.flatMap(({ card, n }) => {
    const r = runechantsFor(card, notes);
    return r ? [{ card, n, ...r }] : [];
  });
  const once = lines.filter((l) => !l.each.repeats);
  const sure = once.reduce((s, l) => s + l.n * l.each.sure, 0);
  return {
    once: once.sort((a, b) => b.n * (b.each.sure + b.each.maybe) - a.n * (a.each.sure + a.each.maybe)),
    repeats: lines.filter((l) => l.each.repeats),
    sure,
    most: sure + once.reduce((s, l) => s + l.n * l.each.maybe, 0),
  };
}

export const range = (from: number, to: number) => (from === to ? `${from}` : `${from}–${to}`);
/** "3", "0–3", "X" or "1 + X". */
export function amount(r: Runechants, copies = 1): string {
  const known = range(r.sure * copies, (r.sure + r.maybe) * copies);
  if (!r.open) return known;
  return r.sure + r.maybe ? `${known} + X` : "X";
}
