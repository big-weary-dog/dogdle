// Puppy days: about one pull in ten, today's dog is a puppy of the player's last dog and
// a dog off yesterday's board that belongs to someone else. src/roll.js deals the puppy
// itself (rollPuppy); this picks its parents and keeps the record of who had puppies.
//
//   litter:<parent player>:<date>:<puppy player>   one per parent, empty value, the row
//                                                  in metadata -- a kennel's Puppies shelf
//
// The pick is by the day's seed, over yesterday's board as it stands when the lever is
// pulled: yesterday is over, so it's the same pick however often it's asked. Frogs and
// test rolls are never parents. With no dog of your own yet, or nobody else on yesterday's
// board, the day is a plain dog.

import { rollDailyDog, rollPuppy, isPuppyDay, hashString } from "./roll.js";
import { FROG } from "./content/index.js";
import { rollKey, listAll, yesterday } from "./keys.js";
import { exFor } from "./exes.js";
import { ownerRecord, discordLinkedTo } from "./accounts.js";
import { log } from "./log.js";

export const litterKey = (parent, date, puppy) => `litter:${parent}:${date}:${puppy}`;

const isParentRow = (row) => row && !row.test && row.breed !== FROG.breed;

// Where a player's kennel is, for anyone to see: by username when they have one, by
// Discord id for a Discord player without, and nowhere for an anonymous browser.
export async function publicKennel(env, player) {
  if (player.startsWith("discord-")) {
    const username = await discordLinkedTo(env, player.slice("discord-".length));
    return username ? `/kennel/${username}` : `/kennel/${player}`;
  }
  const owner = await ownerRecord(env, player);
  return owner?.username ? `/kennel/${owner.username}` : null;
}

// The two parents, or null for a plain day.
async function parentsFor(env, player, date) {
  const mine = (await listAll(env, `roll:${player}:`))
    .filter((k) => k.metadata?.date < date && isParentRow(k.metadata))
    .sort((a, b) => a.metadata.date.localeCompare(b.metadata.date))
    .at(-1);
  if (!mine) return null;

  const day = yesterday(date);
  const theirs = (await listAll(env, `day:${day}:`))
    .filter((k) => isParentRow(k.metadata) && k.name.slice(`day:${day}:`.length) !== player)
    .sort((a, b) => a.name.localeCompare(b.name));
  if (!theirs.length) return null;
  const other = theirs[hashString(`mate:${player}:${date}`) % theirs.length];
  const otherPlayer = other.name.slice(`day:${day}:`.length);

  const [myDog, theirDog] = await Promise.all([
    env.STORE.get(mine.name, "json"),
    env.STORE.get(rollKey(otherPlayer, day), "json"),
  ]);
  if (!myDog || !theirDog || myDog.frog || theirDog.frog) return null;
  const [myKennel, theirKennel] = await Promise.all([publicKennel(env, player), publicKennel(env, otherPlayer)]);
  return [
    { player, dog: myDog, owner: myDog.player || "", kennel: myKennel },
    { player: otherPlayer, dog: theirDog, owner: other.metadata.player || theirDog.player || "", kennel: theirKennel },
  ];
}

// Today's dog for a player who hasn't rolled yet: a plain dog, or on a puppy day a puppy.
// Either may come with a friend that left somebody else's dog for it (src/exes.js).
// Returns the parents too, and `exFrom`, the player that friend left, so the caller can
// record the litter and the breakup once the dog is stored.
export async function dealDog(env, player, date) {
  const ex = await exFor(env, player, date);
  const opts = ex ? { friend: ex.friend } : {};
  const extra = ex ? { exFrom: ex.from } : {};
  if (!isPuppyDay(player, date)) return { dog: rollDailyDog(player, date, opts), ...extra };
  let parents = null;
  try {
    parents = await parentsFor(env, player, date);
  } catch (err) {
    log.warn("litter.parents_failed", { player, date, err });
  }
  if (!parents) return { dog: rollDailyDog(player, date, opts), ...extra };
  return { dog: rollPuppy(player, date, parents, opts), parents, ...extra };
}

// Both parents' kennels list the puppy. Never fails the roll that made it.
export async function recordLitter(env, player, date, dog, parents, { name = "" } = {}) {
  if (!parents || dog.test) return;
  try {
    const kennel = await publicKennel(env, player);
    await Promise.all(parents.map((p) => env.STORE.put(litterKey(p.player, date, player), "", { metadata: {
      date,
      dog: dog.name,
      breed: dog.breed,
      score: dog.score,
      qualityEmoji: dog.qualityEmoji,
      parent: p.dog.name,
      owner: name || dog.player || "",
      kennel,
    } })));
  } catch (err) {
    log.warn("litter.record_failed", { player, date, err });
  }
}

// A kennel's Puppies shelf: every puppy its dogs have had, newest first.
export async function puppiesOf(env, player) {
  return (await listAll(env, `litter:${player}:`))
    .map((k) => k.metadata)
    .filter(Boolean)
    .sort((a, b) => b.date.localeCompare(a.date) || b.score - a.score);
}
