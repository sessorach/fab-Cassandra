import { useMemo, useState } from "preact/hooks";
import { type Card, type Filters, TYPE_FILTERS, allTags, pitchName, search } from "./cards";
import { type Slot, addCount, setCount } from "./deck";
import { amount, readRunechants } from "./runechants";
import { Art, CardLine, CardStats, Dialog, Draft, Stepper, useApp } from "./ui";

const PAGE = 60;

export function CardSearch({ hero, format, deckId, heroes }: { hero?: Card; format?: string; deckId?: string; heroes?: boolean }) {
  const { db, store, openCard } = useApp();
  const [f, setF] = useState<Filters>({ query: "", pitch: [], type: "", tag: "" });
  const [legalOnly, setLegalOnly] = useState(true);
  const [limit, setLimit] = useState(PAGE);
  const notes = store.notes;
  const deck = deckId ? store.state.decks[deckId]?.doc : undefined;
  const results = useMemo(
    () => search(db, notes, { ...f, heroes, ...(legalOnly ? { hero, format } : {}) }),
    [f, legalOnly, hero, format, notes, heroes],
  );
  const tags = allTags(notes);
  const change = (part: Partial<Filters>) => {
    setF({ ...f, ...part });
    setLimit(PAGE);
  };
  return (
    <section class="search">
      <input type="search" aria-label="Search cards" placeholder="Name, tag, note or card text" value={f.query} onInput={(e) => change({ query: e.currentTarget.value })} />
      <div class="filters">
        {[1, 2, 3].map((p) => (
          <button
            class={`chip p${p}`}
            aria-pressed={f.pitch.includes(p)}
            onClick={() => change({ pitch: f.pitch.includes(p) ? f.pitch.filter((x) => x !== p) : [...f.pitch, p] })}
          >
            {["", "Red", "Yellow", "Blue"][p]}
          </button>
        ))}
        <select aria-label="Card type" value={f.type} onChange={(e) => change({ type: e.currentTarget.value })}>
          <option value="">Any type</option>
          {Object.keys(TYPE_FILTERS).map((t) => (
            <option value={t}>{t}</option>
          ))}
        </select>
        <select aria-label="Tag" value={f.tag} onChange={(e) => change({ tag: e.currentTarget.value })}>
          <option value="">Any tag</option>
          {tags.map(([t, n]) => (
            <option value={t}>
              {t} ({n})
            </option>
          ))}
        </select>
        {deck && (
          <label class="check">
            <input type="checkbox" checked={legalOnly} onChange={(e) => setLegalOnly(e.currentTarget.checked)} />
            Legal in this deck
          </label>
        )}
      </div>
      <p class="hint">
        {results.length} {results.length === 1 ? "card" : "cards"}. You can also type <code>block&gt;=3</code>, <code>cost=0</code> or <code>power&gt;6</code>.
      </p>
      <ul class="lines">
        {results.slice(0, limit).map((c) => {
          const n = deck?.cards[c.id];
          return (
            <CardLine key={c.id} card={c} onOpen={() => openCard(c.id, deckId)}>
              {deck && (
                <button class="add" aria-label={`Add ${c.name} ${pitchName(c)}`} onClick={() => store.putDeck(addCount(store.state.decks[deck.id].doc, c.id, "main", 1))}>
                  {n?.main ? <b>{n.main}</b> : null}+
                </button>
              )}
            </CardLine>
          );
        })}
      </ul>
      {results.length > limit && (
        <button class="more" onClick={() => setLimit(limit + PAGE * 2)}>
          Show more
        </button>
      )}
      {!results.length && <p class="empty">No cards match. {deck && legalOnly ? "Untick “Legal in this deck” to look wider." : "Try fewer words or filters."}</p>}
    </section>
  );
}

export function CardDialog({ id, deckId, onClose }: { id: string; deckId?: string; onClose: () => void }) {
  const { db, store } = useApp();
  const [shown, setShown] = useState(id);
  const card = db.byId.get(shown)!;
  const deck = deckId ? store.state.decks[deckId]?.doc : undefined;
  const usedIn = store.decks.filter((d) => d.cards[card.id] || d.hero === card.id);
  const siblings = db.siblings(card).filter((c) => c.role === card.role);
  return (
    <Dialog title={card.name} onClose={onClose}>
      <div class="card-detail">
        <Art card={card} eager />
        <div>
          {siblings.length > 1 && (
            <div class="filters" role="group" aria-label="Color">
              {siblings.map((s) => (
                <button class={`chip p${s.pitch ?? 0}`} aria-pressed={s.id === card.id} onClick={() => setShown(s.id)}>
                  {pitchName(s) || s.name}
                </button>
              ))}
            </div>
          )}
          <p>{card.typeText}</p>
          <CardStats card={card} />
          <p class="rules">{card.text?.replace(/\*\*?|\{(\w)\}/g, (_, s) => ({ r: "resource", p: "power", d: "defense", h: "life", i: "intellect" })[s as string] ?? "")}</p>
          {deck && card.role !== "hero" && (
            <div class="slots">
              {(["main", "side", "maybe"] as Slot[]).map((slot) => (
                <div>
                  <span>{{ main: card.role === "arena" ? "Arena" : "Main deck", side: "Sideboard", maybe: "Maybe" }[slot]}</span>
                  <Stepper name={slot} value={deck.cards[card.id]?.[slot] ?? 0} onChange={(n) => store.putDeck(setCount(deck, card.id, slot, n))} />
                </div>
              ))}
            </div>
          )}
          <RunechantCount card={card} />
          <NoteEditor key={card.id} card={card} siblings={siblings} />
          {usedIn.length > 0 && (
            <p>
              In{" "}
              {usedIn.map((d, i) => (
                <>
                  {i > 0 && ", "}
                  <a href={`#/deck/${d.id}`} onClick={onClose}>
                    {d.name}
                  </a>
                </>
              ))}
            </p>
          )}
        </div>
      </div>
    </Dialog>
  );
}

function RunechantCount({ card }: { card: Card }) {
  const { store } = useApp();
  const read = readRunechants(card);
  const own = store.notes[card.id]?.runechants;
  if (!read && own === undefined) return null;
  const set = (runechants?: number) => store.setNote([card.id], (n) => ({ ...n, runechants }));
  return (
    <div class="filters">
      <span>Runechants per copy</span>
      <Stepper name="Runechants per copy" value={own ?? (read ? read.sure + read.maybe : 0)} onChange={set} />
      {own === undefined ? <span class="hint">{amount(read!)} from the text</span> : <button onClick={() => set(undefined)}>Use the text{read ? ` (${amount(read)})` : ""}</button>}
    </div>
  );
}

function NoteEditor({ card, siblings }: { card: Card; siblings: Card[] }) {
  const { store } = useApp();
  const [text, setText] = useState("");
  const [all, setAll] = useState(false);
  const mine = store.notes[card.id];
  const targets = all ? siblings.map((c) => c.id) : [card.id];
  const add = (tag: string) => {
    const wanted = tag.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean);
    if (wanted.length) store.setNote(targets, (n) => ({ ...n, tags: [...n.tags, ...wanted] }));
    setText("");
  };
  const suggestions = allTags(store.notes).filter(([t]) => !mine?.tags.includes(t));
  return (
    <div class="noter">
      <h3>Your tags</h3>
      <div class="filters">
        {mine?.tags.map((t) => (
          <button class="tag" aria-label={`Remove tag ${t}`} onClick={() => store.setNote(targets, (n) => ({ ...n, tags: n.tags.filter((x) => x !== t) }))}>
            {t} ×
          </button>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          add(text);
        }}
      >
        <input aria-label="New tag" placeholder="defensive slop" value={text} onInput={(e) => setText(e.currentTarget.value)} />
        <button disabled={!text.trim()}>Add tag</button>
      </form>
      {suggestions.length > 0 && (
        <div class="filters">
          {suggestions.slice(0, 12).map(([t]) => (
            <button class="tag ghost" onClick={() => add(t)}>
              + {t}
            </button>
          ))}
        </div>
      )}
      {siblings.length > 1 && (
        <label class="check">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.currentTarget.checked)} />
          Change every color at once
        </label>
      )}
      <h3>
        <label for="note">Your note</label>
      </h3>
      <Draft id="note" rows={3} value={mine?.note ?? ""} onSave={(note) => store.setNote(targets, (n) => ({ ...n, note }))} />
    </div>
  );
}

export function CardsPage() {
  return (
    <main class="narrow">
      <h1>Cards</h1>
      <CardSearch heroes />
    </main>
  );
}
