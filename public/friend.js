// Draws a dog's FRIEND (src/content/friends.js): a pixel sprite, one filled square per
// character. Shared by the web page and the card renderer, so it only uses fillStyle and
// fillRect, which both a canvas and the raster context in src/raster.js have.
//
// A dealt friend carries its own sprite and colours, so this needs no content table.

export const FRIEND_EMOJI = "👾";

const FIXED = { "#": "#1c1917", w: "#ffffff", k: "#111827" };

export const friendSize = (friend) => ({ cols: friend.sprite[0].length, rows: friend.sprite.length });

// "Shiny Blorbo the Glorp". ASCII only: the card's text atlas has nothing else.
export const friendLabel = (friend) => `${friend.shiny ? "Shiny " : ""}${friend.name} the ${friend.species}`;

// What the friend adds to the score: itself, plus everything it brought.
export const friendTotal = (friend) => friend.value + friend.traits.reduce((sum, t) => sum + t.value, 0);

const whose = ({ owner, breed }) => `${owner || "somebody"}'s ${breed}`;

// A friend that was on someone else's dog yesterday (src/exes.js), told from both sides:
// under the friend, and to the player it left.
export const exLine = (friend) => `Left ${whose(friend.ex)}`;
export const leftLine = (left) => `💔 ${left.friend} left you for ${whose(left)}, ${left.dog}.`;

// Top-left at (x, y), `px` pixels per sprite pixel. Runs of one colour go down as one rect.
export function drawFriend(ctx, friend, x, y, px) {
  const colors = { ...friend.colors, ...FIXED };
  friend.sprite.forEach((row, r) => {
    for (let c = 0; c < row.length;) {
      const ch = row[c];
      let end = c + 1;
      while (end < row.length && row[end] === ch) end++;
      if (colors[ch]) {
        ctx.fillStyle = colors[ch];
        ctx.fillRect(x + c * px, y + r * px, (end - c) * px, px);
      }
      c = end;
    }
  });
}

// The rows a friend adds under a dog's own on the page: itself, then each trait it
// brought. Being an ex has no `value`: it's not worth anything. On the card it's one row and a status box instead (src/card.js).
export const friendRows = (friend) => !friend ? [] : [
  { label: `${FRIEND_EMOJI} Friend: ${friendLabel(friend)}`, value: friend.value, friend: true },
  ...(friend.ex ? [{ label: `💔 ${exLine(friend)} for this`, friend: true, brought: true }] : []),
  ...friend.traits.map((t) => ({ label: `${t.emoji} ${t.text}`, value: t.value, friend: true, brought: true })),
];

// The page shows the sprite on a canvas one pixel per sprite pixel and lets CSS scale it
// up (image-rendering: pixelated), so it stays crisp at any stage size.
export function paintFriendCanvas(canvas, friend) {
  canvas.hidden = !friend;
  if (!friend) return;
  const { cols, rows } = friendSize(friend);
  canvas.width = cols;
  canvas.height = rows;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, cols, rows);
  drawFriend(ctx, friend, 0, 0, 1);
  canvas.title = friendLabel(friend);
}

// Friends bob like a virtual pet: up a pixel, down a pixel, no in-between.
export const FRIEND_BOB_MS = 360;
export const friendBob = (t) => Math.floor(t / FRIEND_BOB_MS) % 2;
