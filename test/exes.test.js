// Ex-friends: a FRIEND off yesterday's board turning up on someone else's dog. What
// matters: it's the same friend, it counts toward the score, it can't be in two places or
// pile up, whoever was left is told and keeps their dog, and nobody's private id shows.

import { test } from "node:test";
import assert from "node:assert/strict";

import worker from "../src/worker.js";
import { handleBot, botPlayerId } from "../src/bot.js";
import { rollDailyDog, rollPuppy, isFrogDay, isFriendDay, isPuppyDay, today } from "../src/roll.js";
import { dealDog } from "../src/litter.js";
import { exFor, exKey, recordEx, isLeaving, isPoachDay, LEAVES_CHANCE, POACH_CHANCE } from "../src/exes.js";
import { rollKey, dayKey, boardRow, yesterday } from "../src/keys.js";
import { FRIEND_CHANCE } from "../src/content/index.js";
import { friendTotal, friendLabel, friendRows, exLine, leftLine } from "../public/friend.js";
import { composeCard } from "../src/card.js";
import { setLogSink } from "../src/log.js";

setLogSink(() => {});
globalThis.caches ??= { default: { match: async () => null, put: async () => {} } };
globalThis.fetch = async () => { throw new Error("offline"); };

const ORIGIN = "https://dogdle.swampkat.com";
const TOKEN = "test-token-please-ignore";

function makeKV() {
  const store = new Map();
  return {
    store,
    async get(key, type) {
      const entry = store.get(key);
      if (!entry) return null;
      return type === "json" ? JSON.parse(entry.value) : entry.value;
    },
    async put(key, value, opts = {}) { store.set(key, { value, metadata: opts.metadata ?? null, ttl: opts.expirationTtl }); },
    async getWithMetadata(key) {
      const entry = store.get(key);
      return { value: entry?.value ?? null, metadata: entry?.metadata ?? null };
    },
    async delete(key) { store.delete(key); },
    async list({ prefix }) {
      const keys = [...store.keys()].filter((k) => k.startsWith(prefix)).sort()
        .map((name) => ({ name, metadata: store.get(name).metadata }));
      return { keys, list_complete: true };
    },
  };
}
const env = () => ({ STORE: makeKV(), BOT_TOKEN: TOKEN });
const site = async (e, path) => (await worker.fetch(new Request(`${ORIGIN}${path}`), e)).json();
const bot = async (e, path, body) => {
  const url = new URL(`${ORIGIN}${path}`);
  return (await handleBot(new Request(url, {
    method: body ? "POST" : "GET",
    headers: { authorization: `Bearer ${TOKEN}` },
    body: body ? JSON.stringify(body) : undefined,
  }), url, e)).json();
};

const find = (make, pred) => {
  for (let i = 0; ; i++) if (pred(make(i))) return make(i);
};
const web = (tag) => (i) => `${tag}-web-${String(i).padStart(5, "0")}`;
const date = today();
const day = yesterday(date);
// Someone friends leave for today, on an otherwise plain day.
const poacher = (tag, d = date) => find(web(tag), (id) => isPoachDay(id, d) && !isPuppyDay(id, d));
const leaver = (tag, d = day) => find(web(tag), (id) => isLeaving(id, d));

function seed(e, player, on, name, extra = {}) {
  const dog = { ...rollDailyDog(player, on, { frog: false, friend: true }), player: name, ...extra };
  e.STORE.store.set(rollKey(player, on), { value: JSON.stringify(dog), metadata: { date: on } });
  e.STORE.store.set(dayKey(on, player), { value: "", metadata: boardRow(name, dog) });
  return dog;
}

test("yesterday's friend turns up on someone else's dog, the same friend, and scores", async () => {
  const e = env();
  const kevin = leaver("kevin"), me = poacher("me");
  const theirs = seed(e, kevin, day, "Kevin");
  const before = e.STORE.store.get(rollKey(kevin, day)).value;

  const dog = await site(e, `/api/roll?player=${me}&name=Zoe`);
  const { ex, ...friend } = dog.friend;
  assert.deepEqual(friend, theirs.friend);
  assert.deepEqual(ex, { owner: "Kevin", dog: theirs.name, breed: theirs.breed });

  // The dog itself is the one it always was, plus the friend.
  const alone = rollDailyDog(me, date);
  assert.equal(alone.friend, undefined);
  assert.deepEqual([dog.name, dog.breed, dog.modifiers], [alone.name, alone.breed, alone.modifiers]);
  assert.equal(dog.score, alone.score + friendTotal(friend));
  assert.equal(e.STORE.store.get(dayKey(date, me)).metadata.ex, true);
  assert.equal(e.STORE.store.get(rollKey(kevin, day)).value, before, "yesterday's dog was touched");

  // Kevin hears about it, before the lever and after, and it's never stored on a dog.
  const left = { friend: friendLabel(friend), owner: "Zoe", dog: dog.name, breed: dog.breed };
  const peek = await site(e, `/api/roll?player=${kevin}&peek=1`);
  assert.deepEqual(peek, { left, pending: true });
  assert.deepEqual((await site(e, `/api/roll?player=${kevin}&name=Kevin`)).left, left);
  assert.deepEqual((await site(e, `/api/roll?player=${kevin}&name=Kevin`)).left, left, "and on a replay");
  assert.equal(JSON.parse(e.STORE.store.get(rollKey(kevin, date)).value).left, undefined);
  assert.ok(e.STORE.store.get(exKey(day, kevin)).ttl > 86400, "the record cleans itself up");

  // No private ids, either way round.
  assert.ok(!JSON.stringify(dog).includes(kevin));
  assert.ok(!JSON.stringify(peek).includes(me));
  assert.equal((await site(e, `/api/roll?player=${me}&name=Zoe`)).score, dog.score, "replayed, not re-dealt");
});

test("a friend leaves for one person only", async () => {
  const e = env();
  seed(e, leaver("kevin"), day, "Kevin");
  const first = await site(e, `/api/roll?player=${poacher("first")}&name=A`);
  assert.ok(first.friend?.ex);
  assert.equal(await exFor(e, poacher("second"), date), null);
});

test("nobody is left by a test roll, themselves, a friend that's staying, or a friend that isn't there", async () => {
  const me = poacher("me");
  const cases = {
    "a test roll": (e) => seed(e, leaver("tester"), day, "T", { test: true }),
    "my own": (e) => seed(e, me, day, "Me"),
    "the staying kind": (e) => seed(e, find(web("loyal"), (id) => !isLeaving(id, day)), day, "L"),
    "two days ago": (e) => seed(e, leaver("old"), yesterday(day), "O"),
    "no friend": (e) => seed(e, leaver("lonely"), day, "N", { friend: undefined }),
  };
  for (const [what, set] of Object.entries(cases)) {
    const e = env();
    set(e);
    assert.deepEqual(await dealDog(e, me, date), { dog: rollDailyDog(me, date) }, what);
  }
  // A test roll can receive one, but doesn't break anyone up.
  const e = env();
  await recordEx(e, date, { ...rollDailyDog(me, date, { frog: false, friend: true }), test: true }, "someone-else", {});
  assert.equal(e.STORE.store.size, 0);
});

test("a friend of your own keeps exes away, a frog gets nothing, and the rates hold", () => {
  let poach = 0, leaves = 0, open = 0;
  const N = 20000;
  for (let i = 0; i < N; i++) {
    const id = `rate-${i}`;
    if (isLeaving(id, "2026-09-19")) leaves++;
    if (isFrogDay(id, "2026-09-19") || isFriendDay(id, "2026-09-19")) {
      assert.ok(!isPoachDay(id, "2026-09-19"));
      continue;
    }
    open++;
    if (isPoachDay(id, "2026-09-19")) poach++;
  }
  assert.ok(Math.abs(leaves / N - LEAVES_CHANCE) < 0.02, `${leaves} leave`);
  assert.ok(Math.abs(poach / open - POACH_CHANCE) < 0.02, `${poach} poach`);
});

test("friends don't pile up over a busy month, or tilt the average", async () => {
  const e = env();
  const players = Array.from({ length: 150 }, (_, i) => `crowd-${i}`);
  let rolls = 0, friends = 0, exes = 0, worth = 0;
  for (let d = 1; d <= 30; d++) {
    const on = `2026-09-${String(d).padStart(2, "0")}`;
    for (const p of players) {
      const { dog, exFrom } = await dealDog(e, p, on);
      e.STORE.store.set(rollKey(p, on), { value: JSON.stringify(dog), metadata: { date: on, breed: dog.breed } });
      e.STORE.store.set(dayKey(on, p), { value: "", metadata: boardRow(p, dog) });
      await recordEx(e, on, dog, exFrom, { name: p });
      rolls++;
      if (dog.friend) { friends++; worth += friendTotal(dog.friend); }
      if (dog.friend?.ex) exes++;
    }
  }
  assert.ok(exes > 50, `only ${exes} exes`);
  // Half of them can move on, so the ceiling is twice the new ones (plus sampling noise).
  assert.ok(friends / rolls < 2 * FRIEND_CHANCE + 0.02, `${(friends / rolls * 100).toFixed(1)}% of dogs have a friend`);
  assert.ok(Math.abs(worth / rolls) < 0.15, `friends are worth ${(worth / rolls).toFixed(3)} a dog`);
});

test("a puppy can be left for too", () => {
  const parents = ["ma", "pa"].map((id) => ({ dog: rollDailyDog(id, "2026-09-19", { frog: false }), owner: id, kennel: null }));
  const { friend } = rollDailyDog("kevin", "2026-09-19", { frog: false, friend: true });
  const pup = rollPuppy("kid", "2026-09-20", parents, { friend: { ...friend, ex: { owner: "Kevin", dog: "Rex", breed: "Pug" } } });
  assert.equal(pup.friend.ex.owner, "Kevin");
  assert.equal(pup.score, rollPuppy("kid", "2026-09-20", parents, { friend: false }).score + friendTotal(friend));
});

test("the bot tells both sides", async () => {
  const e = env();
  const snow = (base) => (i) => String(base + BigInt(i));
  const kevin = find(snow(300000000000000000n), (s) => isLeaving(botPlayerId(s), day));
  const me = find(snow(400000000000000000n), (s) => isPoachDay(botPlayerId(s), date) && !isPuppyDay(botPlayerId(s), date));
  const theirs = seed(e, botPlayerId(kevin), day, "Kevin");

  const roll = await bot(e, "/api/bot/roll", { discordId: me, displayName: "Zoe" });
  assert.deepEqual(roll.friend.ex, { owner: "Kevin", dog: theirs.name, breed: theirs.breed });
  assert.equal(roll.left, undefined);

  const pending = await bot(e, `/api/bot/dog?discordId=${kevin}`);
  assert.equal(pending.pending, true);
  assert.deepEqual(pending.left, { friend: roll.friend.label, owner: "Zoe", dog: roll.name, breed: roll.breed });
  assert.deepEqual((await bot(e, "/api/bot/roll", { discordId: kevin, displayName: "Kevin" })).left, pending.left);
});

test("storage trouble means an ordinary dog", async () => {
  const me = poacher("me");
  const broken = { STORE: { ...makeKV(), list: async () => { throw new Error("KV is having a day"); } } };
  assert.deepEqual(await dealDog(broken, me, date), { dog: rollDailyDog(me, date) });
});

test("what's said about an ex, with and without a name", () => {
  const dog = rollDailyDog("alice", "2026-09-22", { frog: false, friend: true });
  const friend = { ...dog.friend, ex: { owner: "Kevin", dog: "Rex", breed: "Pug" } };
  assert.equal(exLine(friend), "Left Kevin's Pug");
  assert.equal(exLine({ ex: { owner: "", breed: "Pug" } }), "Left somebody's Pug");
  assert.equal(leftLine({ friend: "Greg the Glorp", owner: "Zoe", dog: "Rex", breed: "Pug" }),
    "💔 Greg the Glorp left you for Zoe's Pug, Rex.");
  assert.equal(friendRows(friend).reduce((sum, r) => sum + (r.value ?? 0), 0), friendTotal(friend));
  // Any name, any breed: the card copes.
  for (const owner of ["", "🐸🐸🐸", "WWWWWWWWWWWWWWWWWWWW"]) {
    assert.doesNotThrow(() => composeCard({ ...dog, friend: { ...friend, ex: { owner, dog: "Rex", breed: "Nova Scotia Duck Tolling Retriever" } } }, { settle: 1 }));
  }
});
