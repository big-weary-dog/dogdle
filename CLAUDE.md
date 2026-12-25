# Working on Dogdle

A once-a-day dog slot machine: one Cloudflare Worker with KV, live at
https://dogdle.swampkat.com. `docs/how-it-works.md` explains *why* things are the way they are; this
file is the short version of how to work here without breaking anything.

## Commands

```bash
npm test          # the whole suite, ~5s. Run it before every commit.
npm run balance   # where the average dog sits, tier spread, and what to nudge if it drifted
npm run sheet -- out.png beach,volcano   # contact sheet of backgrounds (omit keys for all; `seasonal` for holidays)
npm run card -- alice,bob 2026-09-22     # render Discord cards offline -> card-<player>.gif (--frog, --friend to force one)
npm run friends                          # contact sheet of every FRIEND species, plain and shiny -> friends.png
npm run kennel -- alice 40               # render a 40-day kennel album -> kennel-<player>.gif
npm run bake      # re-record test/golden.json and test/content-inventory.json
npm run atlas     # rebuild src/generated/atlas.js after adding an emoji (needs Chromium)
npm run dev       # wrangler dev with local KV
```

Previews land in the working directory and are gitignored. Look at PNGs and GIFs with
the Read tool; don't guess at how a visual looks from its data.

## Map

| Where | What |
|---|---|
| `src/content/` | Everything a player sees: `traits/<category>.js`, `backgrounds.js`, `names.js`, `tiers.js`, and `frogs.js` (the ~1-in-40 intruders, with their own traits). `index.js` is the barrel. |
| `src/content/friends.js` | Dogdle Friends (TM): the 1-in-20 creature at a dog's feet. Species (pixel sprites), names, and its own small trait pool. `public/friend.js` draws it, for the page and the card. |
| `src/content/seasons/` | Holidays: one file each with its dates, window, traits and places; `calendar.js` does the dates. `seasonal()` in `src/roll.js` deals them, boosted, around the day. |
| `src/roll.js` | The deterministic generator. `hash(player:date)` seeds the PRNG. |
| `src/breeds.js` | Breed table, Dog CEO slugs, rarity weights and values. |
| `src/worker.js` | Web routes. `src/bot.js` is the Discord bot API (`/api/bot/*`). |
| `src/kennel.js` | A player's collection (`/api/bot/kennel`) and its album image. |
| `src/keys.js` | KV key layout and leaderboard rows, shared by web and bot. |
| `src/litter.js` | Puppy Day: picks a puppy's parents (your last dog × someone's dog from yesterday's board) and keeps `litter:` records for kennels. `rollPuppy` in `src/roll.js` deals it. |
| `src/exes.js` | Ex-friends: yesterday's FRIEND leaves its dog for someone else's today, and `ex:` records tell whoever was left. |
| `src/progress.js` | The board's progress % per player: `seen:<player>` records, updated on each roll, backfilled on first board view. Shares the kennel's denominators. |
| `src/accounts.js` | Web accounts (`/api/account*`): public username + emoji PIN over a private player id, `playsAs`, and Discord linking. |
| `src/images.js` | Where rendered cards and albums live: R2 (`IMAGES`, bucket `dogdle-images`), KV as the fallback. |
| `src/photo.js` | Dog CEO lookup, frog photo pick, photo bytes, `backfillPhoto` repair. |
| `src/card.js` + `raster.js` + `draw.js` | Headless GIF card renderer (no canvas in Workers). |
| `public/effects.js` | **Shared** effect engine: the web page *and* the card both run it. |
| `public/app.js` | The web game. `public/dev.html` is `/dev`, unlimited rerolls. |
| `public/account.js` | Sign-up / sign-in / Sync-with-Discord screens and the account bar. `pin-emoji.js` is the keypad, shared with the Worker: never reorder it. |
| `public/kennel.html` + `kennel-page.js` | `/kennel/<discord-id or username>`, a player's public album, from `/api/kennel`. |
| `src/mega.js`, `public/mega.html` + `mega-page.js` | `/kennels`, the mega-kennel: every dog ever, from the `day:` index via `/api/kennels`. Web player ids never leave it. |
| `scripts/` | The npm scripts above. `scripts/lib/` is shared helpers. |
| `test/` | `node:test`, no dependencies. `golden.json` and `content-inventory.json` are snapshots. |
| `src/generated/atlas.js` | Baked glyphs and emoji. Built, committed, never hand-edited. |

## Branches and deploys

- The default branch is `claude/swampkat-online-game-wuc3kt`, and **every push to it
  deploys to production** (`deploy.yml`: tests, then wrangler). Work on your own branch
  and open a PR into it; `test.yml` runs the suite on every PR.
- Before opening or merging a PR, merge the latest default branch in and run `npm test`
  again. Other agents are merging too, and the balance test is only meaningful against
  everyone's content combined.

## Hard rules

1. **Never delete a trait.** Mark it `obsolete: true`: it stays resolvable for dogs that
   already carry it but never spawns again. Backgrounds have no `obsolete` flag yet, so
   retiring one means adding that filter to `src/roll.js` first.
2. **Rolls are immutable.** Nothing may re-deal a stored dog. Anything that changes what
   `rollDailyDog` returns for a given seed changes *future* dogs only, and will show up
   in `test/golden.json` — read that diff before re-baking.
3. **Keep the average dog at 0.** The test fails outside ±0.5. Frogs are excluded from the
   average on purpose, and frog traits never balance dogs. Friends balance themselves:
   friend species and friend traits each sum to exactly 0, and a test holds them there. Correct drift by moving
   traits **one point each across many distinct, ungrouped traits** — never by piling
   the correction onto a few. `npm run balance` lists candidates. Backgrounds and breeds
   are the lopsided jackpots; traits are the balancer.
4. **A `group` must be inherently exclusive** (a dog has one build, one job), never just a
   shared theme. A group of one fails the tests.
5. **New emoji → `npm run atlas`.** The test suite names any emoji missing from the atlas.
6. **Backgrounds frame the dog.** The photo covers roughly x 0.2–0.8, y 0.15–0.77; put
   interest at the edges, the top and the ground. Check with `npm run sheet`.
7. **`public/effects.js` changes both renderers.** Check the web page (`/dev`) and a card
   (`npm run card`) after touching it.
8. **Never log, echo or commit `BOT_TOKEN`.** It lives in the `DOGDLE_BOT_TOKEN` repo
   secret and is synced by `deploy.yml`.
9. **`/img` stays locked to `images.dog.ceo`.** It must never become a general proxy.
   Likewise a web player's private id never goes in anything public: use the username
   (`/u/<username>/`, `/kennel/<username>`) or leave the dog unlinked.
10. Don't add Playwright (or any browser) to `package.json`; `npm run atlas` installs it
    unsaved. Don't create speculative idea/backlog docs.

## After changing content

1. `npm test`. A golden or inventory failure after an *intended* change → `npm run bake`,
   then read the diff it made: it should show exactly what you meant to change.
2. `npm run balance` if values, groups or pools changed. A season balances on its own:
   its traits should sum to the aim the report prints, and its places average about +0.9.
   New traits skew generous: aim a batch's values to sum to about `−0.3 × count` so
   the correction stays small.
3. `npm run atlas` if you used a new emoji.
4. Update the counts in `docs/how-it-works.md` (traits, groups, backgrounds) if they moved.

## Working in parallel

Several agents can work at once if each stays in a lane. Lanes are by file ownership:

| Lane | Owns | Touches shared files? |
|---|---|---|
| Traits | `src/content/traits/*.js` | Snapshots, maybe atlas |
| Backgrounds | `src/content/backgrounds.js` | Snapshots, maybe atlas |
| Names / tiers | `src/content/names.js`, `tiers.js` | Snapshots |
| Frogs | `src/content/frogs.js`, `public/frogs/` | Snapshots, maybe atlas |
| Friends | `src/content/friends.js`, `public/friend.js`, `scripts/friends.mjs` | Snapshots, maybe atlas |
| Seasons | `src/content/seasons/*.js` (one lane per file) | Snapshots, maybe atlas |
| Discord bot API | `src/bot.js`, `src/kennel.js`, `docs/discord-bot-prompt.md`, `test/bot.test.js` | `src/keys.js` if rows change |
| Web UI | `public/app.js`, `public/index.html`, `public/dev.*`, `public/kennel*`, `public/mega*`, `public/account.js`, `src/mega.js`, `src/accounts.js` | `src/bot.js` for `/api/bot/link` |
| Card renderer | `src/card.js`, `src/draw.js`, `src/raster.js` | — |
| Effects engine | `public/effects.js`, `test/effects.test.js` | Affects web *and* card |
| Ops / CI | `.github/workflows/`, `wrangler.toml` | — |

**Conflict hotspots — regenerate, never hand-merge:**

- `test/golden.json`, `test/content-inventory.json`: take either side, then `npm run bake`.
- `src/generated/atlas.js`: take either side, then `npm run atlas`.
- `docs/how-it-works.md` counts: recount from the code after merging.

**Balance is global.** Two content PRs can each pass alone and fail together. Whoever
merges second rebalances (rule 3) as part of their merge. Two content lanes at once is
fine; don't run two *balance corrections* at once.

## Environment gotchas

- **No egress** to dog.ceo, Cloudflare or swampkat.com from cloud sessions. Tests stub
  `fetch`. For anything live, use the manual GitHub Actions workflows: `bot-smoke.yml`
  (hits the prod bot API with test users), `kv-peek.yml` (read-only KV dump),
  `photo-audit.yml` (find/repair rolls missing photos), `meld.yml` (plan, then fold
  anonymous web players into Discord players; `src/meld.js`), `card-audit.yml` (recent Discord
  cards end to end, plus Worker error counts), `verify-breeds.yml` (weekly slug check),
  `frog-photos.yml` (openly licensed frog photos from Commons onto a scratch branch),
  `r2-setup.yml` (creates the images bucket and its expiry rules; safe to re-run),
  `worker-logs.yml` (Workers Logs: image requests, bot rolls, warnings and errors).
  Report blocked hosts rather than trying to route around them.
- **Log through `src/log.js`**, not bare `console.*`: one JSON object per event, which is
  what makes Workers Logs filterable. A failure you handle quietly still gets a `warn`.
- `pkill -f <pattern>` matches its own shell when the pattern is in the command line and
  kills it. Run it on its own, or use a PID.
- Inside `node -e '...'`, an apostrophe in a comment or string ends the script silently.
  Write a file instead.
- A script that applies several edits should check every target exists **before** writing
  any of them, so a missed match aborts cleanly instead of half-applying.
