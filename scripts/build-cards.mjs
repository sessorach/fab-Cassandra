// Shrinks the 11 MB @flesh-and-blood/cards dataset (published by Fabrary) to
// the fields the app uses, and writes public/cards.json.
import { mkdirSync, writeFileSync } from "node:fs";
import { cards } from "@flesh-and-blood/cards";
import { getCanAddToDeck, getCardRole } from "@flesh-and-blood/types";

const FORMATS = ["Classic Constructed", "Silver Age", "Blitz", "Living Legend", "Golden Age", "Ultimate Pit Fight", "Draft", "Sealed", "Open"];
const mask = (list) => FORMATS.reduce((m, f, i) => (list.includes(f) ? m | (1 << i) : m), 0);

const pools = [];
const poolIndex = new Map();
const internPools = (list) => {
  const key = [...list].sort().join("|");
  if (!poolIndex.has(key)) {
    poolIndex.set(key, pools.length);
    pools.push([...list].sort());
  }
  return poolIndex.get(key);
};

const out = [];
for (const c of cards) {
  const isHero = c.types.includes("Hero") && !c.isCardBack;
  if (!isHero && !getCanAddToDeck(c)) continue;
  const role = isHero ? "hero" : getCardRole(c) === "Inventory" ? "arena" : "deck";
  const banned = c.bannedFormats ?? [];
  const special = { cost: c.specialCost, power: c.specialPower, block: c.specialDefense };
  out.push({
    id: c.cardIdentifier,
    name: c.name,
    role,
    pitch: c.pitch,
    cost: c.cost,
    power: c.power,
    block: c.defense,
    life: c.life,
    intellect: c.intellect,
    special: Object.values(special).some((v) => v !== undefined) ? special : undefined,
    types: c.types,
    subtypes: c.subtypes.length ? c.subtypes : undefined,
    classes: c.classes,
    typeText: c.typeText,
    text: c.functionalText || undefined,
    keywords: c.keywords?.length ? c.keywords : undefined,
    nicknames: c.nicknames,
    img: c.defaultImage,
    codes: c.setIdentifiers,
    rarity: c.rarity,
    legal: mask(c.legalFormats.filter((f) => !banned.includes(f))),
    restricted: c.restrictedFormats?.length ? mask(c.restrictedFormats) : undefined,
    pools: internPools(c.legalHeroPools),
    pool: c.heroPool,
  });
}

// Fail loudly rather than publish an app with a hollow card list.
if (out.length < 5000 || !out.some((c) => c.role === "hero")) {
  throw new Error(`Card data looks wrong: only ${out.length} cards`);
}
mkdirSync("public", { recursive: true });
writeFileSync("public/cards.json", JSON.stringify({ formats: FORMATS, pools, cards: out }));
console.log(`cards.json: ${out.length} cards`);
