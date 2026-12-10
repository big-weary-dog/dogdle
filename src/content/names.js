// Dog names. Flat pick, no weighting -- a legendary breed is as likely to be called Gary
// as Marlowe, which is most of the joke.
//
// Three registers, deliberately mixed: names a dog would actually have, food, and the
// name of a man who does your taxes.
//
// The hand-picked pool below is joined by DOG_NAMES (dog-names.js): a few thousand names
// off real licensed dogs, so a kennel rarely holds the same name twice. Real dogs are
// already called Gary and Meatball, so the registers survive the dilution.
//
// Sorted on export, like the traits and the scenes: a name is picked by index, so without
// this the order they happen to sit in below decides which dog is called what, and adding
// one in the middle re-deals every future name. Grouped here for reading, not for the
// generator.

import { DOG_NAMES } from "./dog-names.js";

const POOL = [
  "Bailey", "Maple", "Kevin", "Biscuit", "Pickle", "Waffles", "Moose", "Nugget",
  "Olive", "Bruno", "Daisy", "Tank", "Pepper", "Gus", "Luna", "Bean",
  "Rufus", "Mochi", "Cooper", "Noodle", "Winston", "Sadie", "Bagel", "Hazel",
  "Diesel", "Peanut", "Murphy", "Willow", "Otis", "Juniper", "Chico", "Banjo",
  "Roscoe", "Clementine", "Barkley", "Ziggy", "Poppy", "Duke", "Marbles", "Scout",
  "Gravy", "Tofu", "Archie", "Pumpkin", "Wanda", "Bandit", "Cheeto", "Sprout",
  "Doug", "Pretzel", "Ramona", "Chunk", "Sasha", "Meatball", "Frankie", "Butters",
  "Mortimer", "Zelda", "Beans", "Hank", "Pancake", "Greta", "Tater", "Jellybean",
  "Wendell", "Cinnamon", "Bosco", "Fig", "Rupert", "Marlowe", "Kiwi", "Turnip",
  "Gizmo", "Clover", "Sheldon", "Dumpling", "Enzo", "Birdie", "Chowder", "Mabel",
  "Todd", "Linda", "Gary", "Deborah", "Kyle", "Brenda", "Steve", "Carol",

  // proper dog names
  "Copper", "Juno", "Remy", "Nala", "Koda", "Ranger", "Sable", "Wren",
  "Rowan", "Bramble", "Thistle", "Sorrel", "Ash", "Pip", "Nell", "Bodie",
  "Tilly", "Rueben", "Sully", "Maisie", "Baxter", "Nixie", "Odin", "Fern",
  "Quibble", "Puddle", "Fennel", "Wombat", "Radish", "Parsnip", "Nettle", "Acorn",
  "Walrus", "Barnacle", "Gopher", "Stoat", "Marmot", "Caper", "Brambleberry", "Thimble",
  "Pipsqueak", "Ragamuffin", "Bamboozle", "Doodlebug",

  // food
  "Brisket", "Custard", "Gumbo", "Pierogi", "Churro", "Miso", "Nacho", "Pesto",
  "Crouton", "Muffin", "Grits", "Cornbread", "Marmalade", "Truffle", "Wasabi", "Ziti",
  "Rhubarb", "Sorbet", "Tahini", "Crumpet", "Dill", "Scallion",
  "Brioche", "Focaccia", "Cannoli", "Tiramisu", "Baklava", "Falafel", "Samosa", "Empanada",
  "Tamale", "Strudel", "Bratwurst", "Meatloaf", "Casserole", "Risotto", "Polenta", "Pastrami",
  "Salami", "Mortadella", "Provolone", "Gorgonzola", "Ricotta", "Tortellini",
  "Rigatoni", "Couscous", "Edamame", "Tempura", "Onigiri", "Takoyaki", "Sourdough",
  "Pumpernickel", "Cornichon", "Relish", "Horseradish", "Mustard", "Kolache",

  // a man who does your taxes
  "Janet", "Barry", "Cheryl", "Dennis", "Sandra", "Gerald", "Pauline", "Trevor",
  "Denise", "Roger", "Sheila", "Norman", "Lorraine", "Keith", "Yvonne", "Craig",
  "Kenneth", "Duane", "Myron", "Lester", "Virgil", "Lyle", "Dwight", "Irving",
  "Phyllis", "Mildred", "Edna", "Muriel", "Bertha", "Bernice", "Maureen", "Patricia",
  "Barbara", "Susan", "Diane", "Marsha", "Pamela", "Rhonda", "Dolores", "Geraldine",
  "Lois", "Eunice", "Beryl",
];

export const NAMES = [...POOL, ...DOG_NAMES].sort((a, b) => a.localeCompare(b));
