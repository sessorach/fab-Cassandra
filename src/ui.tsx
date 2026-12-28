import { type ComponentChildren, createContext } from "preact";
import { useContext, useEffect, useRef, useState } from "preact/hooks";
import { type Card, type CardDb, imageUrl, pitchName } from "./cards";
import type { Store } from "./store";

export interface Ctx {
  db: CardDb;
  store: Store;
  openCard: (id: string, deckId?: string) => void;
  toast: (message: string) => void;
}
export const AppContext = createContext<Ctx>(null as never);
export const useApp = () => useContext(AppContext);

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ComponentChildren }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} aria-label={title} onClose={onClose} onClick={(e) => e.target === ref.current && ref.current?.close()}>
      <div class="sheet">
        <header>
          <h2>{title}</h2>
          <button class="quiet" onClick={() => ref.current?.close()}>
            Close
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

export function Art({ card, eager }: { card: Card; eager?: boolean }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [card.id]);
  if (failed)
    return (
      <div class={`art missing p${card.pitch ?? 0}`}>
        <b>{card.name}</b>
        <span>{card.typeText}</span>
      </div>
    );
  return <img class="art" src={imageUrl(card)} alt={card.name} loading={eager ? "eager" : "lazy"} onError={() => setFailed(true)} />;
}

export function Stepper({ value, onChange, name, max = 99 }: { value: number; onChange: (n: number) => void; name: string; max?: number }) {
  return (
    <span class="stepper">
      <button aria-label={`Fewer: ${name}`} disabled={value <= 0} onClick={() => onChange(value - 1)}>
        −
      </button>
      <output aria-label={name}>{value}</output>
      <button aria-label={`More: ${name}`} disabled={value >= max} onClick={() => onChange(value + 1)}>
        +
      </button>
    </span>
  );
}

const val = (n: number | undefined, special?: string) => special ?? (n === undefined ? "–" : String(n));

export function CardStats({ card }: { card: Card }) {
  if (card.role === "hero")
    return (
      <span class="nums">
        {card.life} life, {card.intellect} intellect
      </span>
    );
  return (
    <span class="nums">
      <span title="Cost">
        <i>cost</i>
        {val(card.cost, card.special?.cost)}
      </span>
      <span title="Power">
        <i>pow</i>
        {val(card.power, card.special?.power)}
      </span>
      <span title="Block">
        <i>blk</i>
        {val(card.block, card.special?.block)}
      </span>
    </span>
  );
}

/** One card in a list: pitch stripe, name, numbers and your tags. */
export function CardLine({ card, onOpen, children, before }: { card: Card; onOpen: () => void; children?: ComponentChildren; before?: ComponentChildren }) {
  const { store } = useApp();
  const note = store.notes[card.id];
  return (
    <li class={`line p${card.pitch ?? 0}`}>
      {before}
      <button class="who" onClick={onOpen}>
        <span class="name">
          {card.name}
          {card.pitch ? <span class="sr"> ({pitchName(card)})</span> : null}
        </span>
        <span class="meta">
          <CardStats card={card} />
          {note?.tags.map((t) => (
            <span class="tag">{t}</span>
          ))}
          {note?.note ? <span class="hasnote">{note.note}</span> : null}
        </span>
      </button>
      {children}
    </li>
  );
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * A text box that keeps what you're typing to itself until you leave it, so a
 * sync finishing in the background can't overwrite half a sentence.
 */
export function Draft({ value, onSave, rows, ...rest }: { value: string; onSave: (v: string) => void; rows?: number; id?: string; class?: string; "aria-label"?: string }) {
  const [draft, setDraft] = useState<string>();
  const latest = useRef({ draft, value, onSave });
  latest.current = { draft, value, onSave };
  const commit = () => {
    const { draft: d, value: v, onSave: save } = latest.current;
    if (d !== undefined && d.trim() !== v) save(d.trim());
    latest.current.draft = undefined;
    setDraft(undefined);
  };
  useEffect(() => commit, []);
  const props = { ...rest, value: draft ?? value, onInput: (e: { currentTarget: { value: string } }) => setDraft(e.currentTarget.value), onBlur: commit };
  return rows ? <textarea rows={rows} {...props} /> : <input {...props} />;
}
