import { useEffect, useRef, useState } from "preact/hooks";
import type { CardDb } from "./cards";
import { CardDialog, CardsPage } from "./cardviews";
import { DeckPage, DecksPage, PullPage } from "./deckpages";
import { type Store, useStore } from "./store";
import { AppContext, useApp } from "./ui";

const route = () => location.hash.replace(/^#\/?/, "").split("/");

export function App({ db, store }: { db: CardDb; store: Store }) {
  useStore(store);
  const [[page, id], setRoute] = useState(route);
  const [card, setCard] = useState<{ id: string; deckId?: string }>();
  const [message, setMessage] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    const on = () => {
      setRoute(route());
      setCard(undefined);
      scrollTo(0, 0);
    };
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  const toast = (m: string) => {
    setMessage(m);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setMessage(""), 3500);
  };
  return (
    <AppContext.Provider value={{ db, store, toast, openCard: (id, deckId) => setCard({ id, deckId }) }}>
      <nav class="top" aria-label="Main">
        <a href="#/" aria-current={!page || page === "deck" || page === "pull" ? "page" : undefined}>
          Decks
        </a>
        <a href="#/cards" aria-current={page === "cards" ? "page" : undefined}>
          Cards
        </a>
        <a href="#/saving" aria-current={page === "saving" ? "page" : undefined}>
          Saving
        </a>
        <SaveStatus />
      </nav>
      {page === "deck" ? <DeckPage key={id} id={id} /> : page === "pull" ? <PullPage key={id} id={id} /> : page === "cards" ? <CardsPage /> : page === "saving" ? <SavingPage /> : <DecksPage />}
      {card && <CardDialog key={card.id} {...card} onClose={() => setCard(undefined)} />}
      <div class="toast" role="status">
        {message && <span>{message}</span>}
      </div>
    </AppContext.Provider>
  );
}

function SaveStatus() {
  const { store } = useApp();
  const { status, unsaved } = store;
  if (status.kind === "saving") return <span class="status">Syncing…</span>;
  if (status.kind === "error" && store.token)
    return (
      <a class="status bad" href="#/saving">
        Not saved: see why
      </a>
    );
  if (!store.token)
    return unsaved ? (
      <a class="status bad" href="#/saving">
        Only on this device
      </a>
    ) : null;
  return unsaved ? (
    <button class="status" onClick={() => void store.sync()}>
      Save now
    </button>
  ) : (
    <span class="status">Saved</span>
  );
}

function SavingPage() {
  const { store } = useApp();
  const [token, setToken] = useState(store.token);
  const [target, setTarget] = useState(store.target);
  const field = (key: keyof typeof target, name: string) => (
    <label class="field">
      {name}
      <input value={target[key]} onInput={(e) => setTarget({ ...target, [key]: e.currentTarget.value.trim() })} autocapitalize="off" spellcheck={false} />
    </label>
  );
  const { status } = store;
  return (
    <main class="narrow">
      <h1>Saving</h1>
      <p>
        Decks and tags are saved as files in{" "}
        <a href={`https://github.com/${store.target.owner}/${store.target.repo}/tree/${store.target.branch}/${store.target.dir}`}>
          {store.target.owner}/{store.target.repo}
        </a>
        . If that repo is public, anyone can read them.
      </p>
      {status.kind === "error" && <p class="warn">{status.message}</p>}
      {status.kind === "idle" && status.at && (
        <p>
          Last synced at {new Date(status.at).toLocaleTimeString()}. {store.unsaved ? `${store.unsaved} not saved to the repo yet.` : "Everything is saved."}
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          store.target = target;
          store.token = token.trim();
          void store.sync();
        }}
      >
        <label class="field">
          GitHub token for this device
          <input type="password" value={token} onInput={(e) => setToken(e.currentTarget.value)} autocomplete="off" />
        </label>
        <details open={!store.token}>
          <summary>How to make a token</summary>
          <ol>
            <li>
              Open <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">GitHub's new token page</a>.
            </li>
            <li>Under Repository access, choose “Only select repositories” and pick {store.target.repo}.</li>
            <li>Under Permissions, add Contents and set it to Read and write.</li>
            <li>Generate it, then paste it above. Do this once on each device.</li>
          </ol>
          <p>The token is kept in this browser and only ever sent to GitHub.</p>
        </details>
        <details>
          <summary>Save somewhere else</summary>
          <p>To keep decks private, make a private repo with a README, give the token access to it, and enter it here on every device.</p>
          {field("owner", "Owner")}
          {field("repo", "Repo")}
          {field("branch", "Branch")}
          {field("dir", "Folder")}
        </details>
        <button class="primary" disabled={status.kind === "saving"}>
          {status.kind === "saving" ? "Syncing…" : "Save and sync"}
        </button>
      </form>
    </main>
  );
}
