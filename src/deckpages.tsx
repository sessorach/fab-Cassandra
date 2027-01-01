import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { type Card, label } from "./cards";
import { CardSearch } from "./cardviews";
import { type Deck, type Entry, type Slot, addCount, cloneDeck, diff, drawable, entries, groupByType, isArena, move, newDeck, oddsGroups, problems, setCount, stats, total } from "./deck";
import { atLeast, bothAtLeast, shuffle } from "./odds";
import { amount, deckRunechants, range } from "./runechants";
import { exportText, fabraryUrl, parseDeck, resolve } from "./text";
import { Art, CardLine, Dialog, Draft, Stepper, copyText, useApp } from "./ui";

const go = (hash: string) => {
  location.hash = hash;
};
const pct = (p: number) => (p > 0.995 && p < 1 ? ">99%" : p < 0.005 && p > 0 ? "<1%" : `${Math.round(p * 100)}%`);

function PitchBar({ list }: { list: Entry[] }) {
  const { pitch, size } = stats(list);
  return (
    <span class="pitchbar" role="img" aria-label={`${pitch[0]} red, ${pitch[1]} yellow, ${pitch[2]} blue`}>
      {pitch.map((n, i) => (n ? <span class={`p${i + 1}`} style={{ flexGrow: n }}>{n / Math.max(size, 1) > 0.07 ? n : ""}</span> : null))}
    </span>
  );
}

export function DecksPage() {
  const { db, store, toast } = useApp();
  const [importing, setImporting] = useState(false);
  const open = (d: Deck) => {
    store.putDeck(d);
    go(`/deck/${d.id}`);
  };
  return (
    <main class="narrow">
      <div class="title">
        <h1>Decks</h1>
        <button onClick={() => setImporting(true)}>Paste a deck</button>
        <button class="primary" onClick={() => open(newDeck())}>
          New deck
        </button>
      </div>
      {!store.decks.length && (
        <p class="empty">No decks yet. In Fabrary, copy a deck as text, then paste it here. You can also start from scratch.</p>
      )}
      <ul class="decks">
        {store.decks.map((d) => {
          const list = drawable(db, d);
          const hero = d.hero && db.byId.get(d.hero);
          return (
            <li key={d.id}>
              <a href={`#/deck/${d.id}`}>
                <b>{d.name}</b>
                <span>
                  {hero ? hero.name : "No hero"}, {d.format}, {total(list)} cards
                </span>
                {total(list) > 0 && <PitchBar list={list} />}
              </a>
              <div class="actions">
                <a class="button" href={`#/pull/${d.id}`}>
                  Pull
                </a>
                <button
                  onClick={() => {
                    open(cloneDeck(d));
                    toast(`Copied ${d.name}`);
                  }}
                >
                  Clone
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {importing && <ImportDialog onClose={() => setImporting(false)} onDone={open} />}
    </main>
  );
}

function ImportDialog({ onClose, onDone }: { onClose: () => void; onDone: (d: Deck) => void }) {
  const { db } = useApp();
  const [text, setText] = useState("");
  const [picks, setPicks] = useState<Record<string, string>>({});
  const parsed = useMemo(() => (text.trim() ? parseDeck(db, text) : null), [text]);
  const deck = parsed && resolve(db, parsed, parsed.unresolved.map((u) => picks[u.line]));
  const count = deck ? total(entries(db, deck, "main", "side", "maybe")) : 0;
  const deckLink = /fabrary\.net\/decks\/\w|talishar/i.test(text) && !count;
  return (
    <Dialog title="Paste a deck" onClose={onClose}>
      <p>Paste Fabrary's text export, or any list with lines like “3x Sink Below (red)”.</p>
      <textarea rows={9} aria-label="Deck list" value={text} onInput={(e) => setText(e.currentTarget.value)} />
      {deckLink && <p class="warn">Fabrary and Talishar don't let other sites read a deck from its link. Open the deck in Fabrary, copy it as text, and paste that.</p>}
      {parsed && deck && !deckLink && (
        <>
          <p>
            <b>{deck.name}</b>: {deck.hero ? db.byId.get(deck.hero)!.name : "no hero found"}, {deck.format}, {count} cards.
          </p>
          {parsed.unresolved.length > 0 && (
            <div class="unresolved">
              <p class="warn">
                {parsed.unresolved.length} {parsed.unresolved.length === 1 ? "line needs" : "lines need"} your help. Any left on “Skip” won't be imported.
              </p>
              {parsed.unresolved.map((u) => (
                <label>
                  <span>{u.line}</span>
                  <select value={picks[u.line] ?? ""} onChange={(e) => setPicks({ ...picks, [u.line]: e.currentTarget.value })}>
                    <option value="">Skip</option>
                    {u.options.map((c) => (
                      <option value={c.id}>{label(c)}</option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          )}
        </>
      )}
      <button class="primary" disabled={!count && !deck?.hero} onClick={() => deck && onDone(deck)}>
        Create deck
      </button>
    </Dialog>
  );
}

function ExportDialog({ deck, onClose }: { deck: Deck; onClose: () => void }) {
  const { db, toast } = useApp();
  const text = exportText(db, deck);
  return (
    <Dialog title="Export" onClose={onClose}>
      <p>To play this on Talishar, open it in Fabrary first, then use Fabrary's link there. The sideboard is included; the maybe pile isn't.</p>
      <div class="filters">
        <a class="button primary" href={fabraryUrl(db, deck)} target="_blank" rel="noreferrer">
          Open in Fabrary
        </a>
        <button onClick={async () => toast((await copyText(text)) ? "Deck copied" : "Couldn't copy. Select the text below instead.")}>Copy as text</button>
      </div>
      <textarea rows={14} readOnly aria-label="Deck as text" value={text} />
    </Dialog>
  );
}

type Tab = "add" | "list" | "balance" | "compare";

export function DeckPage({ id }: { id: string }) {
  const { db, store, toast } = useApp();
  const deck = store.state.decks[id]?.doc;
  const [tab, setTab] = useState<Tab>("list");
  const [exporting, setExporting] = useState(false);
  if (!deck) return <Missing />;
  const hero = deck.hero ? db.byId.get(deck.hero) : undefined;
  // Reads the deck afresh: a draft can be saved after the deck has moved on, or gone.
  const save = (part: Partial<Deck>) => {
    const now = store.state.decks[id]?.doc;
    if (now) store.putDeck({ ...now, ...part });
  };
  const heroes = db.heroes.filter((h) => db.isLegal(h, deck.format) || h.id === deck.hero);
  const tabs: [Tab, string][] = [
    ["add", "Add cards"],
    ["list", "List"],
    ["balance", "Balance"],
    ["compare", "Compare"],
  ];
  return (
    <main class={`editor show-${tab}`}>
      <header class="deckhead">
        <Draft class="deckname" aria-label="Deck name" value={deck.name} onSave={(name) => save({ name: name || "Untitled deck" })} />
        <div class="filters">
          <select aria-label="Format" value={deck.format} onChange={(e) => save({ format: e.currentTarget.value })}>
            {db.data.formats.map((f) => (
              <option value={f}>{f}</option>
            ))}
          </select>
          <select aria-label="Hero" value={deck.hero ?? ""} onChange={(e) => save({ hero: e.currentTarget.value || undefined })}>
            <option value="">Choose a hero</option>
            {heroes.map((h) => (
              <option value={h.id}>{h.name}</option>
            ))}
          </select>
          <a class="button primary" href={`#/pull/${id}`}>
            Pull cards
          </a>
          <button onClick={() => setExporting(true)}>Export</button>
          <button
            onClick={() => {
              const copy = cloneDeck(deck);
              store.putDeck(copy);
              go(`/deck/${copy.id}`);
              toast(`Now editing a copy of ${deck.name}`);
            }}
          >
            Clone
          </button>
          <button
            class="quiet"
            onClick={() => {
              if (!confirm(`Delete ${deck.name}?`)) return;
              store.removeDeck(id);
              go("/");
            }}
          >
            Delete
          </button>
        </div>
      </header>
      <nav class="tabs" aria-label="Deck views">
        {tabs.map(([t, name]) => (
          <button class={`tab-${t}`} aria-pressed={tab === t} onClick={() => setTab(t)}>
            {name}
          </button>
        ))}
      </nav>
      <div class="pane-add">
        <CardSearch hero={hero} format={deck.format} deckId={id} />
      </div>
      <div class="pane-main">
        {(tab === "list" || tab === "add") && <DeckList deck={deck} save={save} />}
        {tab === "balance" && <Balance deck={deck} hero={hero} />}
        {tab === "compare" && <Compare deck={deck} />}
      </div>
      {exporting && <ExportDialog deck={deck} onClose={() => setExporting(false)} />}
    </main>
  );
}

const Missing = () => (
  <main class="narrow">
    <p class="empty">
      That deck isn't on this device. It may still be loading, or it was deleted. <a href="#/">See all decks</a>
    </p>
  </main>
);

function DeckList({ deck, save }: { deck: Deck; save: (part: Partial<Deck>) => void }) {
  const { db, store, openCard } = useApp();
  const main = drawable(db, deck);
  const arena = entries(db, deck, "main").filter(isArena);
  const issues = problems(db, deck);
  const rows = (list: Entry[], slot: Slot) => (
    <ul class="lines">
      {list.map(({ card, n }) => (
        <CardLine
          key={card.id}
          card={card}
          onOpen={() => openCard(card.id, deck.id)}
          before={<Stepper name={label(card)} value={n} onChange={(v) => store.putDeck(setCount(deck, card.id, slot, v))} />}
        >
          <button class="move" onClick={() => store.putDeck(move(deck, card.id, slot, slot === "main" ? "side" : "main"))}>
            {slot === "main" ? "to side" : "to main"}
          </button>
        </CardLine>
      ))}
    </ul>
  );
  const side = entries(db, deck, "side");
  const maybe = entries(db, deck, "maybe");
  return (
    <section>
      <div class="summary">
        <b>{total(main)} in deck</b>
        <span>
          {total(arena)} arena, {total(side)} side
        </span>
        {total(main) > 0 && <PitchBar list={main} />}
      </div>
      {issues.length > 0 && (
        <details class="issues" open={issues.length <= 3}>
          <summary>
            {issues.length} to fix for {deck.format}
          </summary>
          <ul>
            {issues.map((p) => (
              <li>{p}</li>
            ))}
          </ul>
        </details>
      )}
      {[...groupByType(arena), ...groupByType(main)].map(([name, list]) => (
        <>
          <h3>
            {name} <span>{total(list)}</span>
          </h3>
          {rows(list, "main")}
        </>
      ))}
      {side.length > 0 && (
        <>
          <h3>
            Sideboard <span>{total(side)}</span>
          </h3>
          {rows(side, "side")}
        </>
      )}
      {maybe.length > 0 && (
        <>
          <h3>
            Maybe <span>{total(maybe)}</span>
          </h3>
          {rows(maybe, "maybe")}
        </>
      )}
      {!Object.keys(deck.cards).length && <p class="empty">Empty so far. Search for cards and press + to add them.</p>}
      <h3>
        <label for="decknotes">Deck notes</label>
      </h3>
      <Draft id="decknotes" rows={3} value={deck.notes ?? ""} onSave={(notes) => save({ notes: notes || undefined })} />
    </section>
  );
}

function Bars({ title, counts, names }: { title: string; counts: number[]; names: string[] }) {
  const max = Math.max(...counts, 1);
  return (
    <figure class="bars">
      <figcaption>{title}</figcaption>
      <ol>
        {counts.map((n, i) => (
          <li>
            <span class="n">{n}</span>
            <span class="bar" style={{ height: `${(n / max) * 72}px` }} />
            <span class="x">{names[i]}</span>
          </li>
        ))}
      </ol>
    </figure>
  );
}

function Balance({ deck, hero }: { deck: Deck; hero?: Card }) {
  const { db, store } = useApp();
  const list = drawable(db, deck);
  const intellect = hero?.intellect ?? 4;
  const [draws, setDraws] = useState(intellect);
  useEffect(() => setDraws(intellect), [intellect]);
  const groups = oddsGroups(list, store.notes);
  const [aKey, setA] = useState("blue");
  const [bKey, setB] = useState("");
  const [minA, setMinA] = useState(1);
  const [minB, setMinB] = useState(1);
  const [hand, setHand] = useState<Card[]>([]);
  if (!list.length) return <p class="empty">Add some cards to the main deck to see its balance and odds.</p>;

  const s = stats(list);
  const a = groups.find((g) => g.key === aKey) ?? groups[0];
  const b = groups.find((g) => g.key === bKey);
  const count = (f: (c: Card) => boolean) => total(list.filter((e) => f(e.card)));
  const both = b ? count((c) => a.has(c) && b.has(c)) : 0;
  const answer = b ? bothAtLeast(s.size, count(a.has) - both, both, count(b.has) - both, draws, minA, minB) : atLeast(s.size, count(a.has), draws, minA);
  const table = groups.filter((g) => !g.key.startsWith("card:"));
  const picker = (value: string, set: (k: string) => void, name: string, optional: boolean) => (
    <select aria-label={name} value={value} onChange={(e) => set(e.currentTarget.value)}>
      {optional && <option value="">anything</option>}
      {groups.map((g) => (
        <option value={g.key}>{g.label}</option>
      ))}
    </select>
  );
  return (
    <section class="balance">
      <div class="summary">
        <b>{s.size} in deck</b>
        <PitchBar list={list} />
      </div>
      <p>
        An average {intellect}-card hand pitches for <b>{(s.avgPitch * intellect).toFixed(1)}</b> and blocks for <b>{(s.avgBlock * intellect).toFixed(1)}</b>. Cards cost{" "}
        <b>{s.avgCost.toFixed(1)}</b> on average, and attacks have <b>{s.avgPower.toFixed(1)}</b> power.
      </p>
      <div class="charts">
        <Bars title="Cost" counts={s.cost} names={["0", "1", "2", "3", "4+"]} />
        <Bars title="Block" counts={s.block} names={["0", "1", "2", "3", "4+"]} />
      </div>
      <RunechantTotal deck={deck} />
      <h3>Odds</h3>
      <div class="ask">
        <span>Drawing</span>
        <Stepper name="cards drawn" value={draws} max={s.size} onChange={(n) => setDraws(Math.max(1, n))} />
        <span>cards, the chance of at least</span>
        <Stepper name="first minimum" value={minA} max={draws} onChange={(n) => setMinA(Math.max(1, n))} />
        {picker(a.key, setA, "First kind", false)}
        <span>and</span>
        {b && <Stepper name="second minimum" value={minB} max={draws} onChange={(n) => setMinB(Math.max(1, n))} />}
        {picker(b?.key ?? "", setB, "Second kind", true)}
        <span>is</span>
        <strong>{pct(answer)}</strong>
      </div>
      <table>
        <thead>
          <tr>
            <th>In {draws} cards</th>
            <th>Runs</th>
            <th>1+</th>
            <th>2+</th>
            <th>3+</th>
          </tr>
        </thead>
        <tbody>
          {table.map((g) => {
            const n = count(g.has);
            return (
              <tr>
                <th>{g.label}</th>
                <td>{n}</td>
                {[1, 2, 3].map((k) => (
                  <td>{pct(atLeast(s.size, n, draws, k))}</td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
      <h3>Sample hand</h3>
      <button onClick={() => setHand(shuffle(list.flatMap((e) => Array<Card>(e.n).fill(e.card))).slice(0, intellect))}>{hand.length ? "Draw another" : `Draw ${intellect}`}</button>
      <div class="hand">
        {hand.map((c, i) => (
          <Art key={`${i}${c.id}`} card={c} />
        ))}
      </div>
    </section>
  );
}

function RunechantTotal({ deck }: { deck: Deck }) {
  const { db, store, openCard } = useApp();
  const { once, repeats, sure, most } = deckRunechants(db, deck, store.notes);
  if (!once.length && !repeats.length) return null;
  const open = once.filter((l) => l.each.open);
  const row = (l: (typeof once)[number], all: string) => (
    <tr key={l.card.id}>
      <th>
        <button class="link" onClick={() => openCard(l.card.id, deck.id)}>
          {label(l.card)}
        </button>
      </th>
      <td>{l.n}</td>
      <td>
        {amount(l.each)}
        {l.yours && <span class="soft"> (yours)</span>}
      </td>
      <td>{all}</td>
    </tr>
  );
  return (
    <>
      <h3>Runechants</h3>
      <p>
        Using every card once makes <b class="big">{range(sure, most)}</b>
        {open.length > 0 && <> plus whatever {open.map((l) => label(l.card)).join(", ")} {open.length === 1 ? "makes" : "make"}</>}.
      </p>
      <table>
        <thead>
          <tr>
            <th>Card</th>
            <th>Runs</th>
            <th>Each</th>
            <th>All</th>
          </tr>
        </thead>
        <tbody>
          {once.map((l) => row(l, amount(l.each, l.n)))}
          {repeats.map((l) => row(l, "each turn"))}
        </tbody>
      </table>
      <p class="hint">
        {most > sure && "The higher number needs every “if” and “when this hits” to work out. "}
        {repeats.length > 0 && "Anything marked “each turn” is left out of the total. "}
        Read from the card text. Open a card to set your own number, such as what X usually is.
      </p>
    </>
  );
}

function Compare({ deck }: { deck: Deck }) {
  const { db, store, openCard } = useApp();
  const others = store.decks.filter((d) => d.id !== deck.id);
  const [otherId, setOther] = useState(others.some((d) => d.id === deck.parent) ? deck.parent! : "");
  const other = others.find((d) => d.id === otherId);
  const changes = other ? diff(db, other, deck) : [];
  const section = (title: string, list: typeof changes, action?: (c: (typeof changes)[number]) => { text: string; run: () => void }) =>
    list.length > 0 && (
      <>
        <h3>
          {title} <span>{list.length}</span>
        </h3>
        <ul class="lines">
          {list.map((c) => {
            const act = action?.(c);
            return (
              <CardLine key={c.card.id} card={c.card} onOpen={() => openCard(c.card.id, deck.id)} before={<span class="qty">{c.from === c.to ? c.to : `${c.from} → ${c.to}`}</span>}>
                {act && (
                  <button class="move" onClick={act.run}>
                    {act.text}
                  </button>
                )}
              </CardLine>
            );
          })}
        </ul>
      </>
    );
  return (
    <section>
      <label class="field">
        Compare with
        <select value={otherId} onChange={(e) => setOther(e.currentTarget.value)}>
          <option value="">Choose a deck</option>
          {others.map((d) => (
            <option value={d.id}>{d.name}</option>
          ))}
        </select>
      </label>
      {other && (
        <>
          <p class="hint">Counts go from {other.name} to this deck, sideboards included.</p>
          {section("Fewer here", changes.filter((c) => c.from > c.to), (c) => ({
            text: `Add ${c.from - c.to}`,
            run: () => store.putDeck(addCount(deck, c.card.id, "main", c.from - c.to)),
          }))}
          {section("More here", changes.filter((c) => c.to > c.from))}
          {section("The same", changes.filter((c) => c.to === c.from))}
        </>
      )}
      {!others.length && <p class="empty">You need a second deck to compare with. Clone this one to try a variation.</p>}
    </section>
  );
}

const pullKey = (deck: string, from: string) => `cassandra:pull:${deck}:${from}`;

/** The phone view: tap a card each time you find a copy. Progress stays on this device. */
export function PullPage({ id }: { id: string }) {
  const { db, store, toast } = useApp();
  const deck = store.state.decks[id]?.doc;
  const [from, setFrom] = useState("");
  const [by, setBy] = useState<"color" | "class" | "type">("color");
  const [hideDone, setHideDone] = useState(false);
  const [found, setFound] = useState<Record<string, number>>({});
  const storageKey = pullKey(id, from);
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    try {
      setFound(JSON.parse(localStorage.getItem(storageKey) ?? "{}"));
    } catch {
      setFound({});
    }
  }, [storageKey]);
  useWakeLock();
  if (!deck) return <Missing />;

  const base = from ? store.state.decks[from]?.doc : undefined;
  const changes = base ? diff(db, base, deck) : entries(db, deck, "main", "side").map(({ card, n }) => ({ card, from: 0, to: n }));
  const need = changes.filter((c) => c.to > c.from).map((c) => ({ card: c.card, n: c.to - c.from, key: c.card.id }));
  const out = changes.filter((c) => c.from > c.to).map((c) => ({ card: c.card, n: c.from - c.to, key: `out:${c.card.id}` }));
  const have = (x: { key: string; n: number }) => Math.min(found[x.key] ?? 0, x.n);
  const sum = (list: { n: number }[]) => list.reduce((s, x) => s + x.n, 0);
  const done = [...need, ...out].reduce((s, x) => s + have(x), 0);
  const goal = sum(need) + sum(out);
  const set = (next: Record<string, number>) => {
    setFound(next);
    localStorage.setItem(storageKey, JSON.stringify(next));
  };

  const groupName = (c: Card) => {
    if (c.role === "arena") return "Arena";
    if (by === "class") return c.classes.join(" / ");
    if (by === "type") return groupByType([{ card: c, n: 1 }])[0][0];
    return ["No color", "Red", "Yellow", "Blue", "Purple"][c.pitch ?? 0];
  };
  const order = ["Arena", "Red", "Yellow", "Blue"];
  const groups = [...Map.groupBy(need, (x) => groupName(x.card))].sort(([a], [b]) => {
    const [i, j] = [order.indexOf(a), order.indexOf(b)];
    return (i < 0 ? 9 : i) - (j < 0 ? 9 : j) || a.localeCompare(b);
  });
  const rows = (list: typeof need) =>
    list
      .filter((x) => !hideDone || have(x) < x.n)
      .map((x) => {
        const n = have(x);
        return (
          <li key={x.key}>
            <button class={`pull p${x.card.pitch ?? 0}`} aria-pressed={n === x.n} onClick={() => set({ ...found, [x.key]: n >= x.n ? 0 : n + 1 })}>
              <span class="count">{n === x.n ? "✓" : x.n - n}</span>
              <span class="name">
                {x.card.name}
                {x.card.pitch ? <span class="sr"> ({["", "red", "yellow", "blue", "purple"][x.card.pitch]})</span> : null}
              </span>
              <span class="of">
                {n} of {x.n}
              </span>
            </button>
          </li>
        );
      });
  const left = need.filter((x) => have(x) < x.n);
  const hero = deck.hero && db.byId.get(deck.hero);
  return (
    <main class="narrow pullpage">
      <a href={`#/deck/${id}`}>Back to deck</a>
      <h1>{deck.name}</h1>
      {hero && <p>{hero.name}</p>}
      <div class="progress">
        <progress max={goal || 1} value={done} aria-label="Cards found" />
        <b>
          {done} of {goal}
        </b>
      </div>
      <div class="filters">
        <select aria-label="Starting from" value={from} onChange={(e) => setFrom(e.currentTarget.value)}>
          <option value="">Build from nothing</option>
          {store.decks
            .filter((d) => d.id !== id)
            .map((d) => (
              <option value={d.id}>Swap from {d.name}</option>
            ))}
        </select>
        <select aria-label="Group by" value={by} onChange={(e) => setBy(e.currentTarget.value as typeof by)}>
          <option value="color">By color</option>
          <option value="class">By class</option>
          <option value="type">By type</option>
        </select>
        <button aria-pressed={hideDone} onClick={() => setHideDone(!hideDone)}>
          Hide found
        </button>
      </div>
      {out.length > 0 && (
        <>
          <h3>
            Take out <span>{sum(out)}</span>
          </h3>
          <ul class="pulls">{rows(out)}</ul>
          <h2 class="putin">Put in</h2>
        </>
      )}
      {groups.map(([name, list]) => {
        const shown = rows(list);
        return shown.length ? (
          <>
            <h3>
              {name} <span>{sum(list)}</span>
            </h3>
            <ul class="pulls">{shown}</ul>
          </>
        ) : null;
      })}
      {goal > 0 && done === goal && <p class="empty">Everything's found. Go shuffle up.</p>}
      {goal === 0 && <p class="empty">{base ? "These two decks use the same cards." : "This deck has no cards yet."}</p>}
      <div class="filters end">
        {left.length > 0 && (
          <button
            onClick={async () => {
              const text = left.map((x) => `${x.n - have(x)}x ${label(x.card)}`).join("\n");
              toast((await copyText(text)) ? "Copied what's missing" : "This browser blocked copying.");
            }}
          >
            Copy what's missing
          </button>
        )}
        {done > 0 &&
          (asking ? (
            <button
              class="primary"
              onClick={() => {
                set({});
                setAsking(false);
              }}
            >
              Yes, clear every tick
            </button>
          ) : (
            <button class="quiet" onClick={() => setAsking(true)}>
              Start over
            </button>
          ))}
      </div>
    </main>
  );
}

/** Keeps the phone's screen on while sorting through binders. */
function useWakeLock() {
  const lock = useRef<WakeLockSentinel | null>(null);
  useEffect(() => {
    let gone = false;
    const ask = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        lock.current = await navigator.wakeLock.request("screen");
        if (gone) void lock.current.release();
      } catch {
        /* Not supported or refused: the screen just sleeps as usual. */
      }
    };
    void ask();
    document.addEventListener("visibilitychange", ask);
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", ask);
      void lock.current?.release();
    };
  }, []);
}
