import { useEffect, useReducer } from "preact/hooks";
import type { CardNote, Notes } from "./cards";
import { type Deck, newId, readDeck } from "./deck";
import { GitHub, GitHubError, type Target } from "./github";

interface Saved<T> {
  doc: T;
  /** Blob sha of the version in the repo this copy started from. */
  sha?: string;
  dirty?: boolean;
}
export interface State {
  decks: Record<string, Saved<Deck>>;
  deleted: Record<string, string>;
  notes: Saved<Notes>;
}

const KEY = "cassandra:data";
const TOKEN = "cassandra:token";
const TARGET = "cassandra:target";
const SAVE_DELAY = 20_000;

const empty = (): State => ({ decks: {}, deleted: {}, notes: { doc: {} } });

function defaultTarget(): Target {
  const owner = location.hostname.endsWith(".github.io") ? location.hostname.split(".")[0] : "sessorach";
  const repo = (location.hostname.endsWith(".github.io") && location.pathname.split("/")[1]) || "fab-Cassandra";
  return { owner, repo, branch: "main", dir: "data" };
}

export function readNotes(raw: unknown): Notes {
  const out: Notes = {};
  const cards = (raw as { cards?: Record<string, Partial<CardNote>> })?.cards ?? {};
  for (const [id, n] of Object.entries(cards)) {
    const runechants = typeof n?.runechants === "number" && n.runechants >= 0 ? Math.floor(n.runechants) : undefined;
    out[id] = { tags: Array.isArray(n?.tags) ? n.tags.map(String) : [], note: n?.note ? String(n.note) : undefined, runechants, updated: Number(n?.updated) || 0 };
  }
  return out;
}

/** Card by card, the newer edit wins. Cleared entries are kept so a removal wins too. */
export function mergeNotes(a: Notes, b: Notes): Notes {
  const out = { ...a };
  for (const [id, n] of Object.entries(b)) if (!out[id] || n.updated > out[id].updated) out[id] = n;
  return out;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const sameDeck = (a: Deck, b: Deck) => same({ ...a, updated: 0, created: 0, cards: Object.entries(a.cards).sort() }, { ...b, updated: 0, created: 0, cards: Object.entries(b.cards).sort() });

const sorted = <T>(o: Record<string, T>) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
const deckFile = (d: Deck) => JSON.stringify({ ...d, cards: sorted(d.cards) }, null, 1) + "\n";
const notesFile = (n: Notes) => JSON.stringify({ cards: sorted(n) }, null, 1) + "\n";

export type Status = { kind: "idle" | "saving" | "error"; message?: string; at?: number };

export class Store {
  state: State;
  status: Status = { kind: "idle" };
  private listeners = new Set<() => void>();
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;

  constructor(
    private storage: Pick<Storage, "getItem" | "setItem" | "removeItem">,
    private connect: (t: Target, token: string) => Pick<GitHub, "list" | "read" | "write" | "remove"> = (t, token) => new GitHub(t, token),
  ) {
    this.state = this.load();
  }

  load(): State {
    try {
      return { ...empty(), ...JSON.parse(this.storage.getItem(KEY) ?? "{}") };
    } catch {
      return empty();
    }
  }
  reload() {
    this.state = this.load();
    this.emit();
  }
  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }
  private emit() {
    for (const fn of this.listeners) fn();
  }
  private commit() {
    try {
      this.storage.setItem(KEY, JSON.stringify(this.state));
    } catch {
      this.status = { kind: "error", message: "This browser's storage is full, so changes aren't being kept." };
    }
    this.emit();
  }

  get token() {
    return this.storage.getItem(TOKEN) ?? "";
  }
  set token(v: string) {
    if (v) this.storage.setItem(TOKEN, v);
    else this.storage.removeItem(TOKEN);
    this.emit();
  }
  get target(): Target {
    try {
      return { ...defaultTarget(), ...JSON.parse(this.storage.getItem(TARGET) ?? "{}") };
    } catch {
      return defaultTarget();
    }
  }
  /** A different repo has its own history, so everything here counts as unsaved there. */
  set target(t: Target) {
    if (same(t, this.target)) return;
    this.storage.setItem(TARGET, JSON.stringify(t));
    for (const s of Object.values(this.state.decks)) Object.assign(s, { sha: undefined, dirty: true });
    this.state.deleted = {};
    Object.assign(this.state.notes, { sha: undefined, dirty: Object.keys(this.state.notes.doc).length > 0 });
    this.commit();
  }

  get decks(): Deck[] {
    return Object.values(this.state.decks)
      .map((s) => s.doc)
      .sort((a, b) => b.updated - a.updated);
  }
  get notes(): Notes {
    return this.state.notes.doc;
  }
  get unsaved() {
    return Object.values(this.state.decks).filter((s) => s.dirty).length + Object.keys(this.state.deleted).length + (this.state.notes.dirty ? 1 : 0);
  }

  putDeck(d: Deck) {
    const old = this.state.decks[d.id];
    this.state.decks[d.id] = { doc: { ...d, updated: Date.now() }, sha: old?.sha, dirty: true };
    this.touched();
  }
  removeDeck(id: string) {
    const old = this.state.decks[id];
    if (old?.sha) this.state.deleted[id] = old.sha;
    delete this.state.decks[id];
    this.touched();
  }
  setNote(ids: string[], change: (n: CardNote) => Omit<CardNote, "updated">) {
    const doc = { ...this.notes };
    for (const id of ids) {
      const next = change(doc[id] ?? { tags: [], updated: 0 });
      doc[id] = { tags: [...new Set(next.tags.map((t) => t.trim()).filter(Boolean))].sort(), note: next.note || undefined, runechants: next.runechants, updated: Date.now() };
    }
    this.state.notes = { ...this.state.notes, doc, dirty: true };
    this.touched();
  }
  private touched() {
    this.commit();
    if (!this.token) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.sync(), SAVE_DELAY);
  }

  sync(): Promise<void> {
    clearTimeout(this.timer);
    return (this.running ??= this.run().finally(() => (this.running = undefined)));
  }
  private async run() {
    this.status = { kind: "saving" };
    this.emit();
    try {
      try {
        await this.pass();
      } catch (e) {
        // Another device saved between our read and our write: take its version in and go again.
        if (!(e instanceof GitHubError) || (e.status !== 409 && e.status !== 422)) throw e;
        await this.pass();
      }
      this.status = { kind: "idle", at: Date.now() };
    } catch (e) {
      this.status = { kind: "error", message: e instanceof Error ? e.message : String(e) };
    }
    this.commit();
  }

  private async pass() {
    const gh = this.connect(this.target, this.token);
    const canWrite = !!this.token;
    const files = (await gh.list("decks")).filter((f) => f.name.endsWith(".json"));
    const remote = new Map(files.map((f) => [f.name.slice(0, -5), f.sha]));

    for (const [id, sha] of remote) {
      if (this.state.deleted[id] === sha) continue;
      if (this.state.decks[id]?.sha === sha) continue;
      const file = await gh.read(`decks/${id}.json`);
      if (!file) continue;
      let deck: Deck | null = null;
      try {
        deck = readDeck(JSON.parse(file.text), id);
      } catch {
        /* handled below */
      }
      if (!deck) throw new Error(`data/decks/${id}.json in the repo isn't a readable deck.`);
      delete this.state.deleted[id];
      // Looked up after the await, so an edit made while loading isn't lost.
      const mine = this.state.decks[id];
      if (mine?.dirty && !sameDeck(mine.doc, deck)) {
        const copy = { ...mine.doc, id: newId(), name: `${mine.doc.name} (edits from this device)`, parent: id };
        this.state.decks[copy.id] = { doc: copy, dirty: true };
      }
      this.state.decks[id] = { doc: deck, sha: file.sha };
      this.commit();
    }

    for (const [id, s] of Object.entries(this.state.decks)) {
      if (!remote.has(id) && s.sha && !s.dirty) delete this.state.decks[id];
      else if (!remote.has(id)) s.sha = undefined;
    }

    const notes = await gh.read("tags.json");
    if (notes && notes.sha !== this.state.notes.sha) {
      let theirs: Notes;
      try {
        theirs = readNotes(JSON.parse(notes.text));
      } catch {
        throw new Error("data/tags.json in the repo isn't readable.");
      }
      const doc = mergeNotes(theirs, this.notes);
      this.state.notes = { doc, sha: notes.sha, dirty: !same(sorted(doc), sorted(theirs)) };
    } else if (!notes) {
      this.state.notes = { doc: this.notes, dirty: Object.keys(this.notes).length > 0 };
    }
    this.commit();
    if (!canWrite) return;

    for (const [id, sha] of Object.entries(this.state.deleted)) {
      if (remote.has(id)) await gh.remove(`decks/${id}.json`, `Delete deck ${id}`, sha);
      delete this.state.deleted[id];
      this.commit();
    }
    for (const id of Object.keys(this.state.decks)) {
      const s = this.state.decks[id];
      if (!s?.dirty) continue;
      const doc = s.doc;
      const sha = await gh.write(`decks/${id}.json`, deckFile(doc), `Save deck: ${doc.name}`, s.sha);
      const now = this.state.decks[id];
      if (now) this.state.decks[id] = { doc: now.doc, sha, dirty: now.doc !== doc };
      else this.state.deleted[id] = sha;
      this.commit();
    }
    if (this.state.notes.dirty) {
      const doc = this.notes;
      const sha = await gh.write("tags.json", notesFile(doc), "Save tags and notes", this.state.notes.sha);
      this.state.notes = { doc: this.notes, sha, dirty: this.notes !== doc };
      this.commit();
    }
    // Something was edited or deleted while saving; the timer picks it up.
    if (this.unsaved) this.touched();
  }
}

export function useStore(store: Store) {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => store.subscribe(() => bump(undefined as never)), [store]);
  return store;
}
