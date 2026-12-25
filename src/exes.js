// Ex-friends: a FRIEND (content/friends.js) doesn't always stay. The day after it turned
// up, it may leave its dog for somebody else's.
//
//   ex:<day it was yours>:<player it left>   empty value, who it left for in metadata;
//                                            expires, since nobody asks about it for long
//
// Two draws, each with its own hash. The friend decides whether it's the leaving kind, and
// today's dog whether it's the sort friends leave for. The first is what keeps this from
// running away: only half of yesterday's friends can ever move, so on the busiest board
// there are at most twice as many friends about as new ones alone would make.
//
// The friend goes as it was dealt -- name, species, shine, traits and all -- and yesterday's
// dog keeps its copy, score included: rolls are immutable, grief is not. The record is what
// stops one friend leaving for two people; two pulls in the same moment can still both get
// it, which is between them.

import { isFrogDay, isFriendDay, hashString, mulberry32 } from "./roll.js";
import { listAll, rollKey, yesterday } from "./keys.js";
import { friendLabel } from "../public/friend.js";
import { log } from "./log.js";

export const LEAVES_CHANCE = 1 / 2; // a friend is the leaving kind
export const POACH_CHANCE = 1 / 3; // a dog is worth leaving for
const EX_TTL_SECONDS = 3 * 24 * 60 * 60;

export const exKey = (day, player) => `ex:${day}:${player}`;

const chance = (key) => mulberry32(hashString(key))();
export const isLeaving = (player, day) => chance(`leaves:${player}:${day}`) < LEAVES_CHANCE;
// A dog with a friend of its own that day isn't looking, and nothing befriends a frog.
export const isPoachDay = (player, date) =>
  !isFrogDay(player, date) && !isFriendDay(player, date) && chance(`poach:${player}:${date}`) < POACH_CHANCE;

// The friend leaving somebody for this player's dog today, or null. `from` is the private
// id of whoever it left, for recordEx only; `friend.ex` is what may be shown.
export async function exFor(env, player, date) {
  if (!isPoachDay(player, date)) return null;
  try {
    const day = yesterday(date);
    const prefix = `day:${day}:`;
    const leaving = (await listAll(env, prefix))
      .filter((k) => k.metadata?.friend && !k.metadata.test)
      .map((k) => ({ from: k.name.slice(prefix.length), row: k.metadata }))
      .filter(({ from }) => from !== player && isLeaving(from, day))
      .sort((a, b) => a.from.localeCompare(b.from));
    if (!leaving.length) return null;

    const gone = new Set((await listAll(env, `ex:${day}:`)).map((k) => k.name.slice(`ex:${day}:`.length)));
    const free = leaving.filter(({ from }) => !gone.has(from));
    if (!free.length) return null;
    const { from, row } = free[hashString(`ex:${player}:${date}`) % free.length];
    const dog = await env.STORE.get(rollKey(from, day), "json");
    if (!dog?.friend) return null;
    return { from, friend: { ...dog.friend, ex: { owner: row.player || dog.player || "", dog: dog.name, breed: dog.breed } } };
  } catch (err) {
    log.warn("ex.pick_failed", { player, date, err });
    return null;
  }
}

// Tells whoever was left. Never fails the roll that did it.
export async function recordEx(env, date, dog, from, { name = "" } = {}) {
  if (!from || !dog.friend || dog.test) return;
  try {
    await env.STORE.put(exKey(yesterday(date), from), "", {
      expirationTtl: EX_TTL_SECONDS,
      metadata: { friend: friendLabel(dog.friend), owner: name || dog.player || "", dog: dog.name, breed: dog.breed },
    });
  } catch (err) {
    log.warn("ex.record_failed", { date, err });
  }
}

// `{ left: { friend, owner, dog, breed } }` if yesterday's friend has left this player for
// someone by now, else `{}`. Read live and never stored on a roll: it can happen after
// they've pulled.
export async function leftBy(env, player, date) {
  try {
    const { metadata } = await env.STORE.getWithMetadata(exKey(yesterday(date), player));
    return metadata ? { left: metadata } : {};
  } catch (err) {
    log.warn("ex.read_failed", { player, date, err });
    return {};
  }
}
