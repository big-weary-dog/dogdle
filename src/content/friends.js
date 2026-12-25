// Dogdle Friends (TM). About one dog in fifteen turns up with a FRIEND: a small, stupid
// creature of no known species that stands next to it, has a name, and has opinions.
//
// A friend is a trait with a body. It scores like one -- the species is worth something,
// and so is each of the one to three traits it brings from its own table below -- and it
// is drawn into the scene from the pixel sprite here, by public/friend.js, on the web page
// and the card alike.
//
// A friend never tilts the average dog: the species values sum to zero and so do the
// friend traits, and both are picked evenly, so having a friend is worth 0 on average. The
// tests hold both sums at exactly zero. Add a +2, add a -2.
//
// Whether a dog has a friend is decided by its own hash, apart from the dog's generator,
// so friends arriving re-dealt nothing about any dog. Frogs don't get one.

export const FRIEND_CHANCE = 1 / 15;
// A shiny one is a different colour. It is not worth anything. That's the point of them.
export const FRIEND_SHINY_CHANCE = 1 / 16;

export const FRIEND_TRAIT_COUNT_MIN = 1;
export const FRIEND_TRAIT_COUNT_MAX = 3;

// Sprites are rows of one character per pixel, all rows the same width:
//
//   .  nothing        #  outline        w  eye white      k  pupil
//   a  body           b  body shade     c  accent
//
// `colors` fills in a, b and c; `shiny` is the same three for a shiny one. A dealt friend
// carries its sprite and colours with it, so redrawing a species later changes future
// friends only. Picked by index, so the list is sorted by key on export.
export const FRIEND_SPECIES = [
  { key: "glorp", name: "Glorp", value: 1,
    colors: { a: "#4ade80", b: "#16a34a", c: "#fde047" }, shiny: { a: "#f472b6", b: "#be185d", c: "#67e8f9" },
    sprite: [
      "......##......",
      ".....#cc#.....",
      ".....#cc#.....",
      "......##......",
      "......#.......",
      "....######....",
      "..##aaaaaa##..",
      ".#aaaaaaaaaa#.",
      ".#awkaaaawka#.",
      ".#awkaaaawka#.",
      "#aaaaa##aaaaa#",
      "#baaaaaaaaaab#",
      "#bbbaaaaaabbb#",
      ".############.",
    ] },
  { key: "eggling", name: "Eggling", value: 2,
    colors: { a: "#fef3c7", b: "#fcd34d", c: "#fb923c" }, shiny: { a: "#e0f2fe", b: "#7dd3fc", c: "#f472b6" },
    sprite: [
      ".....####.....",
      "....#aaaa#....",
      "...#aaaaaa#...",
      "..#aaaaaaaa#..",
      "..#aaaaaaaa#..",
      ".#aakaaaakaa#.",
      ".#aakaaaakaa#.",
      ".#acaa##aaca#.",
      ".#bbabbbabbb#.",
      ".#bbbbbbbbbb#.",
      "..#bbbbbbbb#..",
      "...########...",
      "...#c#..#c#...",
      "..##c#..#c##..",
    ] },
  { key: "shroomp", name: "Shroomp", value: -1,
    colors: { a: "#ef4444", b: "#fef3c7", c: "#ffffff" }, shiny: { a: "#8b5cf6", b: "#fef3c7", c: "#fde047" },
    sprite: [
      "....######....",
      "..##aaccaa##..",
      ".#aaaaccaaaa#.",
      "#accaaaaaacca#",
      "#accaaaaaaaaa#",
      "#aaaaaccaaaaa#",
      ".############.",
      "...#bbbbbb#...",
      "...#bkbbkb#...",
      "...#bkbbkb#...",
      "...#bbbbbb#...",
      "...#bb##bb#...",
      "...#bbbbbb#...",
      "....######....",
    ] },
  { key: "toastling", name: "Toastling", value: 1,
    colors: { a: "#fcd9a0", b: "#b45309", c: "#fde047" }, shiny: { a: "#fbcfe8", b: "#db2777", c: "#fde047" },
    sprite: [
      "..###....###..",
      ".#bbb####bbb#.",
      "#baaaaaaaaaab#",
      "#baaaaaaaaaab#",
      ".#baaaaaaaab#.",
      ".#bakaaaakab#.",
      ".#bakaaaakab#.",
      ".#baaaaaaaab#.",
      ".#baa#aa#aab#.",
      ".#baaa##aaab#.",
      ".#baaccccaab#.",
      ".#baaaaaaaab#.",
      ".#bbbbbbbbbb#.",
      "..##########..",
    ] },
  { key: "bleeb", name: "Bleeb", value: -2,
    colors: { a: "#a78bfa", b: "#6d28d9", c: "#f472b6" }, shiny: { a: "#fbbf24", b: "#b45309", c: "#22d3ee" },
    sprite: [
      ".#..........#.",
      "#b#........#b#",
      "#ab#......#ba#",
      "#aab######baa#",
      ".#aaaaaaaaaa#.",
      ".#aaawwwwaaa#.",
      ".#aawwkkwwaa#.",
      ".#aawwkkwwaa#.",
      ".#aaawwwwaaa#.",
      ".#aaaaaaaaaa#.",
      "..#aa#cc#aa#..",
      "..#baaaaaab#..",
      "...##bbbb##...",
      ".....####.....",
    ] },
  { key: "pebbl", name: "Pebbl", value: 0,
    colors: { a: "#a8a29e", b: "#78716c", c: "#d6d3d1" }, shiny: { a: "#fcd34d", b: "#d97706", c: "#fef9c3" },
    sprite: [
      "..............",
      "..............",
      "..............",
      "....#####.....",
      "..##acccc##...",
      ".#aacaaaaaa#..",
      ".#aaaaaaaaaa#.",
      "#aaakaaaakaa#.",
      "#aaaaaaaaaaab#",
      "#aaaa####aabb#",
      "#baaaaaaaabbb#",
      "#bbbaaaabbbbb#",
      ".#bbbbbbbbbb#.",
      "..##########..",
    ] },
  { key: "spookle", name: "Spookle", value: -1,
    colors: { a: "#f1f5f9", b: "#cbd5e1", c: "#f9a8d4" }, shiny: { a: "#a7f3d0", b: "#34d399", c: "#fde047" },
    sprite: [
      "....######....",
      "..##aaaaaa##..",
      ".#aaaaaaaaaa#.",
      ".#aaaaaaaaaa#.",
      "#aakkaaaakkaa#",
      "#aakkaaaakkaa#",
      "#aaaaaaaaaaaa#",
      "#acaaa##aaaca#",
      "#aaaaa##aaaaa#",
      "#aaaaaaaaaaab#",
      "#aaaaaaaaaabb#",
      "#baaabaaabaab#",
      "#b#bb#bb#bb#b#",
      ".#.##.##.##.#.",
    ] },
  { key: "legfish", name: "Legfish", value: 0,
    colors: { a: "#38bdf8", b: "#0369a1", c: "#fb923c" }, shiny: { a: "#fb7185", b: "#9f1239", c: "#a3e635" },
    sprite: [
      "..............",
      "......###.....",
      ".....#ccc#....",
      "#...#######...",
      "##.#aaaaaaa#..",
      "#c#aaaaaawka#.",
      "#ccaaaaaawka#.",
      "#c#aabaaaaaa#.",
      "##.#abbaa###..",
      "#...#aaaaa#...",
      ".....#####....",
      ".....#..#.....",
      ".....#..#.....",
      "....##.##.....",
    ] },
].sort((a, b) => a.key.localeCompare(b.key));

// Picked by index like dog names, so the list is sorted on export.
export const FRIEND_NAMES = [
  "Blorbo", "Mr. Beans", "Gub", "Pim", "Wiggles", "Nubs", "Skronk", "Bip", "Mimbo",
  "Dr. Pickle", "Squeeb", "Tony", "Greg", "Lumpus", "Zorp", "Bean 2", "Flarn", "Susan",
  "Kevin", "Plip", "Oobie", "Morb", "Tiny Dave", "Gloob", "Wendell", "Unit 7",
].sort();

// Never mixed into the dog traits, and no effects: a friend is small. So is its status box
// on the card, which fits one short line per trait -- the tests measure every text against
// it, so keep these to about 28 characters. The same rule as everywhere else applies: never
// delete one, mark it `obsolete: true`. Every emoji here has to be in the atlas.
export const FRIEND_TRAITS = [
  { text: "Carries the dog's leash", emoji: "🪢", value: 2, category: "friend", effect: null },
  { text: "Evolved once. Nobody saw.", emoji: "✨", value: 1, category: "friend", effect: null },
  { text: "Knows where the treats are", emoji: "🍪", value: 3, category: "friend", effect: null },
  { text: "Pays rent", emoji: "💵", value: 4, category: "friend", effect: null },
  { text: "Level 100", emoji: "💯", value: 5, category: "friend", effect: null },
  { text: "Holds the door", emoji: "🚪", value: 1, category: "friend", effect: null },
  { text: "Shares its snacks", emoji: "🥨", value: 2, category: "friend", effect: null },
  { text: "Does the dog's taxes", emoji: "🧾", value: 3, category: "friend", effect: null },
  { text: "Glows faintly at night", emoji: "💡", value: 1, category: "friend", effect: null },
  { text: "Beeps when happy. Often.", emoji: "🔔", value: 1, category: "friend", effect: null },
  { text: "Hungry every four minutes", emoji: "⏲️", value: -3, category: "friend", effect: null },
  { text: "Died twice. Came back.", emoji: "💀", value: -2, category: "friend", effect: null },
  { text: "Beeps until you press B", emoji: "🔊", value: -2, category: "friend", effect: null },
  { text: "Poops on the screen", emoji: "💩", value: -3, category: "friend", effect: null },
  { text: "Fainted. Needs carrying.", emoji: "😴", value: -2, category: "friend", effect: null },
  { text: "Refuses to evolve", emoji: "🚫", value: -1, category: "friend", effect: null },
  { text: "Battery at 3%", emoji: "🪫", value: -2, category: "friend", effect: null },
  { text: "Teaches the dog bad words", emoji: "🗯️", value: -3, category: "friend", effect: null },
  { text: "Not on the lease", emoji: "📝", value: -1, category: "friend", effect: null },
  { text: "Bites. It's a small bite.", emoji: "🦷", value: -1, category: "friend", effect: null },
  { text: "Unclear what it eats", emoji: "❓", value: -2, category: "friend", effect: null },
  { text: "Same level since 1997", emoji: "📼", value: -1, category: "friend", effect: null },
  { text: "Came in the dog's box", emoji: "📦", value: 0, category: "friend", effect: null },
  { text: "Knows one move. It's a wave.", emoji: "👋", value: 0, category: "friend", effect: null },
].sort((a, b) => a.text.localeCompare(b.text));
