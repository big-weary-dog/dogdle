// The bot API against an in-memory KV. The things worth pinning down are that a second
// call never deals a second dog, that the guild index gets written, and that the endpoints
// are shut without the token.

import { test } from "node:test";
import assert from "node:assert/strict";

import { readFileSync } from "node:fs";
import { handleBot, botPlayerId, CARD_TRIES } from "../src/bot.js";
import { PLAYER_ID_RE } from "../src/keys.js";
import { today, rollDailyDog, isFrogDay, isPuppyDay, isFriendDay } from "../src/roll.js";
import { BACKGROUNDS, QUALITY_TIERS, FROG_PHOTOS } from "../src/content/index.js";
import { BREEDS } from "../src/breeds.js";
import { setLogSink } from "../src/log.js";

const TOKEN = "test-token-please-ignore";
// Most of these expect today's roll to be a plain dog, but any fixed id is a frog or a
// puppy on some days (a frog on 2026-12-13 failed four of them), or has a friend. So the
// test user is the first id from a fixed start whose roll today is none of those.
const plainToday = (player) => !isFrogDay(player, today()) && !isPuppyDay(player, today()) && !isFriendDay(player, today());
const USER = (() => {
  for (let n = 123456789012345678n; ; n++) {
    if (plainToday(botPlayerId(String(n)))) return String(n);
  }
})();
// And one whose dog today has a FRIEND (content/friends.js), and is otherwise plain.
const FRIENDLY = (() => {
  for (let n = 223456789012345678n; ; n++) {
    const player = botPlayerId(String(n));
    if (isFriendDay(player, today()) && !isPuppyDay(player, today())) return String(n);
  }
})();
const GUILD = "987654321098765432";

// The sandbox has no network and no Cloudflare cache; both paths are meant to degrade to
// "no photo" rather than fail, which is exactly what this exercises.
globalThis.caches ??= { default: { match: async () => null, put: async () => {} } };
globalThis.fetch = async () => {
  throw new Error("offline");
};

// Everything offline fails loudly into the log by design; collect it instead of printing.
let logged = [];
setLogSink((level, entry) => logged.push(entry));
const events = (name) => logged.filter((e) => e.event === name);

function makeKV() {
  const store = new Map();
  return {
    store,
    reads: [],
    async get(key, type) {
      this.reads.push(key);
      const entry = store.get(key);
      if (!entry) return null;
      if (type === "json") return JSON.parse(entry.value);
      // Real KV hands back a stream that has to be read or cancelled.
      if (type === "stream") return new Blob([entry.value]).stream();
      if (type === "arrayBuffer") return new Blob([entry.value]).arrayBuffer();
      return entry.value;
    },
    async put(key, value, opts = {}) {
      store.set(key, { value, metadata: opts.metadata ?? null, ttl: opts.expirationTtl ?? 0 });
    },
    async getWithMetadata(key) {
      const entry = store.get(key);
      return { value: entry ? entry.value : null, metadata: entry ? entry.metadata : null };
    },
    async delete(key) {
      store.delete(key);
    },
    async list({ prefix, limit = 1000 }) {
      const keys = [...store.keys()]
        .filter((k) => k.startsWith(prefix))
        .slice(0, limit)
        .map((name) => ({ name, metadata: store.get(name).metadata }));
      return { keys };
    },
  };
}

function call(env, path, { method = "GET", body, token = TOKEN } = {}) {
  const url = new URL(`https://dogdle.swampkat.com${path}`);
  const request = new Request(url, {
    method,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return handleBot(request, url, env);
}

const env = () => ({ STORE: makeKV(), BOT_TOKEN: TOKEN });

test("a discord player id is a valid player id everywhere else", () => {
  assert.match(botPlayerId(USER), PLAYER_ID_RE);
});

test("the bot api is shut without the token", async () => {
  const e = env();
  assert.equal((await call(e, "/api/bot/leaderboard", { token: null })).status, 401);
  assert.equal((await call(e, "/api/bot/leaderboard", { token: "wrong" })).status, 401);
  assert.equal(e.STORE.store.size, 0);
});

test("a missing secret closes the api rather than opening it", async () => {
  const res = await call({ STORE: makeKV() }, "/api/bot/leaderboard", { token: null });
  assert.equal(res.status, 503);
});

test("rolling twice deals one dog and replays it", async () => {
  const e = env();
  const first = await (await call(e, "/api/bot/roll", {
    method: "POST",
    body: { discordId: USER, guildId: GUILD, displayName: "Felfox" },
  })).json();

  assert.equal(first.replayed, false);
  assert.ok(first.image.endsWith(`/i/${botPlayerId(USER)}/${today()}.gif`));
  assert.ok(first.traits.length >= 3);
  assert.equal(typeof first.score, "number");

  const second = await (await call(e, "/api/bot/roll", {
    method: "POST",
    body: { discordId: USER, guildId: GUILD },
  })).json();

  assert.equal(second.replayed, true);
  assert.equal(second.name, first.name);
  assert.equal(second.score, first.score);
  assert.deepEqual(second.traits, first.traits);
});

test("board rows carry what a digest needs, and the public board doesn't", async () => {
  const e = env();
  await call(e, "/api/bot/roll", {
    method: "POST",
    body: { discordId: USER, guildId: GUILD, displayName: "Felfox" },
  });

  // A row written before tiers had an emoji, as today's live rows were.
  e.STORE.store.set(`guild:${GUILD}:${today()}:discord-333333333333333333`, {
    value: "",
    metadata: { player: "old", dog: "Rex", breed: "Pug", score: -12, quality: "Rough" },
  });

  const { rows } = await (await call(e, `/api/bot/leaderboard?guildId=${GUILD}`)).json();
  // Rows sort by score, and today's dog may be worse than Rex: find each row by who it is.
  const mine = rows.find((r) => r.player === "Felfox");
  assert.equal(mine.discordId, USER);
  assert.ok(mine.image.endsWith(`/i/${botPlayerId(USER)}/${today()}.gif`));
  assert.equal(rows.find((r) => r.player === "old").qualityEmoji, "😬", "old rows get a tier emoji too");

  // The website's own board is unauthenticated, so it must not hand out Discord ids.
  const { default: worker } = await import("../src/worker.js");
  const req = new Request("https://dogdle.swampkat.com/api/leaderboard");
  const web = await (await worker.fetch(req, e)).json();
  assert.equal(web.rows.length, 1);
  assert.equal(web.rows[0].discordId, undefined);
  assert.equal(web.rows[0].player, "Felfox");
});

test("a roll lands on both the global board and its guild's", async () => {
  const e = env();
  await call(e, "/api/bot/roll", {
    method: "POST",
    body: { discordId: USER, guildId: GUILD, displayName: "Felfox" },
  });

  const global = await (await call(e, "/api/bot/leaderboard")).json();
  const guild = await (await call(e, `/api/bot/leaderboard?guildId=${GUILD}`)).json();
  const other = await (await call(e, "/api/bot/leaderboard?guildId=111111111111111111")).json();

  assert.equal(global.rows.length, 1);
  assert.equal(global.rows[0].player, "Felfox");
  assert.deepEqual(guild.rows, global.rows);
  assert.deepEqual(other.rows, []);
});

test("the stored card is a GIF served by the image route", async () => {
  const e = env();
  await call(e, "/api/bot/roll", { method: "POST", body: { discordId: USER } });

  const card = e.STORE.store.get(`card:${botPlayerId(USER)}:${today()}`);
  assert.ok(card, "no card stored");
  assert.deepEqual([...card.value.slice(0, 4)], [0x47, 0x49, 0x46, 0x38]); // "GIF8"
});

test("peeking never deals a dog", async () => {
  const e = env();
  const before = await (await call(e, `/api/bot/dog?discordId=${USER}`)).json();
  assert.equal(before.pending, true);
  assert.equal(e.STORE.store.size, 0);

  await call(e, "/api/bot/roll", { method: "POST", body: { discordId: USER } });
  const after = await (await call(e, `/api/bot/dog?discordId=${USER}`)).json();
  assert.equal(after.replayed, true);
  assert.equal(typeof after.name, "string");
});

test("history lists a player's dogs newest first", async () => {
  const e = env();
  await call(e, "/api/bot/roll", { method: "POST", body: { discordId: USER } });
  e.STORE.store.set(`roll:${botPlayerId(USER)}:2026-01-01`, {
    value: "{}",
    metadata: { date: "2026-01-01", score: 3, breed: "Pug", name: "Old" },
  });

  const { rows } = await (await call(e, `/api/bot/history?discordId=${USER}`)).json();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].date, today());
  assert.equal(rows[1].name, "Old");
});

test("a test roll stays off the boards and expires on its own", async () => {
  const e = env();
  await call(e, "/api/bot/roll", {
    method: "POST",
    body: { discordId: USER, guildId: GUILD, displayName: "mock-alpha", test: true },
  });
  await call(e, "/api/bot/roll", {
    method: "POST",
    body: { discordId: "222222222222222222", guildId: GUILD, displayName: "real" },
  });

  const board = await (await call(e, `/api/bot/leaderboard?guildId=${GUILD}`)).json();
  assert.deepEqual(board.rows.map((r) => r.player), ["real"]);

  const all = await (await call(e, `/api/bot/leaderboard?guildId=${GUILD}&includeTest=1`)).json();
  assert.equal(all.rows.length, 2);
  assert.equal(all.rows.find((r) => r.player === "mock-alpha").test, true);

  // Nothing a test roll writes should outlive it.
  for (const [key, entry] of e.STORE.store) {
    if (!key.includes(botPlayerId(USER))) continue;
    assert.ok(entry.ttl > 0 && entry.ttl <= 60 * 60 * 48, `${key} has no short TTL`);
  }
});

test("a roll whose photo never resolved repairs itself, and drops its stale card", async () => {
  const e = env();
  await call(e, "/api/bot/roll", { method: "POST", body: { discordId: USER } });

  // Stand in for the real failure: Dog CEO was unreachable (or the slug was wrong) when
  // this dog was dealt, so the roll was stored with no photo and its card drawn without one.
  const key = `roll:${botPlayerId(USER)}:${today()}`;
  const stored = JSON.parse(e.STORE.store.get(key).value);
  stored.photo = null;
  // And the slug it was dealt under is the dead one, as megapwn's German Shepherd was:
  // retrying that would 404 forever, so the repair has to look the breed up again.
  stored.breedSlug = "a-slug-that-no-longer-exists";
  e.STORE.store.get(key).value = JSON.stringify(stored);
  const staleCard = e.STORE.store.get(`card:${botPlayerId(USER)}:${today()}`).value;
  assert.ok(staleCard, "no card to invalidate");

  const photoUrl = "https://images.dog.ceo/breeds/pug/repaired.jpg";
  const offline = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ status: "success", message: photoUrl }), {
      headers: { "content-type": "application/json" },
    });
  try {
    const again = await (await call(e, "/api/bot/roll", {
      method: "POST",
      body: { discordId: USER },
    })).json();
    assert.equal(again.replayed, true, "repairing must not re-deal the dog");
    assert.equal(again.name, stored.name);
  } finally {
    globalThis.fetch = offline;
  }

  const after = JSON.parse(e.STORE.store.get(key).value);
  assert.equal(after.photo, photoUrl, "photo was not written back");
  assert.notEqual(after.breedSlug, "a-slug-that-no-longer-exists", "the dead slug was kept");
  assert.equal(
    after.breedSlug,
    BREEDS.find((b) => b.name === after.breed).slug,
    "the slug should be re-resolved from the breed table"
  );
  assert.equal(after.name, stored.name, "the dog itself must be untouched");
  assert.notEqual(
    e.STORE.store.get(`card:${botPlayerId(USER)}:${today()}`).value,
    staleCard,
    "the card drawn without a photo should have been re-rendered"
  );
});

test("junk ids are rejected before anything is written", async () => {
  const e = env();
  const bad = [
    ["/api/bot/roll", { method: "POST", body: { discordId: "not-a-snowflake" } }],
    ["/api/bot/roll", { method: "POST", body: { discordId: USER, guildId: "nope" } }],
    ["/api/bot/dog?discordId=x", {}],
    ["/api/bot/leaderboard?date=yesterday", {}],
    ["/api/bot/history?discordId=", {}],
  ];

  for (const [path, opts] of bad) {
    const res = await call(e, path, opts);
    assert.equal(res.status, 400, path);
  }
  assert.equal(e.STORE.store.size, 0);
});

// The blank-embed report: every card was in KV afterwards and nothing had errored, so the
// failures were in the window between the write and Discord's first fetch, or in a card
// that never got written. These pin down both halves.

const cardOf = (e, user = USER) => e.STORE.store.get(`card:${botPlayerId(user)}:${today()}`);
const imageRequest = (e, user = USER) =>
  import("../src/worker.js").then(({ default: worker }) =>
    worker.fetch(new Request(`https://dogdle.swampkat.com/i/${botPlayerId(user)}/${today()}.gif`), e)
  );

test("a fresh roll never looks its card up before writing it", async () => {
  // A lookup of a key that doesn't exist yet is cached as a miss, and other locations can
  // go on answering 404 after the write -- exactly when Discord fetches the image.
  const e = env();
  await call(e, "/api/bot/roll", { method: "POST", body: { discordId: USER } });
  assert.ok(cardOf(e), "no card stored");
  assert.ok(!e.STORE.reads.some((k) => k.startsWith("card:")), `looked up: ${e.STORE.reads}`);
});

test("a card that can't be stored doesn't fail the roll", async () => {
  const e = env();
  const put = e.STORE.put.bind(e.STORE);
  e.STORE.put = async (key, ...rest) => {
    if (key.startsWith("card:")) throw new Error("KV PUT failed: 500");
    return put(key, ...rest);
  };
  logged = [];

  const res = await call(e, "/api/bot/roll", { method: "POST", body: { discordId: USER } });
  assert.equal(res.status, 200);
  assert.ok((await res.json()).image);
  assert.equal(events("card.store_failed").length, 1);
});

test("a board write refused for rate limiting doesn't fail the roll", async () => {
  // KV allows one write a second per key, and every call rewrites the board rows.
  const e = env();
  const put = e.STORE.put.bind(e.STORE);
  e.STORE.put = async (key, ...rest) => {
    if (key.startsWith("day:") || key.startsWith("guild:")) throw new Error("KV PUT failed: 429 Too Many Requests");
    return put(key, ...rest);
  };
  logged = [];

  const res = await call(e, "/api/bot/roll", { method: "POST", body: { discordId: USER, guildId: GUILD } });
  assert.equal(res.status, 200);
  assert.equal(events("board.write_failed").length, 2);
});

test("every roll leaves one log line saying what happened to its card", async () => {
  const e = env();
  logged = [];
  await call(e, "/api/bot/roll", { method: "POST", body: { discordId: USER } });
  await call(e, "/api/bot/roll", { method: "POST", body: { discordId: USER } });

  const rolls = events("bot.roll");
  assert.deepEqual(rolls.map((r) => [r.replayed, r.card]), [[false, "rendered"], [true, "cached"]]);
  assert.equal(rolls[0].player, botPlayerId(USER));
});

test("a Discord card missing from KV is drawn from the roll instead of a 404", async () => {
  const e = env();
  await call(e, "/api/bot/roll", { method: "POST", body: { discordId: USER } });
  e.STORE.store.delete(`card:${botPlayerId(USER)}:${today()}`);
  logged = [];

  const res = await imageRequest(e);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/gif");
  assert.deepEqual([...new Uint8Array(await res.arrayBuffer()).slice(0, 4)], [0x47, 0x49, 0x46, 0x38]);
  assert.ok(cardOf(e), "the drawn card should be stored for next time");
  assert.equal(events("card.rendered_on_read").length, 1);
});

// A card drawn without its dog: the photo was too big to decode (the mutts' 8MP photos),
// or didn't load. It says so, and is drawn again when asked -- a few times at most.
const JPEG = readFileSync(`public/frogs/${FROG_PHOTOS[0].file}`);
async function withPhotos(fn) {
  const offline = globalThis.fetch;
  globalThis.fetch = async (url) => (String(url).startsWith("https://images.dog.ceo/")
    ? new Response(JPEG, { headers: { "content-type": "image/jpeg" } })
    : offline(url));
  try {
    return await fn();
  } finally {
    globalThis.fetch = offline;
  }
}
// A rolled dog with a photo, and its card's metadata set to `meta`.
async function rolledWithCard(meta, fields = {}) {
  const e = env();
  await call(e, "/api/bot/roll", { method: "POST", body: { discordId: USER } });
  const key = `roll:${botPlayerId(USER)}:${today()}`;
  const dog = { ...JSON.parse(e.STORE.store.get(key).value), photo: "https://images.dog.ceo/breeds/mix/ella.jpg", ...fields };
  e.STORE.store.get(key).value = JSON.stringify(dog);
  cardOf(e).metadata = { date: today(), ...meta };
  logged = [];
  return e;
}
const replay = (e) => withPhotos(() => call(e, "/api/bot/roll", { method: "POST", body: { discordId: USER } }));

test("a card says whether it drew its dog's photo", async () => {
  const e = env();
  await call(e, "/api/bot/roll", { method: "POST", body: { discordId: USER } });
  assert.equal(cardOf(e).metadata.photo, "none", "offline, the dog has no photo to draw");
  assert.equal(events("card.rendered").at(-1).photo, "none", "and the log says the same");
});

test("a card stored without its photo is drawn again on the next ask, a few times at most", async () => {
  const e = await rolledWithCard({ photo: "missing", tries: "1" });
  await replay(e);
  assert.equal(events("bot.roll").at(-1).card, "rendered");
  assert.equal(cardOf(e).metadata.photo, "drawn");

  // A photo that never draws stops being retried.
  const stuck = await rolledWithCard({ photo: "missing", tries: String(CARD_TRIES) });
  await replay(stuck);
  assert.equal(events("bot.roll").at(-1).card, "cached");
});

test("a mutt card from before big photos decoded is drawn again once", async () => {
  const e = await rolledWithCard({}, { breedSlug: "mix" });
  await replay(e);
  assert.equal(events("bot.roll").at(-1).card, "rendered");
  assert.equal(cardOf(e).metadata.photo, "drawn");
  logged = [];
  await replay(e);
  assert.equal(events("bot.roll").at(-1).card, "cached", "once drawn, it says so and stays");

  // Any other card from back then is left alone.
  const other = await rolledWithCard({}, { breedSlug: "pug" });
  await replay(other);
  assert.equal(events("bot.roll").at(-1).card, "cached");
});

test("the image route draws a card stored without its photo again", async () => {
  for (const [meta, fields] of [[{ photo: "missing", tries: "1" }, {}], [{}, { breedSlug: "mix" }]]) {
    const e = await rolledWithCard(meta, fields);
    const res = await withPhotos(() => imageRequest(e));
    assert.equal(res.status, 200);
    assert.equal(events("card.rendered_on_read").length, 1, JSON.stringify(meta));
    assert.equal(cardOf(e).metadata.photo, "drawn");
  }
  // A good card from back then is served as it is.
  const e = await rolledWithCard({}, { breedSlug: "pug" });
  assert.equal((await withPhotos(() => imageRequest(e))).status, 200);
  assert.equal(events("card.rendered_on_read").length, 0);
});

test("an image with no roll behind it is a 404 no proxy may keep", async () => {
  const e = env();
  logged = [];
  const res = await imageRequest(e);
  assert.equal(res.status, 404);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(events("card.missing").length, 1);
  assert.equal(e.STORE.store.size, 0, "a miss must not write anything");
});

// ---------- the kennel: a player's collection, drawn as one image ----------

const siteRequest = (e, path) =>
  import("../src/worker.js").then(({ default: worker }) =>
    worker.fetch(new Request(`https://dogdle.swampkat.com${path}`), e)
  );

// Stored dogs on the first `days` days of August, as if the player had rolled them. Dogs,
// never frogs: a test that wants a frog adds its own.
function seedDogs(e, days, user = USER) {
  const player = botPlayerId(user);
  for (let i = 1; i <= days; i++) {
    const date = `2026-08-${String(i).padStart(2, "0")}`;
    e.STORE.store.set(`roll:${player}:${date}`, {
      value: JSON.stringify(rollDailyDog(player, date, { frog: false })),
      metadata: { date },
    });
  }
}

test("an empty kennel says so and writes nothing", async () => {
  const e = env();
  const res = await (await call(e, `/api/bot/kennel?discordId=${USER}`)).json();
  assert.deepEqual(res, { empty: true, days: 0 });
  assert.equal(e.STORE.store.size, 0);
});

test("the kennel counts what a player's dogs turned up", async () => {
  const e = env();
  seedDogs(e, 12);
  await call(e, "/api/bot/roll", { method: "POST", body: { discordId: USER, displayName: "Felfox" } });

  const k = await (await call(e, `/api/bot/kennel?discordId=${USER}`)).json();
  assert.equal(k.days, 13);
  assert.equal(k.name, "Felfox", "the name comes from the newest roll that has one");
  assert.equal(k.backgrounds.total, BACKGROUNDS.length);
  assert.equal(k.breeds.total, BREEDS.length);
  assert.equal(k.tiers.total, QUALITY_TIERS.length);
  for (const part of [k.breeds, k.backgrounds, k.traits, k.tiers]) {
    assert.ok(part.found >= 1 && part.found <= part.total);
  }
  assert.ok(k.best.score >= k.worst.score);
  assert.ok(k.rarest.length >= 1 && k.rarest.length <= 3);
  assert.equal(k.placesFound, undefined, "the image's working lists stay out of the reply");
  assert.match(k.text, /^13 dogs · total [+-]?\d+ · average [+-]?[\d.]+ · /);
  const dogs = [...e.STORE.store].filter(([k]) => k.startsWith("roll:")).map(([, v]) => JSON.parse(v.value));
  assert.equal(k.total, dogs.reduce((sum, d) => sum + d.score, 0), "the total is every dog's score");
  assert.equal(k.average, Math.round((k.total / 13) * 10) / 10);
  assert.ok(k.averageQuality.label);

  const stamp = `${today()}-13`;
  assert.ok(k.image.endsWith(`/k/${botPlayerId(USER)}/${stamp}.gif`));
  assert.ok(e.STORE.store.get(`kennel:${botPlayerId(USER)}:${stamp}`), "the album is stored");
});

test("an album is served as a GIF, and redrawn when KV hasn't got it yet", async () => {
  const e = env();
  seedDogs(e, 5);
  const { image } = await (await call(e, `/api/bot/kennel?discordId=${USER}`)).json();
  const path = new URL(image).pathname;

  const res = await siteRequest(e, path);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/gif");
  assert.deepEqual([...new Uint8Array(await res.arrayBuffer()).slice(0, 4)], [0x47, 0x49, 0x46, 0x38]);

  e.STORE.store.delete(`kennel:${botPlayerId(USER)}:2026-08-05-5`);
  logged = [];
  assert.equal((await siteRequest(e, path)).status, 200);
  assert.equal(events("kennel.rendered_on_read").length, 1);
});

test("an album stamp that isn't current is a 404 that reads no rolls", async () => {
  const e = env();
  seedDogs(e, 3);
  e.STORE.reads = [];
  const res = await siteRequest(e, `/k/${botPlayerId(USER)}/2026-08-03-2.gif`);
  assert.equal(res.status, 404);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.deepEqual(e.STORE.reads.filter((k) => k.startsWith("roll:")), []);
  assert.ok(![...e.STORE.store.keys()].some((k) => k.startsWith("kennel:")), "a miss must not write");
});

test("the album route is for Discord players only", async () => {
  const e = env();
  const res = await siteRequest(e, "/k/0b7f4a9e-1c2d-4e5f-8a9b-0c1d2e3f4a5b/2026-08-03-2.gif");
  assert.equal(res.status, 404);
});

test("the best list is the top six dogs, the worst the bottom three, and never a frog", async () => {
  const e = env();
  seedDogs(e, 20);
  const frogDate = "2026-08-21";
  const frog = rollDailyDog(botPlayerId(USER), frogDate, { frog: true });
  frog.score = -99;
  e.STORE.store.set(`roll:${botPlayerId(USER)}:${frogDate}`, { value: JSON.stringify(frog), metadata: { date: frogDate } });

  const res = await (await call(e, `/api/bot/best?discordId=${USER}`)).json();
  assert.equal(res.best.length, 6);
  assert.equal(res.worst.length, 3);
  const scores = [...res.best, ...[...res.worst].reverse()].map((d) => d.score);
  assert.deepEqual(scores, [...scores].sort((a, b) => b - a), "best descending, worst ascending");
  assert.ok(![...res.best, ...res.worst].some((d) => d.frog || d.date === frogDate));
  assert.ok(res.best[0].image.endsWith(`/i/${botPlayerId(USER)}/${res.best[0].date}.gif`));
  assert.ok(res.link.endsWith(`/kennel/${botPlayerId(USER)}`));

  const kennel = await (await call(e, `/api/bot/kennel?discordId=${USER}`)).json();
  assert.notEqual(kennel.worst.date, frogDate, "a frog is never the kennel's worst dog either");
  assert.equal(kennel.frogs, 1);
  assert.equal(kennel.average, Math.round((kennel.total / 20) * 10) / 10 || 0, "a frog stays out of the average too");
});

test("a dog with a friend says so: in the roll, on the board, and on its card", async () => {
  const e = env();
  const plain = await (await call(e, "/api/bot/roll", { method: "POST", body: { discordId: USER, guildId: GUILD } })).json();
  assert.equal(plain.friend, undefined);

  const res = await (await call(e, "/api/bot/roll", { method: "POST", body: { discordId: FRIENDLY, guildId: GUILD } })).json();
  const stored = JSON.parse(e.STORE.store.get(`roll:${botPlayerId(FRIENDLY)}:${today()}`).value);
  assert.ok(stored.friend.sprite.length, "the stored dog keeps its friend, sprite and all");
  assert.equal(res.friend.name, stored.friend.name);
  assert.equal(res.friend.species, stored.friend.species);
  assert.equal(res.friend.label, `${stored.friend.shiny ? "Shiny " : ""}${stored.friend.name} the ${stored.friend.species}`);
  assert.deepEqual(res.friend.traits, stored.friend.traits);
  assert.equal(res.friend.total, res.friend.value + res.friend.traits.reduce((s, t) => s + t.value, 0));
  // The score is the dog's and the friend's together.
  assert.equal(res.score, res.background.value + res.traits.reduce((s, t) => s + t.value, 0) +
    stored.breedValue + res.friend.total);
  assert.equal(res.sprite, undefined);

  const { rows } = await (await call(e, `/api/bot/leaderboard?guildId=${GUILD}`)).json();
  assert.deepEqual(rows.map((r) => Boolean(r.friend)).sort(), [false, true]);
  assert.equal(e.STORE.store.get(`roll:${botPlayerId(FRIENDLY)}:${today()}`).metadata.friend, true);

  // Replayed, never re-dealt: the same friend the second time.
  const again = await (await call(e, "/api/bot/roll", { method: "POST", body: { discordId: FRIENDLY, guildId: GUILD } })).json();
  assert.deepEqual(again.friend, res.friend);
});

test("a roll links to the player's album page", async () => {
  const e = env();
  const dog = await (await call(e, "/api/bot/roll", { method: "POST", body: { discordId: USER } })).json();
  assert.equal(dog.kennel, `https://dogdle.swampkat.com/kennel/${botPlayerId(USER)}`);
});

test("the album page's data has every dog and hides places not found", async () => {
  const e = env();
  seedDogs(e, 9);
  const res = await siteRequest(e, `/api/kennel?player=${botPlayerId(USER)}`);
  assert.equal(res.status, 200);
  const k = await res.json();
  assert.equal(k.dogs.length, 9);
  assert.equal(k.dogs[0].date, "2026-08-09", "newest first");
  assert.ok(k.dogs[0].image.endsWith(`/i/${botPlayerId(USER)}/2026-08-09.gif`));
  assert.equal(k.places.length, BACKGROUNDS.length);
  assert.equal(k.places.filter((p) => p.found).length, k.backgrounds.found);
  assert.ok(k.places.filter((p) => !p.found).every((p) => !p.name && !p.emoji));
  assert.equal(k.calendar.length, 9);
});

test("the album page only exists for Discord players", async () => {
  const e = { ...env(), ASSETS: { fetch: async (req) => new Response(new URL(req.url).pathname) } };
  const web = await siteRequest(e, "/api/kennel?player=0b7f4a9e-1c2d-4e5f-8a9b-0c1d2e3f4a5b");
  assert.equal(web.status, 404, "a web player's id is their roll key; it never goes in a link");

  const page = await siteRequest(e, `/kennel/${botPlayerId(USER)}`);
  assert.equal(await page.text(), "/kennel", "served from the static page, untouched while it's empty");
});

test("an album page link unfurls with the player's name and album", async () => {
  const page = "<html><head><title>Kennel · Dogdle</title></head><body></body></html>";
  const e = { ...env(), ASSETS: { fetch: async () => new Response(page) } };
  seedDogs(e, 4);
  const key = `roll:${botPlayerId(USER)}:2026-08-04`;
  const newest = JSON.parse(e.STORE.store.get(key).value);
  e.STORE.store.set(key, { value: JSON.stringify({ ...newest, player: 'megapwn <b>"x"</b>' }), metadata: {} });

  const html = await (await siteRequest(e, `/kennel/${botPlayerId(USER)}`)).text();
  assert.match(html, /<title>megapwn &lt;b&gt;&quot;x&quot;&lt;\/b&gt;&#39;s Kennel · Dogdle<\/title>/, "named, and escaped");
  assert.ok(html.includes(`<meta property="og:image" content="https://dogdle.swampkat.com/k/${botPlayerId(USER)}/2026-08-04-4.gif" />`));
  assert.ok(html.includes("4 dogs rolled on Dogdle."));
  assert.ok(!html.includes("<b>"), "a name never becomes markup");
});
