import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CardDb, type CardNote, search } from "../src/cards";
import { addCount, cloneDeck, diff, drawable, entries, move, newDeck, oddsGroups, problems, stats, total } from "../src/deck";
import { GitHubError } from "../src/github";
import { atLeast, bothAtLeast } from "../src/odds";
import { amount, deckRunechants, readRunechants } from "../src/runechants";
import { Store } from "../src/store";
import { exportText, fabraryUrl, parseDeck, resolve } from "../src/text";

const db = new CardDb(JSON.parse(readFileSync("public/cards.json", "utf8")));
const sample = readFileSync("test/sample-fabrary.txt", "utf8");
const blank = { query: "", pitch: [], type: "", tag: "" };

describe("import and export", () => {
  it("reads a real Fabrary export completely", () => {
    const { deck, unresolved } = parseDeck(db, sample);
    expect(unresolved).toEqual([]);
    expect(db.byId.get(deck.hero!)?.name).toBe("Cindra, Dracai of Retribution");
    expect(deck.format).toBe("Classic Constructed");
    const wanted = [...sample.matchAll(/^(\d+)x /gm)].reduce((s, m) => s + Number(m[1]), 0);
    expect(total(entries(db, deck, "main"))).toBe(wanted);
  });
  it("exports what it imported, line for line", () => {
    const { deck } = parseDeck(db, sample);
    const cardLines = (t: string) => t.split("\n").filter((l) => /^\d+x /.test(l)).sort();
    expect(cardLines(exportText(db, deck))).toEqual(cardLines(sample));
  });
  it("round-trips through a Fabrary import link", () => {
    const { deck } = parseDeck(db, sample);
    const back = parseDeck(db, fabraryUrl(db, deck));
    expect(back.unresolved).toEqual([]);
    expect(back.deck.cards).toEqual(deck.cards);
    expect([back.deck.hero, back.deck.name, back.deck.format]).toEqual([deck.hero, deck.name, deck.format]);
  });
  it("gives every card a set code that leads back to it, bar cards printed on the back of equipment", () => {
    for (const c of db.data.cards) {
      if (c.subtypes?.includes("Construct") || c.typeText === "Generic Action - Construct") continue;
      const deck = newDeck(c.role === "hero" ? { hero: c.id } : { cards: { [c.id]: { main: 1 } } });
      const back = parseDeck(db, fabraryUrl(db, deck)).deck;
      expect(c.role === "hero" ? back.hero : Object.keys(back.cards)[0], c.id).toBe(c.id);
    }
  });
  it("reads loose lists and sideboards", () => {
    const { deck, unresolved } = parseDeck(db, "3 sink below red\nSnatch (red) x2\n1x Red in the Ledger\nWTR215\nSideboard:\n2 Fyendals Spring Tunic\nMaybe\n1 Command and Conquer");
    expect(unresolved).toEqual([]);
    expect(deck.cards["sink-below-red"]).toEqual({ main: 4 });
    expect(deck.cards["snatch-red"]).toEqual({ main: 2 });
    expect(deck.cards["fyendals-spring-tunic"]).toEqual({ side: 2 });
    expect(deck.cards["command-and-conquer-red"]).toEqual({ maybe: 1 });
  });
  it("asks about anything it can't pin down, and applies the answer", () => {
    const p = parseDeck(db, "3 Sink Below\n2 Comand and Conquer (red)\nhttps://fabrary.net/decks/01JZ");
    expect(p.unresolved.map((u) => u.options.length)).toEqual([3, expect.any(Number), 0]);
    expect(p.unresolved[1].options[0].id).toBe("command-and-conquer-red");
    expect(resolve(db, p, ["sink-below-blue", undefined, undefined]).cards).toEqual({ "sink-below-blue": { main: 3 } });
  });
});

describe("search", () => {
  const notes: Record<string, CardNote> = { "sink-below-red": { tags: ["defensive slop"], note: "love this", updated: 1 } };
  it("finds cards by tag and note", () => {
    expect(search(db, notes, { ...blank, query: "defensive slop" })[0].id).toBe("sink-below-red");
    expect(search(db, notes, { ...blank, query: "love this" })[0].id).toBe("sink-below-red");
    expect(search(db, notes, { ...blank, tag: "defensive slop" })).toHaveLength(1);
  });
  it("puts name matches first and understands stat filters", () => {
    expect(search(db, {}, { ...blank, query: "snatch" })[0].name).toBe("Snatch");
    const r = search(db, {}, { ...blank, query: "block>=4 cost=0 pitch=red" });
    expect(r.length).toBeGreaterThan(0);
    expect(r.every((c) => c.block! >= 4 && c.cost === 0 && c.pitch === 1)).toBe(true);
  });
  it("limits to what a hero can play", () => {
    const hero = db.byId.get("dorinthea-ironsong")!;
    const ids = search(db, {}, { ...blank, hero, format: "Classic Constructed" }).map((c) => c.id);
    expect(ids).toContain("dawnblade");
    expect(ids).not.toContain("kodachi");
    expect(ids.some((id) => db.byId.get(id)!.classes.includes("Ninja") && db.byId.get(id)!.classes.length === 1)).toBe(false);
  });
});

describe("deck", () => {
  it("clones, then reports exactly what changed", () => {
    const a = parseDeck(db, sample).deck;
    let b = cloneDeck(a);
    expect(b.id).not.toBe(a.id);
    b = addCount(addCount(b, "snatch-red", "main", -2), "sink-below-blue", "main", 2);
    b = move(b, "ignite-red", "main", "side");
    const changed = diff(db, a, b).filter((c) => c.from !== c.to);
    expect(changed.map((c) => [c.card.id, c.from, c.to])).toEqual([["sink-below-blue", 0, 2], ["snatch-red", 2, 0]]);
    expect(a.cards["snatch-red"]).toEqual({ main: 2 });
  });
  it("checks construction rules", () => {
    const d = newDeck({ hero: "dorinthea-ironsong", cards: { "sink-below-red": { main: 4 }, "command-and-conquer-red": { main: 1 } } });
    const p = problems(db, d).join("\n");
    expect(p).toContain("55 more cards needed");
    expect(p).toContain("4 copies of Sink Below (red); the limit is 3");
    expect(problems(db, { ...d, format: "Silver Age" }).join("\n")).toContain("Dorinthea Ironsong isn't legal in Silver Age");
  });
  it("leaves equipment and sideboard out of the draw odds", () => {
    const d = newDeck({ cards: { dawnblade: { main: 1 }, "sink-below-red": { main: 3 }, "snatch-red": { side: 3 } } });
    const list = drawable(db, d);
    expect(total(list)).toBe(3);
    expect(stats(list).pitch).toEqual([3, 0, 0]);
    expect(oddsGroups(list, {}).map((g) => g.key)).toContain("Defense reaction");
  });
});

describe("runechants", () => {
  it("reads what each kind of wording makes", () => {
    const read = (id: string) => {
      const r = readRunechants(db.byId.get(id)!);
      return r && amount(r) + (r.repeats ? " a turn" : "");
    };
    const expected: Record<string, string | undefined> = {
      "read-the-runes-red": "3",
      "reduce-to-runechant-blue": "1",
      "blessing-of-occult-yellow": "2",
      "runeblood-incantation-red": "3", // one per verse counter
      "malefic-incantation-red": "0–3", // needs attack actions
      "deadwood-dirge-red": "0–3", // needs an aura
      "haunting-rendition-red": "0–1",
      "mauvrion-skies-red": "0–3",
      "murmuring-gloomblade-blue": "1–2", // attacks or hits
      "splintering-deadwood-red": "0–2",
      "dread-triptych-blue": "0–3",
      "sonata-fantasmia-blue": "X",
      "deathly-wail-red": "X",
      "germinate-blue": "1 + X",
      "grasp-of-the-arknight": "1 a turn",
      viserai: "0–1 a turn",
      // Mention Runechants without making any.
      "sonata-galaxia-red": undefined,
      "looming-doom-blue": undefined,
      "viserai-the-forsaken": undefined,
      "sink-below-red": undefined,
    };
    expect(Object.fromEntries(Object.keys(expected).map((id) => [id, read(id)]))).toEqual(expected);
  });
  it("totals the main deck, and lets your own number win", () => {
    const d = newDeck({
      hero: "viserai-rune-blood",
      cards: { "read-the-runes-red": { main: 3, side: 2 }, "deadwood-dirge-red": { main: 2 }, "sonata-fantasmia-blue": { main: 3 }, "grasp-of-the-arknight": { main: 1 }, "blessing-of-occult-red": { maybe: 3 } },
    });
    const t = deckRunechants(db, d, {});
    expect([t.sure, t.most, t.repeats.length]).toEqual([9, 15, 2]);
    const own = deckRunechants(db, d, { "sonata-fantasmia-blue": { tags: [], runechants: 4, updated: 1 } });
    expect([own.sure, own.most]).toEqual([21, 27]);
  });
});

describe("odds", () => {
  it("matches known hypergeometric values", () => {
    expect(atLeast(60, 3, 4, 1)).toBeCloseTo(1 - (57 * 56 * 55 * 54) / (60 * 59 * 58 * 57), 10);
    expect(atLeast(60, 60, 4, 4)).toBe(1);
    expect(atLeast(60, 0, 4, 1)).toBe(0);
    expect(atLeast(3, 1, 4, 1)).toBe(1);
  });
  it("handles overlapping kinds: brute force over a small deck", () => {
    // 2 only A, 1 both, 2 only B, 3 neither; draw 3.
    const deck = ["a", "a", "ab", "b", "b", "", "", ""];
    let hit = 0;
    let all = 0;
    for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) for (let k = j + 1; k < 8; k++) {
      const hand = [deck[i], deck[j], deck[k]];
      all++;
      if (hand.filter((c) => c.includes("a")).length >= 1 && hand.filter((c) => c.includes("b")).length >= 2) hit++;
    }
    expect(bothAtLeast(8, 2, 1, 2, 3, 1, 2)).toBeCloseTo(hit / all, 10);
  });
});

/** An in-memory repo with GitHub's sha rules, shared by several "devices". */
class FakeRepo {
  files = new Map<string, { text: string; sha: string }>();
  n = 0;
  down = false;
  onWrite?: () => void;
  connect = () => {
    const check = () => {
      if (this.down) throw new GitHubError(401, "nope");
    };
    return {
      list: async (dir: string) => (check(), [...this.files].filter(([k]) => k.startsWith(`${dir}/`)).map(([k, f]) => ({ name: k.slice(dir.length + 1), sha: f.sha }))),
      read: async (k: string) => (check(), this.files.get(k) ?? null),
      write: async (k: string, text: string, _m: string, sha?: string) => {
        check();
        const hook = this.onWrite;
        this.onWrite = undefined;
        hook?.();
        if (this.files.get(k)?.sha !== sha) throw new GitHubError(409, "conflict");
        this.files.set(k, { text, sha: `s${++this.n}` });
        return `s${this.n}`;
      },
      remove: async (k: string, _m: string, sha: string) => {
        check();
        if (this.files.get(k)?.sha !== sha) throw new GitHubError(409, "conflict");
        this.files.delete(k);
      },
    };
  };
  device() {
    const m = new Map<string, string>([["cassandra:token", "t"], ["cassandra:target", '{"owner":"o","repo":"r","branch":"main","dir":"data"}']]);
    return new Store({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) }, this.connect);
  }
}
(globalThis as Record<string, unknown>).location ??= { hostname: "localhost", pathname: "/" };

describe("saving to the repo", () => {
  const deck = () => newDeck({ name: "Slop", cards: { "sink-below-red": { main: 3 } } });

  it("carries decks, tags, edits and deletions between devices", async () => {
    const repo = new FakeRepo();
    const [pc, phone] = [repo.device(), repo.device()];
    const d = deck();
    pc.putDeck(d);
    pc.setNote(["sink-below-red"], () => ({ tags: ["défensive ❤️"] }));
    await pc.sync();
    expect(pc.unsaved).toBe(0);
    await phone.sync();
    expect(phone.decks.map((x) => x.name)).toEqual(["Slop"]);
    expect(phone.notes["sink-below-red"].tags).toEqual(["défensive ❤️"]);
    phone.putDeck({ ...phone.decks[0], name: "Better slop" });
    await phone.sync();
    await pc.sync();
    expect(pc.decks[0].name).toBe("Better slop");
    pc.removeDeck(d.id);
    await pc.sync();
    await phone.sync();
    expect(phone.decks).toEqual([]);
    expect(repo.files.has(`decks/${d.id}.json`)).toBe(false);
  });
  it("carries your own Runechant counts, and editing tags keeps them", async () => {
    const repo = new FakeRepo();
    const [pc, phone] = [repo.device(), repo.device()];
    pc.setNote(["a"], (n) => ({ ...n, runechants: 0 }));
    pc.setNote(["a"], (n) => ({ ...n, tags: ["x"] }));
    await pc.sync();
    await phone.sync();
    expect(phone.notes.a).toMatchObject({ tags: ["x"], runechants: 0 });
  });
  it("keeps both versions when two devices edit the same deck", async () => {
    const repo = new FakeRepo();
    const [pc, phone] = [repo.device(), repo.device()];
    pc.putDeck(deck());
    await pc.sync();
    await phone.sync();
    pc.putDeck({ ...pc.decks[0], name: "PC" });
    phone.putDeck({ ...phone.decks[0], name: "Phone" });
    await pc.sync();
    await phone.sync();
    expect(phone.decks.map((d) => d.name).sort()).toEqual(["PC", "Phone (edits from this device)"]);
    await pc.sync();
    expect(pc.decks).toHaveLength(2);
  });
  it("merges tags made on both devices", async () => {
    const repo = new FakeRepo();
    const [pc, phone] = [repo.device(), repo.device()];
    pc.setNote(["a"], () => ({ tags: ["x"] }));
    phone.setNote(["b"], () => ({ tags: ["y"] }));
    await pc.sync();
    await phone.sync();
    await pc.sync();
    expect(Object.keys(pc.notes).sort()).toEqual(["a", "b"]);
  });
  it("recovers when another device saves in the middle, and keeps edits made while saving", async () => {
    const repo = new FakeRepo();
    const [pc, phone] = [repo.device(), repo.device()];
    pc.setNote(["a"], () => ({ tags: ["x"] }));
    repo.onWrite = () => {
      repo.files.set("tags.json", { text: '{"cards":{"b":{"tags":["y"],"updated":5}}}', sha: "other" });
    };
    await pc.sync();
    expect(pc.status.kind).toBe("idle");
    await phone.sync();
    expect(Object.keys(phone.notes).sort()).toEqual(["a", "b"]);
    const d = deck();
    pc.putDeck(d);
    repo.onWrite = () => pc.putDeck({ ...d, name: "Later edit" });
    await pc.sync();
    expect(pc.unsaved).toBe(1);
    await pc.sync();
    expect(JSON.parse(repo.files.get(`decks/${d.id}.json`)!.text).name).toBe("Later edit");
  });
  it("loses nothing when GitHub refuses", async () => {
    const repo = new FakeRepo();
    const pc = repo.device();
    pc.putDeck(deck());
    await pc.sync();
    repo.down = true;
    pc.putDeck({ ...pc.decks[0], name: "Offline" });
    await pc.sync();
    expect(pc.status.kind).toBe("error");
    expect(pc.decks[0].name).toBe("Offline");
    expect(pc.unsaved).toBe(1);
  });
});
