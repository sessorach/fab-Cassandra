import { render } from "preact";
import { App } from "./app";
import { CardDb } from "./cards";
import { Store } from "./store";
import "./style.css";

const root = document.getElementById("app")!;

async function start() {
  const res = await fetch("cards.json");
  if (!res.ok) throw new Error(`cards.json: ${res.status}`);
  const db = new CardDb(await res.json());
  const store = new Store(localStorage);
  window.addEventListener("storage", () => store.reload());
  document.addEventListener("visibilitychange", () => {
    // Coming back picks up other devices' changes; leaving saves this one's.
    if (document.visibilityState === "visible" || (store.unsaved && store.token)) void store.sync();
  });
  root.replaceChildren();
  render(<App db={db} store={store} />, root);
  void store.sync();
  if (import.meta.env.PROD) void navigator.serviceWorker?.register("sw.js");
}

start().catch((e) => {
  root.textContent = `The card list didn't load (${e.message}). Reload to try again.`;
});
