// The Discord bot API.
//
// The bot owns the schedule: it calls POST /api/bot/roll when a user asks for their dog,
// and this deals one, renders the card server-side and hands back both the image URL and
// the pieces of a message. Nothing here is a cron -- the Worker never wakes on its own.
//
// Discord users are their own players: a Discord id maps to `discord-<snowflake>`, which
// never collides with the web game's UUIDs, so rolling in Discord doesn't consume the
// roll on swampkat and vice versa. Scores from both land on the same global board; a
// guild-scoped index is written as well so a server can see only its own people.
//
// Every route needs `Authorization: Bearer <BOT_TOKEN>`. An unauthenticated roll endpoint
// would let anyone burn someone else's day.

import { today, qualityFor } from "./roll.js";
import { renderCardGif } from "./card.js";
import { decodePhoto } from "./draw.js";
import { buildKennel, renderKennelGif, summary, albumLayout } from "./kennel.js";
import { photoFor, fetchPhotoBytes, backfillPhoto } from "./photo.js";
import { rollKey, dayKey, guildKey, cleanName, boardRow, visibleRows, DATE_RE } from "./keys.js";
import { linkDiscord } from "./accounts.js";
import { meldPlan, meldApply } from "./meld.js";
import { recordRoll } from "./progress.js";
import { dealDog, recordLitter, puppiesOf } from "./litter.js";
import { putCard, cardMeta, putAlbum } from "./images.js";
import { log } from "./log.js";
import { recordEx, leftBy } from "./exes.js";
import { friendLabel, friendTotal } from "../public/friend.js";

const SNOWFLAKE_RE = /^\d{5,24}$/;
// A smoke test shouldn't leave anything behind that someone has to go and delete.
const TEST_TTL_SECONDS = 60 * 60 * 48;
const BOARD_LIMIT = 200;

export const botPlayerId = (discordId) => `discord-${discordId}`;
const cardUrl = (origin, player, date) => `${origin}/i/${player}/${date}.gif`;
const kennelUrl = (origin, player, stamp) => `${origin}/k/${player}/${stamp}.gif`;
// The album page on the website: every dog the player has, not just the counts.
export const kennelPage = (origin, player) => `${origin}/kennel/${player}`;
// Where a player's cards and album are shown. A Discord player's id is already public; a
// web account passes its own (src/accounts.js), so its private id never reaches a URL.
const discordFace = (player) => ({
  card: (origin, date) => cardUrl(origin, player, date),
  album: (origin, stamp) => kennelUrl(origin, player, stamp),
});

const signed = (n) => (n > 0 ? `+${n}` : `${n}`);
const json = (body, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });

// Constant-time so a wrong token can't be narrowed down a byte at a time.
function tokenMatches(given, expected) {
  if (given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

function authorize(request, env) {
  const expected = env.BOT_TOKEN;
  // Refuse rather than run open: a missing secret must not mean "no auth required".
  if (!expected) return json({ error: "bot api not configured" }, 503);

  const header = request.headers.get("authorization") || "";
  const given = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!tokenMatches(given, expected)) return json({ error: "unauthorized" }, 401);

  return null;
}

// What the bot needs to post: the traits are already drawn into the card's sidebar, so
// the text is a one-liner and the image carries the rest.
function present(dog, imageUrl, origin, player) {
  return {
    name: dog.name,
    breed: dog.breed,
    // Once in forty days it isn't a dog at all (content/frogs.js). Worth a reaction.
    ...(dog.frog ? { frog: true } : {}),
    // About one pull in ten is a puppy of two dogs (src/litter.js). Worth a shout.
    ...(dog.puppy ? { puppy: {
      parents: dog.puppy.parents.map((p) => ({ name: p.name, breed: p.breed, owner: p.owner,
        kennel: p.kennel ? `${origin}${p.kennel}` : null })),
    } } : {}),
    // About one dog in fifteen has a FRIEND (content/friends.js): a small creature with a
    // name and traits of its own. `total` is what it adds to the score, all told.
    ...(dog.friend ? { friend: {
      name: dog.friend.name, species: dog.friend.species, shiny: Boolean(dog.friend.shiny),
      label: friendLabel(dog.friend), value: dog.friend.value, total: friendTotal(dog.friend),
      traits: dog.friend.traits.map((t) => ({ text: t.text, emoji: t.emoji, value: t.value })),
      // The day before, it was someone else's (src/exes.js).
      ...(dog.friend.ex ? { ex: dog.friend.ex } : {}),
    } } : {}),
    rarity: dog.rarityLabel,
    rarityColor: dog.rarityColor,
    score: dog.score,
    quality: dog.qualityLabel,
    qualityColor: dog.qualityColor,
    // So a bot can label a tier without hardcoding the ladder.
    qualityEmoji: dog.qualityEmoji,
    date: dog.date,
    background: {
      name: dog.background.name,
      emoji: dog.background.emoji,
      value: dog.background.value,
    },
    traits: dog.modifiers.map((m) => ({ text: m.text, emoji: m.emoji, value: m.value,
      ...(m.from !== undefined && dog.puppy ? { from: dog.puppy.parents[m.from]?.name } : {}) })),
    image: imageUrl,
    link: `${origin}/`,
    kennel: kennelPage(origin, player),
    text: `${dog.name} the ${dog.breed} — ${dog.qualityLabel} (${signed(dog.score)})`,
  };
}

// Whether a stored card (its metadata, from cardMeta; null for none) should be drawn
// again: there isn't one; it was stored without the photo its dog has, and hasn't run out
// of tries -- so a photo that never loads can't make every view a render; or it's a mutt
// card drawn before big photos could be decoded (2026-11), which says nothing either way
// but was almost certainly blank. The last needs the dog, so it's only checked with one.
export const CARD_TRIES = 3;
export function cardIsStale(meta, dog) {
  if (!meta) return true;
  if (meta.photo === "missing") return Number(meta.tries || 1) < CARD_TRIES;
  return meta.photo === undefined && Boolean(dog?.photo) && dog.breedSlug === "mix";
}

// Draws a dog's card and stores it. Never throws: the card is decoration on a roll that
// has already been dealt and saved, so a failure here must not turn into a failed roll.
// Returns the bytes, or null if even a photo-less card couldn't be drawn.
// `tries` is how many times it has already been drawn without its photo.
export async function renderCard(env, player, dog, { tries = 0 } = {}) {
  const started = Date.now();
  const bytes = await fetchPhotoBytes(dog.photo, env);
  // Decoded here rather than by the renderer, to know whether the card shows its dog.
  let photo = bytes ? decodePhoto(bytes) : null;
  const drawn = () => (photo ? "drawn" : dog.photo ? "missing" : "none");

  let gif;
  try {
    gif = renderCardGif(dog, { photo });
  } catch (err) {
    // A photo the decoder chokes on shouldn't cost the player their whole card.
    log.error("card.render_failed", { player, date: dog.date, withPhoto: Boolean(photo), err });
    if (!photo) return null;
    photo = null;
    try {
      gif = renderCardGif(dog);
    } catch (again) {
      log.error("card.render_failed", { player, date: dog.date, withPhoto: false, err: again });
      return null;
    }
  }

  const status = drawn();
  try {
    await putCard(env, player, dog.date, gif, {
      test: Boolean(dog.test), photo: status, tries: status === "missing" ? tries + 1 : 0,
    });
  } catch (err) {
    // The image route draws a missing card on demand, so this heals on first view.
    log.error("card.store_failed", { player, date: dog.date, err });
  }

  log.info("card.rendered", {
    player,
    date: dog.date,
    photo: status,
    ...(status === "missing" ? { tries: tries + 1 } : {}),
    bytes: gif.byteLength,
    ms: Date.now() - started,
  });
  return gif;
}

// Leaderboard rows are rewritten on every call, and KV refuses a second write to one key
// inside a second -- a retry or a double-click would otherwise fail a roll that worked.
async function writeIndex(env, key, value, opts) {
  try {
    await env.STORE.put(key, value, opts);
  } catch (err) {
    log.warn("board.write_failed", { key, err });
  }
}

// The keys of every roll a player has, oldest first. Key names end in the date, so the
// list alone says how many dogs there are and when the last one was dealt.
async function rollKeys(env, player) {
  const names = [];
  let cursor;
  do {
    const listed = await env.STORE.list({ prefix: `roll:${player}:`, cursor });
    names.push(...listed.keys.map((k) => k.name));
    cursor = listed.list_complete === false ? listed.cursor : undefined;
  } while (cursor);
  return names.sort();
}

// Names the album's current state, so its image URL changes the moment a dog is added
// and Discord's image cache can never show an old one.
const kennelStamp = (keys) => `${keys.at(-1).split(":").at(-1)}-${keys.length}`;
// The name on the album comes from the rolls themselves, so a redraw is always identical.
const kennelName = (dogs) => [...dogs].reverse().find((d) => d.player)?.player || "";
// KV allows a thousand operations a request. That's most of three years of daily rolls;
// past it, the album counts the newest ones.
const KENNEL_MAX_READS = 950;

// Every dog a player has, oldest first, and the stamp naming that state. Null for a player
// with no dogs, or when `want` names a state they're no longer in -- which is settled from
// the list alone, before reading a single roll.
export async function playerDogs(env, player, want) {
  const keys = await rollKeys(env, player);
  if (!keys.length) return null;
  const stamp = kennelStamp(keys);
  if (want && want !== stamp) return null;

  const dogs = (await Promise.all(keys.slice(-KENNEL_MAX_READS).map((k) => env.STORE.get(k, "json"))))
    .filter((d) => d?.date && d.background);
  return dogs.length ? { stamp, dogs } : null;
}

// Just enough to name the album page in a link preview: who, how many, and the album
// image. One list and one read, since every unfurl and every page view lands here.
export async function kennelPreview(env, player, origin, face = discordFace(player)) {
  const keys = await rollKeys(env, player);
  if (!keys.length) return null;
  const newest = await env.STORE.get(keys.at(-1), "json");
  return { name: newest?.player || "", days: keys.length, image: face.album(origin, kennelStamp(keys)) };
}

// Everything the website's album page shows, for GET /api/kennel. Unauthenticated, so it
// only ever holds what the Discord embeds already show publicly.
export async function kennelPageData(env, player, origin, face = discordFace(player)) {
  const loaded = await playerDogs(env, player);
  if (!loaded) return { empty: true };
  const { stamp, dogs } = loaded;
  const { placesFound, tiersFound, ...kennel } = buildKennel(dogs);
  return {
    name: kennelName(dogs),
    ...kennel,
    ...albumLayout({ placesFound, tiersFound }),
    image: face.album(origin, stamp),
    // Newest first, each with its card: the page is a scrapbook of every day.
    dogs: [...dogs].reverse().map((d) => ({
      ...summary(d),
      qualityColor: qualityFor(d.score).color,
      rarityLabel: d.rarityLabel,
      rarityColor: d.rarityColor,
      background: { name: d.background.name, emoji: d.background.emoji, value: d.background.value },
      traits: (d.modifiers ?? []).map((m) => ({ text: m.text, emoji: m.emoji, value: m.value })),
      ...(d.puppy ? { puppy: { parents: d.puppy.parents.map((p) => ({ name: p.name, owner: p.owner, kennel: p.kennel })) } } : {}),
      ...(d.friend ? { friend: { label: friendLabel(d.friend), total: friendTotal(d.friend) } } : {}),
      image: face.card(origin, d.date),
    })),
    // Puppies this kennel's dogs have had with other players' dogs (src/litter.js).
    puppies: await puppiesOf(env, player),
  };
}

// Draws a player's album as it stands and stores it under its stamp.
export async function kennelFor(env, player, want) {
  const loaded = await playerDogs(env, player, want);
  if (!loaded) return null;
  const { stamp, dogs } = loaded;

  const kennel = buildKennel(dogs);
  const name = kennelName(dogs);
  const gif = renderKennelGif(kennel, name);
  try {
    await putAlbum(env, player, stamp, gif);
  } catch (err) {
    // The image route redraws a missing album, so this heals on first view.
    log.warn("kennel.store_failed", { player, stamp, err });
  }
  return { kennel, name, stamp, gif };
}

export async function handleBot(request, url, env) {
  const denied = authorize(request, env);
  if (denied) return denied;

  const route = url.pathname.slice("/api/bot/".length);

  if (route === "roll" && request.method === "POST") {
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: "body must be json" }, 400);
    }

    const discordId = String(body?.discordId ?? "");
    const guildId = String(body?.guildId ?? "");
    if (!SNOWFLAKE_RE.test(discordId)) return json({ error: "invalid discordId" }, 400);
    if (guildId && !SNOWFLAKE_RE.test(guildId)) return json({ error: "invalid guildId" }, 400);

    const player = botPlayerId(discordId);
    const date = today();
    const name = cleanName(body?.displayName);

    // A `test` roll is a real roll -- same dog, same card -- that simply doesn't count:
    // it's hidden from every board and everything it writes expires in two days, so
    // smoke-testing the live Worker leaves nothing for anyone to clean up.
    const isTest = body?.test === true;
    const expiry = isTest ? { expirationTtl: TEST_TTL_SECONDS } : {};

    // One dog per person per day. A stored roll is replayed verbatim, so editing the
    // content tables never re-deals a dog somebody has already been shown.
    const saved = await env.STORE.get(rollKey(player, date), "json");
    // Now and then a puppy (src/litter.js).
    const { dog, parents, exFrom } = saved ? { dog: saved } : await dealDog(env, player, date);
    // Same repair as the web route: a photo that never resolved is filled in on read.
    // The card was rendered without it and cached for a month, so it's drawn again.
    const repaired = Boolean(saved) && (await backfillPhoto(env, rollKey(player, date), dog));
    if (!saved) {
      dog.photo = await photoFor(dog);
      dog.player = name;
      dog.source = "discord";
      if (isTest) dog.test = true;
      await env.STORE.put(rollKey(player, date), JSON.stringify(dog), {
        ...expiry,
        metadata: { date, score: dog.score, breed: dog.breed, name: dog.name, test: dog.test,
          ...(dog.puppy ? { puppy: true } : {}), ...(dog.friend ? { friend: true } : {}) },
      });
      // The website board's progress number (src/progress.js). A test roll adds nothing.
      await recordRoll(env, player, dog);
      await recordLitter(env, player, date, dog, parents, { name });
      await recordEx(env, date, dog, exFrom, { name });
    }

    // discordId rides along so a digest can @mention the player and find their card
    // without a second lookup. The public web board strips it.
    const row = { ...boardRow(name || saved?.player || "anon", dog), discordId };
    await writeIndex(env, dayKey(date, player), "", { ...expiry, metadata: row });
    // Written on every call, not just the first: someone who rolled in one server and
    // asked again in another should appear on both boards.
    if (guildId) await writeIndex(env, guildKey(guildId, date, player), "", { ...expiry, metadata: row });

    // A fresh roll can't have a card yet, so it isn't looked up first. Asking KV for a key
    // that doesn't exist caches the miss, and other locations can keep answering "not
    // found" for up to a minute after the write -- which is when Discord fetches it.
    let card = "cached";
    if (!saved || repaired) {
      card = (await renderCard(env, player, dog)) ? "rendered" : "failed";
    } else {
      // A replay draws the card again if it's missing or came out without its dog.
      const meta = await cardMeta(env, player, date);
      if (cardIsStale(meta, dog)) {
        card = (await renderCard(env, player, dog, { tries: Number(meta?.tries || 0) })) ? "rendered" : "failed";
      }
    }

    log.info("bot.roll", { player, date, guildId: guildId || null, replayed: Boolean(saved), repaired, card, test: isTest });

    return json({
      ...present(dog, cardUrl(url.origin, player, date), url.origin, player),
      ...(await leftBy(env, player, date)),
      replayed: Boolean(saved),
    });
  }

  // Today's dog without dealing one -- for a bot that wants to say "you already rolled".
  if (route === "dog" && request.method === "GET") {
    const discordId = url.searchParams.get("discordId") || "";
    if (!SNOWFLAKE_RE.test(discordId)) return json({ error: "invalid discordId" }, 400);

    const player = botPlayerId(discordId);
    const date = url.searchParams.get("date") || today();
    if (!DATE_RE.test(date)) return json({ error: "invalid date" }, 400);

    const saved = await env.STORE.get(rollKey(player, date), "json");
    const left = await leftBy(env, player, date);
    if (!saved) return json({ pending: true, date, ...left });

    return json({
      ...present(saved, cardUrl(url.origin, player, date), url.origin, player),
      ...left,
      replayed: true,
    });
  }

  if (route === "leaderboard" && request.method === "GET") {
    const guildId = url.searchParams.get("guildId") || "";
    if (guildId && !SNOWFLAKE_RE.test(guildId)) return json({ error: "invalid guildId" }, 400);

    const date = url.searchParams.get("date") || today();
    if (!DATE_RE.test(date)) return json({ error: "invalid date" }, 400);

    // No guild means the global board, the same one the website shows.
    const prefix = guildId ? `guild:${guildId}:${date}:` : `day:${date}:`;
    const listed = await env.STORE.list({ prefix, limit: BOARD_LIMIT });
    const rows = visibleRows(listed.keys, url.searchParams.get("includeTest") === "1").map(
      // Web players have no Discord id and no card rendered for them, so no image.
      (r) => (r.discordId ? { ...r, image: cardUrl(url.origin, botPlayerId(r.discordId), date) } : r)
    );

    return json({ date, guildId: guildId || null, rows });
  }

  if (route === "history" && request.method === "GET") {
    const discordId = url.searchParams.get("discordId") || "";
    if (!SNOWFLAKE_RE.test(discordId)) return json({ error: "invalid discordId" }, 400);

    const listed = await env.STORE.list({
      prefix: `roll:${botPlayerId(discordId)}:`,
      limit: BOARD_LIMIT,
    });
    const rows = listed.keys
      .map((k) => k.metadata)
      .filter(Boolean)
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));

    return json({ rows });
  }

  // The collection: every breed, place, trait and tier this player's dogs have turned up.
  if (route === "kennel" && request.method === "GET") {
    const discordId = url.searchParams.get("discordId") || "";
    if (!SNOWFLAKE_RE.test(discordId)) return json({ error: "invalid discordId" }, 400);

    const player = botPlayerId(discordId);
    const album = await kennelFor(env, player);
    if (!album) return json({ empty: true, days: 0 });

    const { placesFound, tiersFound, calendar, ...kennel } = album.kennel;
    const { breeds, backgrounds, traits } = kennel;
    log.info("bot.kennel", { player, days: kennel.days, bytes: album.gif.byteLength });
    return json({
      name: album.name,
      ...kennel,
      image: kennelUrl(url.origin, player, album.stamp),
      link: kennelPage(url.origin, player),
      text: `${kennel.days} ${kennel.days === 1 ? "dog" : "dogs"} · ` +
        (kennel.average === null ? "" : `total ${signed(kennel.total)} · average ${signed(kennel.average)} · `) +
        `${breeds.found}/${breeds.total} breeds · ` +
        `${backgrounds.found}/${backgrounds.total} places · ${traits.found}/${traits.total} traits`,
    });
  }

  // The hall of fame: a player's six best dogs and three worst, each with its card. Frogs
  // are neither -- one is a bad day by design and would crowd out the real disasters.
  if (route === "best" && request.method === "GET") {
    const discordId = url.searchParams.get("discordId") || "";
    if (!SNOWFLAKE_RE.test(discordId)) return json({ error: "invalid discordId" }, 400);

    const player = botPlayerId(discordId);
    const loaded = await playerDogs(env, player);
    const ranked = (loaded?.dogs ?? []).filter((d) => !d.frog).sort((a, b) => b.score - a.score);
    if (!ranked.length) return json({ empty: true, best: [], worst: [] });

    const row = (dog) => ({ ...summary(dog), image: cardUrl(url.origin, player, dog.date) });
    return json({
      best: ranked.slice(0, 6).map(row),
      // Worst first, and never a dog that's already on the best list.
      worst: ranked.slice(6).slice(-3).reverse().map(row),
      link: kennelPage(url.origin, player),
    });
  }

  // `/dogdle link <code>`: ties a website account to the caller's Discord player. The code
  // comes from the website's "Sync with Discord" button and lasts ten minutes.
  if (route === "link" && request.method === "POST") {
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: "body must be json" }, 400);
    }
    const discordId = String(body?.discordId ?? "");
    if (!SNOWFLAKE_RE.test(discordId)) return json({ error: "invalid discordId" }, 400);
    const { status, body: out } = await linkDiscord(env, discordId, body?.code);
    const player = botPlayerId(discordId);
    return json(status === 200
      ? { ...out, kennel: kennelPage(url.origin, player), text: `Linked to ${out.handle} on the website.` +
          (out.moved ? ` ${out.moved} ${out.moved === 1 ? "dog" : "dogs"} joined your kennel.` : "") }
      : out, status);
  }

  // Operator-only: fold anonymous web players into their Discord players. See src/meld.js.
  if (route === "meld" && request.method === "GET") {
    return json(await meldPlan(env, { dog: url.searchParams.get("dog") || "" }));
  }
  if (route === "meld" && request.method === "POST") {
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: "body must be json" }, 400);
    }
    const discordId = String(body?.discordId ?? "");
    if (body?.into === undefined && body?.reserve === undefined && !SNOWFLAKE_RE.test(discordId)) {
      return json({ error: "invalid discordId" }, 400);
    }
    const { status, body: out } = await meldApply(env, { ...body, discordId });
    return json(out, status);
  }

  return json({ error: "no such bot route" }, 404);
}
