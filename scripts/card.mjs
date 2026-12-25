// Renders the Discord card for a given player and day, offline, to see what a change to
// the content or the renderer actually looks like. There's no network here, so a dog's
// photo slot is empty -- which is also exactly what a card looks like when Dog CEO is
// down. Frogs are the exception: their photos are ours, in public/frogs/.
//
//   node scripts/card.mjs                           three sample players -> card-*.gif
//   node scripts/card.mjs alice,bob 2026-09-22      those players on that day
//   node scripts/card.mjs alice --frog              whatever alice was, as a frog
//   node scripts/card.mjs alice --friend            whatever alice was, with a FRIEND
//   node scripts/card.mjs alice --ex                the same, and it left Kevin's dog for her
//
// The output is an animated GIF; open it with the Read tool to see the first frame.

import { readFileSync, writeFileSync } from "fs";
import { renderCardGif, CARD } from "../src/card.js";
import { rollDailyDog, today } from "../src/roll.js";
import { frogPhoto } from "../src/photo.js";

const args = process.argv.slice(2);
const frog = { ...(args.includes("--frog") ? { frog: true } : {}), ...(args.includes("--friend") || args.includes("--ex") ? { friend: true } : {}) };
const [playerArg = "sample-1,sample-2,sample-3", date = today()] = args.filter((a) => !a.startsWith("--"));

for (const player of playerArg.split(",")) {
  const dog = rollDailyDog(player, date, frog);
  if (args.includes("--ex") && dog.friend) dog.friend.ex = { owner: "Kevin", dog: "Biscuit", breed: "Labrador Retriever" };
  const started = process.hrtime.bigint();
  const frogPath = dog.frog && frogPhoto(dog);
  const gif = renderCardGif(dog, frogPath ? { photo: readFileSync(`public${frogPath}`) } : {});
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  const out = `card-${player}.gif`;
  writeFileSync(out, Buffer.from(gif));

  const traits = dog.modifiers.map((m) => `${m.emoji} ${m.text} (${m.value > 0 ? "+" : ""}${m.value})`);
  console.log(`${out}: ${dog.name} the ${dog.breed} in ${dog.background.name}${frogPath ? ` (${frogPath})` : ""}`);
  console.log(`  ${dog.qualityEmoji} ${dog.qualityLabel} ${dog.score}  |  ${ms.toFixed(0)} ms, ${(gif.length / 1024).toFixed(0)} KB`);
  for (const t of traits) console.log(`  ${t}`);
  if (dog.friend) {
    const f = dog.friend;
    console.log(`  friend: ${f.shiny ? "shiny " : ""}${f.name} the ${f.species} (${f.value > 0 ? "+" : ""}${f.value})`);
    for (const t of f.traits) console.log(`    ${t.emoji} ${t.text} (${t.value > 0 ? "+" : ""}${t.value})`);
  }
}
console.log(`\n${CARD.width}x${CARD.height}`);
