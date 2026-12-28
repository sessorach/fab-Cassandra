# Cassandra

Stephen's Flesh and Blood deck builder: search cards by your own tags and notes, clone and compare decks, check balance and draw odds, and pull the cards in paper from a phone checklist.

- **Decks and tags** are saved in `data/` in this repo, one JSON file per deck plus `data/tags.json`. The app writes them through the GitHub API with a token you paste once per device, on its Saving page. Without a token it can read them (if the repo is public) but keeps edits on that device.
- **Card data** comes from [`@flesh-and-blood/cards`](https://www.npmjs.com/package/@flesh-and-blood/cards), which Fabrary publishes. The site rebuilds with the newest version every Monday, and stops short of publishing if the tests fail.
- **Card images** load from Fabrary.

## Running it

```
npm install
npm run dev     # local site
npm test
npm run build   # into dist/
```

`.github/workflows/site.yml` publishes `main` to GitHub Pages. Saving a deck doesn't trigger a rebuild.

Flesh and Blood and its card text and art belong to Legend Story Studios. This is an unofficial personal tool.
