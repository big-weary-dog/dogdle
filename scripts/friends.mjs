// A contact sheet of every FRIEND species (src/content/friends.js), plain and shiny, drawn
// by the same public/friend.js the page and the card use. Pixel art has to be looked at.
//
//   node scripts/friends.mjs            -> friends.png
//   node scripts/friends.mjs out.png
//
// Open the PNG with the Read tool.

import { writeFileSync } from "fs";
import { RasterSurface } from "../src/raster.js";
import { drawText, fillRect } from "../src/draw.js";
import { drawFriend, friendSize } from "../public/friend.js";
import { FRIEND_SPECIES } from "../src/content/index.js";
import { encodePng } from "./lib/png.mjs";

const [out = "friends.png"] = process.argv.slice(2);
const PX = 8, PAD = 16, LABEL = 22;
const cell = Math.max(...FRIEND_SPECIES.map((s) => Math.max(...Object.values(friendSize(s))))) * PX + PAD * 2;
const sheet = new RasterSurface(FRIEND_SPECIES.length * cell, 2 * (cell + LABEL));
// Half on a dark ground and half on a light one: a friend has to read on both.
fillRect(sheet, 0, 0, sheet.width, cell + LABEL, [30, 41, 59]);
fillRect(sheet, 0, cell + LABEL, sheet.width, cell + LABEL, [186, 230, 253]);
const ctx = sheet.getContext();

FRIEND_SPECIES.forEach((species, i) => {
  [species.colors, species.shiny].forEach((colors, row) => {
    const { cols, rows } = friendSize(species);
    const x = i * cell + (cell - cols * PX) / 2;
    const y = row * (cell + LABEL) + (cell - rows * PX) / 2;
    drawFriend(ctx, { ...species, colors }, x, y, PX);
    drawText(sheet, "sm", `${species.name}${row ? " (shiny)" : ""} ${species.value > 0 ? "+" : ""}${species.value}`,
      i * cell + 8, row * (cell + LABEL) + cell + 12, row ? [30, 41, 59] : [226, 232, 240]);
  });
});

writeFileSync(out, encodePng(sheet.width, sheet.height, sheet.data));
console.log(`${out}: ${FRIEND_SPECIES.length} species, ${sheet.width}x${sheet.height}`);
