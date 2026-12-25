// Deterministic daily roll: the same (player, UTC day) always produces the same dog, so
// refreshing can't reroll, but two friends on the same day get independent pulls.

import { BREEDS, RARITIES, RARITY_ORDER, breedsByRarity, breedValue } from "./breeds.js";
import {
  NAMES, BACKGROUNDS, BACKGROUND_WEIGHTS, MODIFIERS, MODIFIER_COUNT_MIN, MODIFIER_COUNT_MAX, QUALITY_TIERS,
  FROG, FROG_CHANCE, FROG_NAMES, FROG_TRAITS, FROG_TRAIT_COUNT_MIN, FROG_TRAIT_COUNT_MAX, seasonsOn,
  FRIEND_CHANCE, FRIEND_SHINY_CHANCE, FRIEND_SPECIES, FRIEND_NAMES, FRIEND_TRAITS,
  FRIEND_TRAIT_COUNT_MIN, FRIEND_TRAIT_COUNT_MAX,
} from "./content/index.js";

export function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return h >>> 0;
}

function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

function pickRarity(rng, weights) {
  const total = RARITY_ORDER.reduce((sum, key) => sum + weights[key], 0);
  let roll = rng() * total;
  for (const key of RARITY_ORDER) {
    roll -= weights[key];
    if (roll <= 0) return key;
  }
  return "common";
}

const BREED_WEIGHTS = Object.fromEntries(RARITY_ORDER.map((k) => [k, RARITIES[k].weight]));

// Retired modifiers stay in the table so anything still referencing one resolves to its
// text, emoji and effect; they just never land on a new dog.
const SPAWNABLE_MODIFIERS = MODIFIERS.filter((m) => !m.obsolete);

// Some traits sit on the same axis: a dog has one build, one smell, one relationship to
// you. A trait carrying a `group` blocks every other trait in that group, so nothing can
// be Starved and Morbidly obese at once, and the three smells stop stacking into nonsense.
//
// A blocked trait is dropped rather than retried, so the dog still gets its full count --
// the pool is far larger than the number drawn.
function sampleDistinct(rng, arr, count) {
  const pool = arr.slice();
  const out = [];
  const groupsTaken = new Set();

  while (out.length < count && pool.length) {
    const [candidate] = pool.splice(Math.floor(rng() * pool.length), 1);
    if (candidate.group) {
      if (groupsTaken.has(candidate.group)) continue;
      groupsTaken.add(candidate.group);
    }
    out.push(candidate);
  }
  return out;
}

export function qualityFor(score) {
  return QUALITY_TIERS.find((t) => score <= t.max);
}

// The day rolls over at midnight Eastern. Using the IANA zone rather than a fixed -5
// offset means EST/EDT is handled for us instead of drifting an hour each summer.
export const DAY_ZONE = "America/New_York";

export function today(now = new Date()) {
  // en-CA formats as YYYY-MM-DD, which is the key format used everywhere else.
  return new Intl.DateTimeFormat("en-CA", { timeZone: DAY_ZONE }).format(now);
}

// Backgrounds roll their own rarity, so a common breed can still land somewhere absurd.
function pickBackground(rng) {
  const bgRarity = pickRarity(rng, BACKGROUND_WEIGHTS);
  const bgPool = BACKGROUNDS.filter((b) => b.rarity === bgRarity);
  return bgPool.length ? pick(rng, bgPool) : pick(rng, BACKGROUNDS);
}

const pickCount = (rng, min, max) => min + Math.floor(rng() * (max - min + 1));

// ---------- holiday seasons ----------
//
// In a holiday's window (content/seasons/), a dog is dealt exactly as usual and then some
// of it is swapped for the holiday's own traits and places. The swap runs off its own
// hash, so a day outside every window deals the dog it always did, and an in-season dog
// keeps its breed and name.
//
// A sprinkle, not a takeover: the closer the holiday, the likelier each trait slot and the
// place are to be the holiday's. The day before, that's about one holiday trait for every
// two dogs and a holiday place one time in six; three weeks out, hardly anything. (It once
// guaranteed every dog a holiday trait for the whole window, then gave a third of dogs a
// holiday place for a week before Christmas: both swamped the everyday game.)
const SEASON_PLACE = { base: 0.02, peak: 0.15 };
const SEASON_TRAIT = { base: 0.01, peak: 0.08 };

// Except on the holiday itself -- a season's `peak` days: Thanksgiving, Christmas Day, the
// first night of Hanukkah, the first day of Kwanzaa, New Year's Eve and Day. Then it's
// holiday-maxxed: every dog gets at least one holiday trait, about half its traits are,
// most dogs stand somewhere festive, and the holiday whose day it is gets most of the picks.
const HOLIDAY = { place: 0.85, trait: 0.5, weight: 4 };

function weighted(rng, items, weight) {
  const total = items.reduce((sum, x) => sum + weight(x), 0);
  let roll = rng() * total;
  for (const x of items) {
    roll -= weight(x);
    if (roll <= 0) return x;
  }
  return items.at(-1);
}

// `swappable` is which trait slots may change: all of them, or a puppy's fresh ones.
// When seasons overlap, each swap picks one, weighted by how close its holiday is.
function seasonal(playerId, dateStr, background, modifiers, swappable) {
  const active = seasonsOn(dateStr);
  if (!active.length) return { background, modifiers };
  const rng = mulberry32(hashString(`season:${playerId}:${dateStr}`));
  const strength = Math.max(...active.map((a) => a.strength));
  const holiday = active.some((a) => a.peak);
  const placeChance = holiday ? HOLIDAY.place : SEASON_PLACE.base + SEASON_PLACE.peak * strength;
  const traitChance = holiday ? HOLIDAY.trait : SEASON_TRAIT.base + SEASON_TRAIT.peak * strength;
  const weight = (a) => a.strength * (a.peak ? HOLIDAY.weight : 1);

  const places = active.filter((a) => a.season.backgrounds.length);
  if (places.length && rng() < placeChance) {
    const { season } = weighted(rng, places, weight);
    background = weighted(rng, season.backgrounds, (b) => BACKGROUND_WEIGHTS[b.rarity]);
  }

  const withTraits = active.filter((a) => a.season.traits.length);
  const out = modifiers.slice();
  const taken = new Set(out.map((m) => m.text));
  const slots = swappable.slice();
  let swapped = 0;
  while (slots.length && withTraits.length) {
    const [slot] = slots.splice(Math.floor(rng() * slots.length), 1);
    // On the holiday the first slot is always the holiday's; otherwise each slot rolls.
    if (!(holiday && !swapped) && rng() >= traitChance) continue;
    const { season } = weighted(rng, withTraits, weight);
    const fresh = season.traits.filter((t) => !t.obsolete && !taken.has(t.text));
    if (!fresh.length) continue;
    const trait = pick(rng, fresh);
    taken.add(trait.text);
    out[slot] = trait;
    swapped++;
  }
  return { background, modifiers: out };
}

// A frog is decided by its own hash rather than the dog's generator, so frogs arriving
// didn't re-deal a single day that stayed a dog. See content/frogs.js.
export function isFrogDay(playerId, dateStr) {
  return mulberry32(hashString(`frog:${playerId}:${dateStr}`))() < FROG_CHANCE;
}

// ---------- friends ----------
//
// About one dog in fifteen has a FRIEND (content/friends.js). Its own hash once more, so
// friends arriving re-dealt no dog: a day with a friend is the dog it always was, plus
// one. A frog has no friends.
const friendRng = (playerId, dateStr) => mulberry32(hashString(`friend:${playerId}:${dateStr}`));
const SPAWNABLE_FRIEND_TRAITS = FRIEND_TRAITS.filter((t) => !t.obsolete);

export function isFriendDay(playerId, dateStr) {
  return !isFrogDay(playerId, dateStr) && friendRng(playerId, dateStr)() < FRIEND_CHANCE;
}

// The friend carries its sprite and colours, the way a dog carries its background: what
// was dealt is what's drawn, whatever the species table says later.
function rollFriend(playerId, dateStr) {
  const rng = friendRng(playerId, dateStr);
  rng(); // the draw isFriendDay made
  const species = pick(rng, FRIEND_SPECIES);
  const name = pick(rng, FRIEND_NAMES);
  const shiny = rng() < FRIEND_SHINY_CHANCE;
  const count = pickCount(rng, FRIEND_TRAIT_COUNT_MIN, FRIEND_TRAIT_COUNT_MAX);
  return {
    name,
    species: species.name,
    key: species.key,
    ...(shiny ? { shiny: true } : {}),
    value: species.value,
    colors: shiny ? species.shiny : species.colors,
    sprite: species.sprite,
    traits: sampleDistinct(rng, SPAWNABLE_FRIEND_TRAITS, count)
      .map((t) => ({ text: t.text, emoji: t.emoji, value: t.value })),
  };
}

// `friend` as the rolls take it: true for the day's own, or one already dealt, which is how
// an ex-friend arrives (src/exes.js).
const friendFor = (friend, playerId, dateStr) =>
  friend === true ? rollFriend(playerId, dateStr) : friend || null;

// `frog` and `friend` override the day's own answers, for /dev and the preview scripts.
export function rollDailyDog(playerId, dateStr = today(), opts = {}) {
  const { frog = isFrogDay(playerId, dateStr) } = opts;
  const rng = mulberry32(hashString(`${playerId}:${dateStr}`));
  if (frog) return rollFrog(rng, dateStr);
  const { friend = isFriendDay(playerId, dateStr) } = opts;

  const breedRarity = pickRarity(rng, BREED_WEIGHTS);
  const pool = breedsByRarity(breedRarity);
  const breed = pool.length ? pick(rng, pool) : pick(rng, BREEDS);
  const dealtBackground = pickBackground(rng);

  const name = pick(rng, NAMES);
  const modifierCount = pickCount(rng, MODIFIER_COUNT_MIN, MODIFIER_COUNT_MAX);
  const drawn = sampleDistinct(rng, SPAWNABLE_MODIFIERS, modifierCount);
  const { background, modifiers } = seasonal(playerId, dateStr, dealtBackground, drawn, drawn.map((_, i) => i));
  const rarity = RARITIES[breed.rarity];

  return dealt(dateStr, {
    name,
    breed: breed.name,
    breedSlug: breed.slug,
    rarity: breed.rarity,
    rarityLabel: rarity.label,
    rarityColor: rarity.color,
    rarityGlow: rarity.glow,
    breedValue: breedValue(breed),
  }, background, modifiers, friendFor(friend, playerId, dateStr));
}

// ---------- puppies ----------
//
// About one pull in ten is a puppy: your last dog and a dog from yesterday's board, the
// pair picked by chance (src/litter.js), never by the player -- which is what keeps the
// average dog at 0 without tuning: random parents carry traits drawn just like fresh ones.
// Its own hash again, so puppies arriving re-dealt no day that stayed a plain dog; a frog
// day stays a frog.
export const PUPPY_CHANCE = 1 / 10;
const MUTT_CHANCE = 0.25; // two different breeds make a mutt this often
const INHERITED_PER_PARENT = 2;
const MUTT = BREEDS.find((b) => b.slug === "mix");
const SPAWNABLE_BY_TEXT = new Map(SPAWNABLE_MODIFIERS.map((m) => [m.text, m]));

export function isPuppyDay(playerId, dateStr) {
  return !isFrogDay(playerId, dateStr) && mulberry32(hashString(`puppy:${playerId}:${dateStr}`))() < PUPPY_CHANCE;
}

// A stored dog's breed, as the table has it now; one since renamed keeps its own fields.
const breedOf = (dog) => BREEDS.find((b) => b.slug === dog.breedSlug && b.name === dog.breed)
  ?? BREEDS.find((b) => b.name === dog.breed)
  ?? { slug: dog.breedSlug, name: dog.breed, rarity: RARITIES[dog.rarity] ? dog.rarity : "common" };

// `parents` is two { dog, owner, kennel }: the stored dogs, and how to show whose they
// were (a board name, and a public kennel path or null -- never a private id).
export function rollPuppy(playerId, dateStr, parents, { friend = isFriendDay(playerId, dateStr) } = {}) {
  const rng = mulberry32(hashString(`litter:${playerId}:${dateStr}`));
  const [a, b] = parents.map((p) => breedOf(p.dog));
  const breed = a.name !== b.name && rng() < MUTT_CHANCE ? MUTT : pick(rng, [a, b]);
  const dealtBackground = pickBackground(rng);
  const name = pick(rng, NAMES);
  const count = pickCount(rng, MODIFIER_COUNT_MIN, MODIFIER_COUNT_MAX);

  // Two traits from each parent (still spawnable ones, as they read today), then fresh
  // ones -- always at least one -- up to the count. Groups stay exclusive across all of it.
  const chosen = [];
  const texts = new Set();
  const groups = new Set();
  const take = (m, from) => {
    if (texts.has(m.text) || (m.group && groups.has(m.group))) return false;
    texts.add(m.text);
    if (m.group) groups.add(m.group);
    chosen.push({ m, from });
    return true;
  };
  parents.forEach((p, from) => {
    const pool = (p.dog.modifiers ?? []).map((x) => SPAWNABLE_BY_TEXT.get(x.text)).filter(Boolean);
    let got = 0;
    while (got < INHERITED_PER_PARENT && pool.length && chosen.length < count - 1) {
      const [m] = pool.splice(Math.floor(rng() * pool.length), 1);
      if (take(m, from)) got++;
    }
  });
  const fresh = SPAWNABLE_MODIFIERS.slice();
  while (chosen.length < count && fresh.length) take(fresh.splice(Math.floor(rng() * fresh.length), 1)[0], null);

  // The season only touches the fresh traits: what a puppy inherits stays inherited.
  const ownSlots = chosen.flatMap((c, i) => (c.from === null ? [i] : []));
  const { background, modifiers } = seasonal(`litter:${playerId}`, dateStr, dealtBackground, chosen.map((c) => c.m), ownSlots);
  const rarity = RARITIES[breed.rarity];
  const dog = dealt(dateStr, {
    name,
    breed: breed.name,
    breedSlug: breed.slug,
    rarity: breed.rarity,
    rarityLabel: rarity.label,
    rarityColor: rarity.color,
    rarityGlow: rarity.glow,
    breedValue: breedValue(breed),
  }, background, modifiers, friendFor(friend, playerId, dateStr));
  chosen.forEach((c, i) => { if (c.from !== null) dog.modifiers[i].from = c.from; });
  dog.puppy = {
    parents: parents.map(({ dog: p, owner, kennel }) => ({
      name: p.name, breed: p.breed, score: p.score, date: p.date, owner: owner || "", kennel: kennel ?? null,
    })),
  };
  return dog;
}

// No breed, no photo, and its own traits. The scene is the one thing it shares with dogs.
function rollFrog(rng, dateStr) {
  const background = pickBackground(rng);
  const name = pick(rng, FROG_NAMES);
  const count = pickCount(rng, FROG_TRAIT_COUNT_MIN, FROG_TRAIT_COUNT_MAX);
  const traits = sampleDistinct(rng, FROG_TRAITS, count);

  return dealt(dateStr, {
    frog: true,
    name,
    breed: FROG.breed,
    breedSlug: null, // nothing to look up: Dog CEO has no frogs, thankfully
    rarity: "frog",
    rarityLabel: FROG.label,
    rarityColor: FROG.color,
    rarityGlow: FROG.glow,
    breedValue: FROG.value,
  }, background, traits);
}

function dealt(dateStr, animal, background, modifiers, friend = null) {
  // A friend scores like a trait would: itself, and each trait it brought along.
  const friendValue = friend ? friend.value + friend.traits.reduce((sum, t) => sum + t.value, 0) : 0;
  const score =
    animal.breedValue + background.value + modifiers.reduce((sum, m) => sum + m.value, 0) + friendValue;
  const quality = qualityFor(score);

  return {
    date: dateStr,
    ...animal,
    background: {
      key: background.key,
      emoji: background.emoji,
      name: background.name,
      rarity: background.rarity,
      rarityLabel: RARITIES[background.rarity].label,
      value: background.value,
      sky: background.sky,
      ground: background.ground,
      props: background.props ?? [],
      effect: background.effect,
      ...(background.season ? { season: background.season } : {}),
    },
    modifiers: modifiers.map((m) => ({
      text: m.text,
      emoji: m.emoji,
      value: m.value,
      category: m.category,
      // Only when it has one, so a stored dog doesn't carry a field full of nulls.
      ...(m.group ? { group: m.group } : {}),
      ...(m.season ? { season: m.season } : {}),
      effect: m.effect,
    })),
    ...(friend ? { friend } : {}),
    score,
    qualityLabel: quality.label,
    qualityColor: quality.color,
    qualityEmoji: quality.emoji,
  };
}
