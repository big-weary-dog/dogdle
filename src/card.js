// Headless card renderer: turns a rolled dog into an animated GIF with no canvas and no
// DOM, so it can run inside a Worker for the Discord bot.
//
// It drives the same public/effects.js the web game uses, against the raster surface in
// raster.js. One renderer, two backends -- the alternative was a second implementation of
// every effect, which would drift the first time anyone added one.
//
// The card is a scene on the left and a trait sidebar on the right. The sidebar is static,
// so it is painted once into the base; only the scene is redrawn per frame.

import { RasterSurface } from "./raster.js";
import { paintWorld, createLayers } from "../public/effects.js";
import { GIFEncoder, quantize, applyPalette } from "../public/vendor/gifenc.js";
import { FROG } from "./content/index.js";
import { drawFriend, friendSize, friendLabel, friendTotal, friendBob, exLine } from "../public/friend.js";
import {
  drawText, drawEmoji, fillRect, blitSurface, hexToRgb, textWidth, fitText, wrapText,
  drawPhotoEllipse, decodePhoto, drawHero, drawShadow,
} from "./draw.js";

export const CARD = {
  width: 560,
  height: 320,
  sceneWidth: 300,
  frames: 12,
  delay: 120,
};

const PANEL = [17, 20, 27];
const ROW = [26, 31, 41];
const MUTED = [152, 161, 179];
const WHITE = [243, 244, 246];
const PUPPY = [249, 168, 212];
const FRIEND_ROW = [37, 31, 58];
const FRIEND_TEXT = [221, 214, 254];
const GREEN = [74, 222, 128];
const RED = [248, 113, 113];

const signed = (n) => (n > 0 ? `+${n}` : `${n}`);

// Where the dog sits in the scene, shared by the still and animated paths.
function drawDog(scene, photo, dog, sceneW, h, t = 0) {
  if (dog.frog) return drawFrog(scene, photo, dog, sceneW, h, t);
  if (!photo) return;
  drawPhotoEllipse(scene, photo, sceneW / 2, h * 0.46, sceneW * 0.74, h * 0.62, hexToRgb(dog.rarityColor));
}

// A frog hops in place: its photo if it has one, otherwise a big 🐸 from the atlas.
const HOP_MS = CARD.frames * CARD.delay / 2; // two hops a loop, so the GIF loops cleanly
function drawFrog(scene, photo, dog, sceneW, h, t) {
  const lift = Math.abs(Math.sin((t / HOP_MS) * Math.PI)) * h * 0.05;
  if (photo) {
    const drawnH = Math.min(h * 0.62, (sceneW * 0.74 * photo.height) / photo.width);
    const ground = h * 0.46 + drawnH / 2 + h * 0.03;
    drawShadow(scene, sceneW / 2, ground, sceneW * 0.24 - lift, h * 0.03, 0.4);
    drawPhotoEllipse(scene, photo, sceneW / 2, h * 0.46 - lift, sceneW * 0.74, h * 0.62, hexToRgb(dog.rarityColor));
    return;
  }
  const size = Math.round(h * 0.47);
  const ground = h * 0.5 + size * 0.42;
  drawShadow(scene, sceneW / 2, ground, size * 0.36 - lift, size * 0.07, 0.45);
  drawHero(scene, FROG.emoji, sceneW / 2, h * 0.5 - lift, size);
}

// A FRIEND stands at the dog's feet, bottom left, where the photo's ellipse has curved
// away (content/friends.js). Drawn after the dog and before the front effects, so rain
// falls on both of them.
const buddyAt = (friend, sceneW, h) => {
  const px = Math.max(2, Math.round(sceneW / 75));
  const { cols, rows } = friendSize(friend);
  return { px, x: Math.round(sceneW * 0.05), ground: Math.round(h * 0.955), w: cols * px, h: rows * px };
};

function drawBuddy(scene, ctx, friend, sceneW, h, t = 0) {
  if (!friend) return;
  const at = buddyAt(friend, sceneW, h);
  drawShadow(scene, at.x + at.w / 2, at.ground, at.w * 0.42, at.px * 1.2, 0.4);
  drawFriend(ctx, friend, at.x, at.ground - at.h - friendBob(t) * at.px, at.px);
}

// Beside it, its status box, the way a virtual pet has one: its name and what it's worth,
// then who it left, if it's an ex, and a line for each trait it brought. The sidebar is full of the dog, so this is where
// a friend's own numbers live; its sidebar row is their total. Drawn over the front
// effects, which would otherwise fog the text.
const STATS_LINE = 13;
const STATS_PAD = 6;
const STATS_ICON = 11;
const statsBox = (friend, sceneW, h) => {
  const at = buddyAt(friend, sceneW, h);
  const x = at.x + at.w + 7;
  const height = (1 + (friend.ex ? 1 : 0) + friend.traits.length) * STATS_LINE + STATS_PAD * 2 - 2;
  return { x, y: at.ground + 4 - height, w: sceneW - x - 6, h: height };
};
// Room for one line of a friend trait, which is what content/friends.js writes to. The
// box starts where the sprite ends, and every sprite is 14 wide (the content tests say so).
const ANY_FRIEND = { sprite: [".".repeat(14)], traits: [] };
export const friendTraitRoom = (value, sceneW = CARD.sceneWidth) =>
  statsBox(ANY_FRIEND, sceneW, CARD.height).w - STATS_PAD * 2 - STATS_ICON - 5 - textWidth("sm", signed(value)) - 5;

const ascii = (s) => String(s || "").replace(/[^\x20-\x7e]/g, "").replace(/ +/g, " ").trim();

function drawBuddyStats(scene, ctx, friend, sceneW, h) {
  if (!friend) return;
  const box = statsBox(friend, sceneW, h);
  ctx.fillStyle = "rgba(76, 61, 125, 0.95)";
  ctx.fillRect(box.x - 1, box.y - 1, box.w + 2, box.h + 2);
  ctx.fillStyle = "rgba(13, 15, 22, 0.94)";
  ctx.fillRect(box.x, box.y, box.w, box.h);

  const left = box.x + STATS_PAD, right = box.x + box.w - STATS_PAD;
  const line = (n, icon, text, value, color) => {
    const baseline = box.y + STATS_PAD + 9 + n * STATS_LINE;
    const valueText = value === null ? "" : signed(value);
    const valueW = textWidth("sm", valueText);
    if (icon) drawEmoji(scene, icon, left, baseline - 9.5, STATS_ICON);
    const textX = icon ? left + STATS_ICON + 5 : left;
    drawText(scene, "sm", text, textX, baseline, color, right - valueW - 5 - textX);
    drawText(scene, "sm", valueText, right - valueW, baseline, value > 0 ? GREEN : value < 0 ? RED : MUTED);
  };
  line(0, null, friendLabel(friend), friend.value, FRIEND_TEXT);
  // A player's name can hold anything; what the atlas can't draw is dropped.
  if (friend.ex) line(1, "💔", exLine({ ex: { ...friend.ex, owner: ascii(friend.ex.owner) } }), null, MUTED);
  const first = friend.ex ? 2 : 1;
  friend.traits.forEach((t, i) => line(i + first, t.emoji, t.text, t.value, WHITE));
}

// One row per scoring thing, so the rows visibly add up to the number above them. The
// breed only earns a row once it's worth something -- a common breed scores nothing and
// a row of zero would be noise on every second card. A friend is one row, worth everything
// it adds; its status box in the scene has the breakdown.
export function cardRows(dog) {
  return [
    ...(dog.frog ? [{ emoji: FROG.emoji, text: FROG.row, value: dog.breedValue }]
      : dog.breedValue ? [{ emoji: "🧬", text: dog.breed, value: dog.breedValue }] : []),
    { emoji: dog.background.emoji, text: dog.background.name, value: dog.background.value },
    ...dog.modifiers.map((m) => ({ emoji: m.emoji, text: m.text, value: m.value })),
    ...(dog.friend ? [{ friend: dog.friend, text: `Friend: ${friendLabel(dog.friend)}`, value: friendTotal(dog.friend) }] : []),
  ];
}

export function paintSidebar(surface, dog, x, width, height) {
  fillRect(surface, x, 0, width, height, PANEL);

  const pad = SIDEBAR_PAD;
  const left = x + pad;
  const inner = width - pad * 2;

  // Header: the dog, its breed, and the verdict.
  drawText(surface, "lg", dog.name, left, 26, WHITE, inner - 4);
  // A puppy names its parents where the rarity would go (src/litter.js).
  const [ma, pa] = dog.puppy?.parents ?? [];
  drawText(surface, "sm", dog.puppy ? `${dog.breed} pup of ${ma.name} x ${pa.name}` : `${dog.breed} · ${dog.rarityLabel}`,
    left, 42, dog.puppy ? PUPPY : MUTED, inner - 4);

  const quality = hexToRgb(dog.qualityColor);
  const scoreText = signed(dog.score);
  drawText(surface, "md", dog.qualityLabel, left, 62, quality, inner - textWidth("lg", scoreText) - 3);
  drawText(surface, "lg", scoreText, x + width - pad - textWidth("lg", scoreText), 64, quality);

  fillRect(surface, left, 72, inner, 1, [38, 43, 54]);

  const rows = cardRows(dog);
  const { rowH, lines } = layoutRows(rows, width, height);
  const ctx = surface.getContext();
  const emojiSize = Math.min(16, rowH - 6);

  let y = ROWS_TOP;
  rows.forEach((row, i) => {
    const extra = (lines[i].length - 1) * LINE_H;
    if (y + rowH + extra > height) return;
    const boxH = rowH - 3 + extra;
    fillRect(surface, left, y, inner, boxH, row.friend ? FRIEND_ROW : ROW);

    const valueText = signed(row.value);
    const valueW = textWidth("sm", valueText);
    const color = row.value > 0 ? GREEN : row.value < 0 ? RED : MUTED;
    const baseline = y + boxH / 2 + 2.5;

    if (row.friend) {
      // The friend's own row wears the friend, at a whole number of pixels per pixel.
      const { cols, rows: tall } = friendSize(row.friend);
      const px = Math.max(1, Math.floor(emojiSize / Math.max(cols, tall)));
      drawFriend(ctx, row.friend, Math.round(left + 4 + (emojiSize - cols * px) / 2),
        Math.round(y + (boxH - tall * px) / 2), px);
    } else {
      drawEmoji(surface, row.emoji, left + 4, y + (boxH - emojiSize) / 2, emojiSize);
    }
    lines[i].forEach((line, n) => {
      drawText(surface, "sm", line, left + emojiSize + 9, baseline - extra / 2 + n * LINE_H, row.friend ? FRIEND_TEXT : WHITE);
    });
    drawText(surface, "sm", valueText, left + inner - valueW - 5, baseline, color);
    y += rowH + extra;
  });
}

const SIDEBAR_PAD = 12;
const ROWS_TOP = 82;

const LINE_H = 13; // the second line of a wrapped name
const MIN_ROW_H = 19; // below this the emoji stops being legible

// Room for the trait name: the row, less the emoji, the value column and the gaps.
const textRoom = (inner, value) => inner - 16 - textWidth("sm", signed(value)) - 20;

// Lays the sidebar out so the names aren't cut off: the joke is usually at the end of the
// line, so a trimmed trait is a trait with no punchline. A long name gets a second line,
// and the rows share what height is left. If a card has more long names than room, the
// ones that overflow least go back to one trimmed line until everything fits.
export function layoutRows(rows, width = CARD.width - CARD.sceneWidth, height = CARD.height) {
  const inner = width - SIDEBAR_PAD * 2;
  const available = height - ROWS_TOP - 8;
  const lines = rows.map((row) => wrapText("sm", row.text, textRoom(inner, row.value), 2));
  const rowHeight = () => {
    const extra = lines.reduce((n, l) => n + (l.length - 1) * LINE_H, 0);
    return Math.min(26, Math.floor((available - extra) / Math.max(rows.length, 1)));
  };

  while (rowHeight() < MIN_ROW_H) {
    const wrapped = rows
      .map((row, i) => ({ i, over: textWidth("sm", row.text) - textRoom(inner, row.value) }))
      .filter(({ i }) => lines[i].length > 1)
      .sort((a, b) => a.over - b.over);
    if (!wrapped.length) break;
    const { i } = wrapped[0];
    lines[i] = [fitText("sm", rows[i].text, textRoom(inner, rows[i].value))];
  }

  return { rowH: rowHeight(), lines };
}

// `photo` is the JPEG's bytes, or one already decoded (decodePhoto) by a caller that needs
// to know whether it worked.
const photoOf = (photo) => (!photo ? null : photo.data && photo.width ? photo : decodePhoto(photo));

// Composes a single still card -- the same pipeline as the GIF, minus the animation.
// Used by tests and for eyeballing the layout.
export function composeCard(dog, opts = {}) {
  const w = opts.width ?? CARD.width;
  const h = opts.height ?? CARD.height;
  const sceneW = opts.sceneWidth ?? CARD.sceneWidth;

  const card = new RasterSurface(w, h);
  const scene = new RasterSurface(sceneW, h);
  const ctx = scene.getContext();
  const effects = [dog.background.effect, ...dog.modifiers.map((m) => m.effect)];

  paintWorld(ctx, sceneW, h, dog.background);
  const back = createLayers(effects, "back");
  const front = createLayers(effects, "front");
  const photo = photoOf(opts.photo);

  for (let f = 0; f < (opts.settle ?? 6); f++) {
    for (const l of back) l.draw(ctx, sceneW, h, 120, f * 120);
  }
  drawDog(scene, photo, dog, sceneW, h);
  drawBuddy(scene, ctx, dog.friend, sceneW, h);
  for (let f = 0; f < (opts.settle ?? 6); f++) {
    for (const l of front) l.draw(ctx, sceneW, h, 120, f * 120);
  }
  drawBuddyStats(scene, ctx, dog.friend, sceneW, h);

  blitSurface(card, scene, 0, 0);
  paintSidebar(card, dog, sceneW, w - sceneW, h);
  return card;
}

export function renderCardGif(dog, opts = {}) {
  const w = opts.width ?? CARD.width;
  const h = opts.height ?? CARD.height;
  const sceneW = opts.sceneWidth ?? CARD.sceneWidth;
  const frames = opts.frames ?? CARD.frames;
  const delay = opts.delay ?? CARD.delay;

  const card = new RasterSurface(w, h);
  const scene = new RasterSurface(sceneW, h);
  const ctx = scene.getContext();

  const effects = [dog.background.effect, ...dog.modifiers.map((m) => m.effect)];
  const back = createLayers(effects, "back");
  const front = createLayers(effects, "front");

  // The world never changes between frames and painting it is the most expensive thing
  // here, so paint it once and copy the buffer per frame.
  paintWorld(ctx, sceneW, h, dog.background);
  const sceneBase = scene.data.slice();
  const photo = photoOf(opts.photo);

  paintSidebar(card, dog, sceneW, w - sceneW, h);

  const gif = GIFEncoder();
  let palette = null;
  let t = 0;

  for (let f = 0; f < frames; f++) {
    scene.data.set(sceneBase);
    // Back effects sit behind the dog, front effects pass in front of it.
    for (const layer of back) layer.draw(ctx, sceneW, h, delay, t);
    drawDog(scene, photo, dog, sceneW, h, t);
    drawBuddy(scene, ctx, dog.friend, sceneW, h, t);
    for (const layer of front) layer.draw(ctx, sceneW, h, delay, t);
    drawBuddyStats(scene, ctx, dog.friend, sceneW, h);
    t += delay;

    blitSurface(card, scene, 0, 0);

    // One palette for the whole animation compresses far better than one per frame.
    if (!palette) palette = quantize(card.data, 256);
    gif.writeFrame(applyPalette(card.data, palette), w, h, { palette, delay });
  }

  gif.finish();
  return gif.bytes();
}
