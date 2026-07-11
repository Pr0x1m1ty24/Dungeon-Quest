// =============================================================================
// DUNGEON QUEST -- game.js
// =============================================================================
// This single file contains the whole game. There's no build step and no
// framework -- just the browser's built-in Canvas 2D API and plain JS.
//
// The big picture, if you're new to game programming:
//
//   1. We draw everything on an HTML5 <canvas> using a "2D context" (ctx),
//      which gives us drawing commands like ctx.fillRect() and ctx.drawImage().
//   2. All game data lives in plain JavaScript objects: `player` is an object
//      with x/y/health/etc, `rooms` is a grid of room objects, each room has
//      an array of enemy objects, potion objects, and dropped item objects.
//   3. requestAnimationFrame() calls our gameLoop() function on every screen
//      refresh (usually ~60 times per second). Each call we:
//        a) UPDATE   -- move things, check collisions, apply damage, etc.
//        b) RENDER   -- clear the canvas and redraw everything in its new
//                       position.
//      This "update, then render" pattern is the heartbeat of almost every
//      real-time game, from Pong to modern 3D titles.
//   4. Movement uses "delta time" (dt): the number of seconds since the last
//      frame. Multiplying speed * dt means the player moves at the same
//      real-world speed whether the game runs at 30fps or 144fps.
//
// The file is split into labeled sections -- use your editor's search to
// jump to "SECTION" headers.
// =============================================================================


// -----------------------------------------------------------------------------
// SECTION 1: Configuration constants
// -----------------------------------------------------------------------------
// Keeping "tunable numbers" in one place at the top makes the game easy to
// rebalance later without hunting through the code.

const GRID_SIZE = 3;          // 3x3 grid of rooms
const ROOM_WIDTH = 800;       // must match the <canvas width="..."> in index.html
const ROOM_HEIGHT = 600;      // must match the <canvas height="..."> in index.html
const WALL_THICKNESS = 24;    // how thick the stone walls are, in pixels
const DOOR_SIZE = 140;        // width of the gap in a wall where a door connects rooms

const PLAYER_SIZE = 32;
const PLAYER_SPEED = 220;               // pixels per second
const PLAYER_BASE_HEALTH = 100;
const PLAYER_BASE_ATTACK = 15;
const INVINCIBILITY_MS = 900;           // i-frames after being hit
const ATTACK_COOLDOWN_MS = 380;         // time between sword swings
const ATTACK_DURATION_MS = 160;         // how long the sword hitbox stays active
const ATTACK_RANGE = 40;                // how far the sword reaches
const ATTACK_THICKNESS = 26;            // how wide the sword hitbox is

const ENEMY_SIZE = 30;
const ENEMY_HEALTH = 40;
const ENEMY_ATTACK = 8;
const ENEMY_XP = 25;
const ENEMY_SPEED_MIN = 70;
const ENEMY_SPEED_MAX = 130;
const ENEMY_MIN_COUNT = 1;
const ENEMY_MAX_COUNT = 4;              // random count is between MIN and MAX, inclusive

const BOSS_SIZE = 56;
const BOSS_HEALTH = 400;
const BOSS_ATTACK = 22;
const BOSS_XP = 250;
const BOSS_SPEED = 75;
const BOSS_SPRITE_SCALE = 2;            // boss art is drawn at 2x a normal enemy's sprite size

const POTION_SIZE = 18;
const POTION_HEAL_AMOUNT = 40;
const POTION_SPAWN_CHANCE = 0.45;       // 45% chance a given room contains one potion

// --- Loot ---
const ITEM_DROP_SIZE = 18;
const ITEM_DROP_CHANCE_REGULAR = 0.2;   // 20% chance a regular enemy drops an item
const ITEM_DROP_CHANCE_BOSS = 1;        // bosses always drop one

const ITEM_TIERS = ['bronze', 'iron', 'gold', 'diamond']; // weakest to strongest
const ITEM_CATEGORIES = ['weapon', 'armor'];

// --- Endless mode ---
// Every regular enemy/boss spawned in endless mode gets its health and
// attack multiplied by (1 + ENDLESS_LEVEL_GROWTH) ^ (level - 1) -- 7%
// compounding growth per level, so level 5 is ~1.3x, level 10 ~1.8x,
// level 20 ~3.6x and level 30 ~7.1x a level-1 enemy: manageable early on,
// genuinely dangerous later, without a single hard difficulty wall.
const ENDLESS_LEVEL_GROWTH = 0.07;
const ENDLESS_BOSS_INTERVAL = 5; // every 5th level (5, 10, 15, ...) is a boss level
const ENDLESS_SAVE_KEY_PREFIX = 'dungeonQuest.endless.save.';

// Rarity weights for which tier a drop rolls -- these don't need to add up
// to 100, rollItemTier() just weighs each tier by its share of the total.
const TIER_WEIGHTS = { bronze: 50, iron: 30, gold: 15, diamond: 5 };

// How much attack power an equipped weapon of each tier adds.
const WEAPON_ATTACK_BONUS = { bronze: 2, iron: 5, gold: 9, diamond: 14 };
// How much max health an equipped armor piece of each tier adds. (We add
// max HP rather than flat damage reduction -- simpler to reason about, and
// it still makes armor feel like a survivability upgrade.)
const ARMOR_HEALTH_BONUS = { bronze: 5, iron: 12, gold: 20, diamond: 30 };

// Fallback colors when no icon art is available for a tier -- also used by
// the CSS in the inventory panel (kept in sync with the .tier-*-bg classes
// in style.css), so a tier looks the same color on the ground, in the
// inventory, and in the HUD.
const TIER_COLORS = {
  bronze: '#c8783c',
  iron: '#9a9a9a',
  gold: '#e6c14a',
  diamond: '#5fd8e6',
};

// --- Shop ---
// A global currency, earned one at a time from Normal Mode boss wins (see
// triggerVictory()) and spent in the shop to send weapon/armor items
// directly into any existing save slot's inventory. Deliberately stored
// under its own localStorage key rather than as part of any profile's save
// data -- it's shared across every slot in both modes, not tied to one.
const SHOP_CURRENCY_KEY = 'dungeonQuest.shopCurrency';
const SHOP_ITEM_COSTS = { bronze: 5, iron: 10, gold: 20, diamond: 25 };

// How fast looping sprite animations (idle/walk/run/death) play back. 10fps
// is a common speed for chunky pixel-art sprites -- fast enough to read as
// motion, slow enough that individual frames are still visible.
const ANIM_FPS = 10;
const FRAME_INTERVAL_MS = 1000 / ANIM_FPS;


// -----------------------------------------------------------------------------
// SECTION 2: Asset loading with a placeholder fallback
// -----------------------------------------------------------------------------
// We *try* to load PNG sprites from the assets/ folder. If a file is missing
// or fails to load, we fall back to drawing a simple colored shape instead.
// This means the game is never broken by a missing or renamed image -- it
// just looks simpler.
//
// Most of our sprites are "sprite sheets": one PNG containing several
// animation frames laid out in a single horizontal row, all the same
// pixel size. To play an animation we don't need several images -- we just
// need to know each frame's width/height and how many frames there are,
// then draw a different horizontal slice of the same image every few
// milliseconds (see drawAnimatedSprite() below).

/** Small helper for readability: bundles a sprite sheet's frame geometry. */
function frameMeta(frameWidth, frameHeight, frameCount) {
  return { frameWidth, frameHeight, frameCount };
}

// The hero ("Body_A" from the Pixel Crawler pack) has one sheet per
// action+direction. Every direction of a given action shares the same frame
// size/count, so we only need to describe each action once.
const HERO_ANIMATIONS = {
  idle: frameMeta(64, 64, 4),
  walk: frameMeta(64, 64, 6),
  attack: frameMeta(64, 64, 8), // the "Slice" sheet -- played during the sword swing
};
const HERO_DIRECTIONS = ['down', 'side', 'up']; // 'side' is flipped horizontally for left-facing

// All 8 regular enemy types (4 Orc Crew + 4 Skeleton Crew). One of these is
// picked at random for every regular enemy spawn.
const ENEMY_TYPES = [
  'orc', 'orc_rogue', 'orc_shaman', 'orc_warrior',
  'skeleton_base', 'skeleton_mage', 'skeleton_rogue', 'skeleton_warrior',
];
// The boss room always uses one of these two (also regular enemy types --
// they just get scaled up and stat-boosted when chosen as the boss).
const BOSS_TYPES = ['orc_warrior', 'skeleton_base'];

// Every type shares the same idle/run frame size, but death sheets vary --
// some poses (a warrior toppling over, a skeleton's bones scattering) need
// a wider or taller frame than the default 64x64. These sizes were measured
// directly from each PNG, not guessed, since assuming "frame size == sheet
// height" is wrong for several of these sheets.
const ENEMY_ANIM_META = {
  orc:              { idle: frameMeta(32, 32, 4), run: frameMeta(64, 64, 6), death: frameMeta(64, 64, 6) },
  orc_rogue:        { idle: frameMeta(32, 32, 4), run: frameMeta(64, 64, 6), death: frameMeta(64, 64, 6) },
  orc_shaman:       { idle: frameMeta(32, 32, 4), run: frameMeta(64, 64, 6), death: frameMeta(64, 64, 7) },
  orc_warrior:      { idle: frameMeta(32, 32, 4), run: frameMeta(64, 64, 6), death: frameMeta(96, 80, 6) },
  skeleton_base:    { idle: frameMeta(32, 32, 4), run: frameMeta(64, 64, 6), death: frameMeta(96, 64, 8) },
  skeleton_mage:    { idle: frameMeta(32, 32, 4), run: frameMeta(64, 64, 6), death: frameMeta(64, 64, 6) },
  skeleton_rogue:   { idle: frameMeta(32, 32, 4), run: frameMeta(64, 64, 6), death: frameMeta(64, 64, 6) },
  skeleton_warrior: { idle: frameMeta(32, 32, 4), run: frameMeta(64, 64, 6), death: frameMeta(64, 48, 6) },
};

// Every PNG the game might draw, keyed by a short name we use everywhere
// else in the code. Built programmatically instead of listed by hand, since
// the hero has 9 files and the enemies have 24.
const SPRITE_SOURCES = {
  potion: 'assets/potion.png', // no potion art shipped yet -- always falls back to the placeholder circle
  // A single full-scene backdrop (not a repeating tile), used to fill the
  // whole room floor -- see drawFloor()/drawBackgroundCover().
  dungeon_floor: 'assets/backgrounds/dungeon_floor.png',
};
for (const direction of HERO_DIRECTIONS) {
  SPRITE_SOURCES[`hero_idle_${direction}`] = `assets/hero/idle_${direction}.png`;
  SPRITE_SOURCES[`hero_walk_${direction}`] = `assets/hero/walk_${direction}.png`;
  SPRITE_SOURCES[`hero_attack_${direction}`] = `assets/hero/attack_${direction}.png`;
}
for (const type of ENEMY_TYPES) {
  SPRITE_SOURCES[`enemy_${type}_idle`] = `assets/enemies/${type}_idle.png`;
  SPRITE_SOURCES[`enemy_${type}_run`] = `assets/enemies/${type}_run.png`;
  SPRITE_SOURCES[`enemy_${type}_death`] = `assets/enemies/${type}_death.png`;
}
// Weapon/armor drop icons -- no matching art was found in the source pack
// (Icons/Resources.aseprite turned out to be farming/crafting resources,
// not equipment), so these paths currently never resolve and every item
// always falls back to a tier-colored placeholder square (see
// drawItemPlaceholder()). Dropping matching PNGs into assets/items/ later
// with these exact names would pick them up automatically, same as every
// other sprite in the game.
for (const category of ITEM_CATEGORIES) {
  for (const tier of ITEM_TIERS) {
    SPRITE_SOURCES[`item_${category}_${tier}`] = `assets/items/${category}_${tier}.png`;
  }
}

const sprites = {}; // filled in by loadSprites()

function loadSprites() {
  for (const key in SPRITE_SOURCES) {
    const img = new Image();
    img.loaded = false;
    img.failed = false;
    // These callbacks fire asynchronously once the browser finishes (or
    // fails) fetching the file -- we just flip a flag so the draw functions
    // below know whether it's safe to use this image yet.
    img.onload = () => { img.loaded = true; };
    img.onerror = () => { img.failed = true; };
    img.src = SPRITE_SOURCES[key];
    sprites[key] = img;
  }
}

/**
 * Draws a whole (non-animated) sprite by name at (x, y) sized (w, h). If the
 * image isn't available, `drawFallback` runs instead. Only used for the
 * potion right now, since every character sprite is an animated sheet.
 */
function drawSprite(key, x, y, w, h, drawFallback) {
  const img = sprites[key];
  if (img && img.loaded && !img.failed) {
    ctx.drawImage(img, x, y, w, h);
  } else {
    drawFallback();
  }
}

/**
 * Draws ONE frame out of a horizontal sprite sheet, scaled to (dw, dh) and
 * positioned at (dx, dy). `frameIndex` picks which frame (0-based, left to
 * right); `frameWidth`/`frameHeight` are the size of a single frame in the
 * source image, used to compute which horizontal slice to read.
 *
 * `flipX` mirrors the frame horizontally around its own center -- this is
 * how we get a "facing left" sprite out of art that was only drawn facing
 * right, instead of needing a second set of sprite sheets.
 *
 * Falls back to `drawFallback()` under the exact same conditions as
 * drawSprite(), so a missing/renamed file never breaks rendering.
 */
function drawAnimatedSprite(key, frameIndex, frameWidth, frameHeight, dx, dy, dw, dh, flipX, drawFallback) {
  const img = sprites[key];
  if (!img || !img.loaded || img.failed) {
    drawFallback();
    return;
  }

  const sx = frameIndex * frameWidth;
  const sy = 0; // all our sheets are a single row

  if (flipX) {
    // Canvas has no "draw mirrored" flag -- instead we shift the drawing
    // origin to the sprite's right edge and flip the x-axis scale to -1,
    // which mirrors everything drawn afterward. save()/restore() keeps
    // that flip from leaking into any other drawing later in the frame.
    ctx.save();
    ctx.translate(dx + dw, dy);
    ctx.scale(-1, 1);
    ctx.drawImage(img, sx, sy, frameWidth, frameHeight, 0, 0, dw, dh);
    ctx.restore();
  } else {
    ctx.drawImage(img, sx, sy, frameWidth, frameHeight, dx, dy, dw, dh);
  }
}


// -----------------------------------------------------------------------------
// SECTION 3: Global game state
// -----------------------------------------------------------------------------

let canvas, ctx;
let rooms;                 // 2D array: rooms[row][col] = { ...room data }
let currentRow, currentCol; // which room the player is currently standing in
let player;
let gameOver = false;
let victory = false;
let inventoryOpen = false; // true while the inventory panel is open, which pauses the game loop
let lastTimestamp = 0;

// true while the title screen is showing (on first load, and whenever the
// player hits the Menu button). Gates the whole update loop, the same way
// gameOver/victory/inventoryOpen do -- see gameLoop() and update().
let onTitleScreen = true;

// Which top-level game mode is active: 'normal' is the original 3x3
// dungeon grid with a single fixed boss room; 'endless' is a single
// enclosed room whose enemies scale up every level, with a new room
// generated each time the current one is cleared (see SECTION 4b). Chosen
// on the mode-select screen (see chooseMode()) and read by every function
// that needs to branch between the two -- save keys, dungeon generation,
// room-transition/minimap gating, the HUD, and the end-of-game overlay.
let gameMode = 'normal'; // 'normal' | 'endless'

// The current level number of an endless run (1-based). Only meaningful
// while gameMode === 'endless' -- advanced by advanceEndlessLevel() and
// persisted as part of that mode's save data.
let endlessLevel = 1;

// The highest endlessLevel ever reached for the profile currently loaded
// (1-based). Unlike endlessLevel, this never resets on death/restart --
// only advanceEndlessLevel(), continueSlot(), and triggerGameOver() ever
// raise it, and only handleNewGame() (a genuinely fresh profile) resets it.
let bestEndlessLevel = 1;

// Which save slot (0, 1, or 2) the current run is tied to, or null when no
// run is in progress. autoSave() is a no-op while this is null, which is
// what makes browsing the title screen never write to localStorage.
let activeSlot = null;
// The gameMode the active run was actually loaded in, captured alongside
// activeSlot by handleNewGame()/continueSlot(). `gameMode` itself can drift
// away from this afterward (e.g. Menu -> Change Mode while a run sits
// paused in the background) without activeSlot being cleared -- comparing
// against this snapshot, not the live `gameMode` global, is what lets the
// shop (see purchaseItem()) tell a genuine "buying for my own paused run"
// from a same-numbered slot in the *other* mode that just happens to share
// activeSlot's number.
let activeSlotMode = null;
let currentProfileName = '';

// Every dropped weapon/armor item gets a unique id so equipping can refer to
// one specific inventory entry, even if the player is carrying two items of
// the same category and tier.
let nextItemId = 1;

// Tracks which keys are currently held down, e.g. keysDown['KeyW'] === true.
// Movement reads this every frame so holding a key moves the player smoothly.
const keysDown = {};

// Latest mouse position, in canvas-internal coordinates (i.e. the same
// ROOM_WIDTH x ROOM_HEIGHT space everything else is drawn in), kept up to
// date by the canvas's 'mousemove' listener in setupInput(). Starts at the
// canvas center so facing has a sane default before the mouse ever moves
// over it. updatePlayerFacing() reads this every frame to point the player
// at the cursor.
let mouseX = ROOM_WIDTH / 2;
let mouseY = ROOM_HEIGHT / 2;


// -----------------------------------------------------------------------------
// SECTION 4: Dungeon generation
// -----------------------------------------------------------------------------
// The dungeon is a 3x3 grid of rooms. Room (0,0) is always the starting room
// (safe, no enemies) and room (GRID_SIZE-1, GRID_SIZE-1) -- the bottom-right
// corner -- is always the boss room. Every other room gets a random number
// of enemies. This function builds that whole grid from scratch, which is
// also how "regenerate the dungeon" on restart works: just call this again.

function createDungeon() {
  const grid = [];

  // First pass: create every room with empty enemy/potion lists and figure
  // out which walls have doors (a room has a door on a side if there's a
  // neighboring room in that direction).
  for (let row = 0; row < GRID_SIZE; row++) {
    const rowRooms = [];
    for (let col = 0; col < GRID_SIZE; col++) {
      const isStart = row === 0 && col === 0;
      const isBoss = row === GRID_SIZE - 1 && col === GRID_SIZE - 1;
      rowRooms.push({
        row,
        col,
        isStart,
        isBoss,
        visited: false,
        doors: {
          up: row > 0,
          down: row < GRID_SIZE - 1,
          left: col > 0,
          right: col < GRID_SIZE - 1,
        },
        enemies: [],
        potions: [],
        items: [], // weapon/armor drops currently lying on the floor of this room
      });
    }
    grid.push(rowRooms);
  }

  // Pick which of the two boss-capable enemy types guards this dungeon's
  // boss room. Chosen once per dungeon (not per room) so there's exactly
  // one boss, but which monster it is varies from run to run.
  const bossType = BOSS_TYPES[randomInt(0, BOSS_TYPES.length - 1)];

  // Second pass: populate enemies and potions now that every room object
  // exists (not strictly required to be a second pass here, but keeping
  // "build the grid" and "fill the grid" separate makes each step easier
  // to read).
  for (let row = 0; row < GRID_SIZE; row++) {
    for (let col = 0; col < GRID_SIZE; col++) {
      const room = grid[row][col];

      if (room.isBoss) {
        // The boss room always has exactly one, much tougher enemy.
        room.enemies.push(createEnemy(true, bossType));
      } else if (!room.isStart) {
        // Every other non-starting room gets a random number of regular
        // enemies, each a random type, so the dungeon feels different
        // every time you play.
        const count = randomInt(ENEMY_MIN_COUNT, ENEMY_MAX_COUNT);
        for (let i = 0; i < count; i++) {
          const type = ENEMY_TYPES[randomInt(0, ENEMY_TYPES.length - 1)];
          room.enemies.push(createEnemy(false, type));
        }
      }
      // The starting room is left empty so the player has a safe room to
      // get their bearings in.

      if (Math.random() < POTION_SPAWN_CHANCE) {
        room.potions.push(createPotion());
      }
    }
  }

  return grid;
}

/** Returns a random integer between min and max, inclusive of both ends. */
function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

/**
 * Picks a random spot inside a room's playable area (i.e. not inside the
 * walls), leaving a margin so things don't spawn stuck in a wall.
 */
function randomPositionInRoom(size) {
  const margin = WALL_THICKNESS + 12;
  return {
    x: margin + Math.random() * (ROOM_WIDTH - margin * 2 - size),
    y: margin + Math.random() * (ROOM_HEIGHT - margin * 2 - size),
  };
}

function createEnemy(isBoss, type) {
  const size = isBoss ? BOSS_SIZE : ENEMY_SIZE;
  const pos = randomPositionInRoom(size);
  return {
    x: pos.x,
    y: pos.y,
    width: size,
    height: size,
    isBoss,
    type, // which sprite set to use -- one of ENEMY_TYPES, see ENEMY_ANIM_META
    health: isBoss ? BOSS_HEALTH : ENEMY_HEALTH,
    maxHealth: isBoss ? BOSS_HEALTH : ENEMY_HEALTH,
    attack: isBoss ? BOSS_ATTACK : ENEMY_ATTACK,
    // Regular enemies get a random speed so they don't all move in lockstep.
    speed: isBoss ? BOSS_SPEED : randomFloat(ENEMY_SPEED_MIN, ENEMY_SPEED_MAX),
    xpValue: isBoss ? BOSS_XP : ENEMY_XP,
    hitFlashTimer: 0, // counts down after being hit, used to flash the sprite white

    // --- animation state ---
    animState: 'idle',  // 'idle' | 'run' | 'death'
    animTimer: 0,        // ms spent in the current animState, drives which frame shows
    isDying: false,      // true while the death animation is playing out
    facingLeft: false,   // updated as the enemy chases the player, flips the sprite
  };
}

function randomFloat(min, max) {
  return min + Math.random() * (max - min);
}

function createPotion() {
  const pos = randomPositionInRoom(POTION_SIZE);
  return {
    x: pos.x,
    y: pos.y,
    width: POTION_SIZE,
    height: POTION_SIZE,
  };
}

/**
 * Creates a weapon or armor drop at a specific spot (where an enemy just
 * died), unlike createPotion() which picks a random room position -- loot
 * should appear where you earned it, not somewhere else in the room.
 */
function createItemDrop(x, y) {
  const category = ITEM_CATEGORIES[randomInt(0, ITEM_CATEGORIES.length - 1)]; // 50/50 weapon vs armor
  const tier = rollItemTier();
  return {
    id: nextItemId++,
    category, // 'weapon' | 'armor'
    tier,     // 'bronze' | 'iron' | 'gold' | 'diamond'
    x,
    y,
    width: ITEM_DROP_SIZE,
    height: ITEM_DROP_SIZE,
  };
}

/**
 * Rolls a random tier, weighted so higher tiers are rarer. Works by picking
 * a random point along a number line whose length is the sum of all the
 * weights, then walking through the tiers subtracting each one's weight
 * until the point falls within a tier's "slice" -- e.g. with weights
 * 50/30/15/5 (summing to 100), a roll of 62 lands in iron's slice (50-80).
 */
function rollItemTier() {
  const totalWeight = ITEM_TIERS.reduce((sum, tier) => sum + TIER_WEIGHTS[tier], 0);
  let roll = Math.random() * totalWeight;
  for (const tier of ITEM_TIERS) {
    if (roll < TIER_WEIGHTS[tier]) return tier;
    roll -= TIER_WEIGHTS[tier];
  }
  return ITEM_TIERS[ITEM_TIERS.length - 1]; // floating-point safety net, should rarely trigger
}


// -----------------------------------------------------------------------------
// SECTION 4b: Endless mode room generation
// -----------------------------------------------------------------------------
// Endless mode doesn't have a dungeon grid -- just one room at a time. That
// room is still a plain room object with the same shape createDungeon()
// produces (enemies/potions/items arrays, a `doors` object, `isBoss`), so
// every piece of combat/rendering/pickup code that reads
// rooms[currentRow][currentCol] keeps working unmodified; we just keep
// `rooms` a 1x1 grid (see startNewGame()/advanceEndlessLevel()) instead of
// a 3x3 one. Giving the room all four `doors` false means the existing
// wall-collision code (resolveWallCollisions()) already keeps the player
// fully enclosed -- no separate "endless room has no exits" logic needed.

/** How much stronger (health/attack multiplier) an endless enemy at this
 *  level should be compared to a level-1 one. See ENDLESS_LEVEL_GROWTH. */
function endlessDifficultyMultiplier(level) {
  return Math.pow(1 + ENDLESS_LEVEL_GROWTH, level - 1);
}

/** Same as createEnemy(), but scales health/attack for the given endless
 *  level. XP value and drop chance are deliberately left untouched --  the
 *  spec only calls for health/attack to scale, and loot rules stay the
 *  same as normal mode. */
function createEndlessEnemy(isBoss, type, level) {
  const enemy = createEnemy(isBoss, type);
  const multiplier = endlessDifficultyMultiplier(level);
  enemy.maxHealth = Math.round(enemy.maxHealth * multiplier);
  enemy.health = enemy.maxHealth;
  enemy.attack = Math.round(enemy.attack * multiplier);
  return enemy;
}

/** Builds the single room for a given endless level: a boss room every
 *  ENDLESS_BOSS_INTERVAL-th level (reusing the same BOSS_TYPES normal mode
 *  uses), otherwise a random handful of regular enemies (same
 *  ENEMY_MIN_COUNT..ENEMY_MAX_COUNT range and ENEMY_TYPES pool as normal
 *  mode) -- both scaled up for the current level. Potion odds are
 *  unchanged from normal mode. */
function createEndlessRoom(level) {
  const isBossLevel = level % ENDLESS_BOSS_INTERVAL === 0;
  const room = {
    row: 0,
    col: 0,
    isStart: false,
    isBoss: isBossLevel,
    visited: true,
    doors: { up: false, down: false, left: false, right: false },
    enemies: [],
    potions: [],
    items: [],
  };

  if (isBossLevel) {
    const bossType = BOSS_TYPES[randomInt(0, BOSS_TYPES.length - 1)];
    room.enemies.push(createEndlessEnemy(true, bossType, level));
  } else {
    const count = randomInt(ENEMY_MIN_COUNT, ENEMY_MAX_COUNT);
    for (let i = 0; i < count; i++) {
      const type = ENEMY_TYPES[randomInt(0, ENEMY_TYPES.length - 1)];
      room.enemies.push(createEndlessEnemy(false, type, level));
    }
  }

  if (Math.random() < POTION_SPAWN_CHANCE) {
    room.potions.push(createPotion());
  }

  return room;
}

/** Called once the current endless room has no enemies left (see
 *  killEnemy()): advances the level counter, generates a brand new room
 *  for it, and recenters the player in it -- a fresh room, never mid-fight
 *  state, matching what continuing a save also does. Autosaves immediately
 *  so leaving right after a clear never loses the advance. */
function advanceEndlessLevel() {
  endlessLevel += 1;
  if (endlessLevel > bestEndlessLevel) bestEndlessLevel = endlessLevel;
  rooms = [[createEndlessRoom(endlessLevel)]];
  currentRow = 0;
  currentCol = 0;
  player.x = ROOM_WIDTH / 2 - player.width / 2;
  player.y = ROOM_HEIGHT / 2 - player.height / 2;
  autoSave();
}


// -----------------------------------------------------------------------------
// SECTION 5: Player
// -----------------------------------------------------------------------------

function createPlayer() {
  return {
    // Start roughly in the middle of the starting room.
    x: ROOM_WIDTH / 2 - PLAYER_SIZE / 2,
    y: ROOM_HEIGHT / 2 - PLAYER_SIZE / 2,
    width: PLAYER_SIZE,
    height: PLAYER_SIZE,
    facing: 'down', // 'up' | 'down' | 'left' | 'right' -- which way the sword swings
    speed: PLAYER_SPEED,

    // --- animation state ---
    animState: 'idle', // 'idle' | 'walk' | 'attack' -- which sprite sheet to play
    animTimer: 0,        // ms spent in the current animState, drives which frame shows
    isMoving: false,     // set every frame by updatePlayerMovement()

    // "base" stats come from level alone; the real, currently-in-effect
    // attack/maxHealth (below) are the base plus whatever's equipped --
    // see recalculatePlayerStats(). Keeping them separate means leveling
    // up and equipping gear can never accidentally overwrite each other's
    // contribution to the total.
    baseAttack: PLAYER_BASE_ATTACK,
    baseMaxHealth: PLAYER_BASE_HEALTH,

    health: PLAYER_BASE_HEALTH,
    maxHealth: PLAYER_BASE_HEALTH,
    attack: PLAYER_BASE_ATTACK,

    level: 1,
    xp: 0,
    xpToNext: xpRequiredForLevel(1),

    potions: 0,
    wins: 0, // number of times this profile has defeated a boss -- see triggerVictory()

    // --- loot & equipment ---
    inventory: [],          // every weapon/armor item picked up, equipped or not
    equippedWeaponId: null, // id of the inventory item currently equipped, or null
    equippedArmorId: null,

    invincibleTimer: 0,      // >0 means "currently immune to damage"
    attackCooldownTimer: 0,  // >0 means "can't start a new swing yet"
    attackActiveTimer: 0,    // >0 means "sword hitbox is currently live"
    hitEnemiesThisSwing: [], // prevents one swing from hitting the same enemy twice
  };
}

/**
 * How much XP is needed to go from `level` to `level + 1`. Each level
 * requires ~25% more XP than the last, so progress feels quick early on and
 * meaningfully slows down later -- a common curve in action RPGs.
 */
function xpRequiredForLevel(level) {
  return Math.floor(50 * Math.pow(1.25, level - 1));
}


// -----------------------------------------------------------------------------
// SECTION 6: Input handling
// -----------------------------------------------------------------------------
// We use two strategies here:
//  - Movement keys (WASD/arrows) are just tracked as "held down or not" in
//    keysDown, and updatePlayerMovement() reads that every frame. This gives
//    smooth continuous movement.
//  - Action keys (attack, drink potion) are "trigger once per press" -- we
//    react to them directly in the keydown event, and use `event.repeat` to
//    ignore the browser's auto-repeat if the key is held down.
//  - Left-clicking the canvas is a second trigger for the same attack --
//    see the canvas 'click' listener below. It calls tryAttack() directly,
//    the exact same function Space calls, so cooldown/hitbox/animation are
//    all shared automatically; there's no separate mouse-attack system.

function setupInput() {
  window.addEventListener('keydown', (event) => {
    keysDown[event.code] = true;

    // Prevent the browser from scrolling the page when the player uses
    // arrow keys or space -- without this, spacebar would scroll the page!
    if (event.code === 'Space' || event.code.startsWith('Arrow')) {
      event.preventDefault();
    }

    if (event.code === 'Space' && !event.repeat) {
      tryAttack();
    }
    if (event.code === 'KeyE' && !event.repeat) {
      tryDrinkPotion();
    }
    if (event.code === 'KeyI' && !event.repeat) {
      toggleInventory();
    }
  });

  window.addEventListener('keyup', (event) => {
    keysDown[event.code] = false;
  });

  // The listener is attached to the canvas itself (not window/document), so
  // it only ever fires for clicks that land on the canvas. The inventory
  // panel, restart button, etc. are separate DOM elements layered on top of
  // it with a higher z-index -- clicking one of those means the click event
  // targets that element instead, and never reaches the canvas underneath,
  // so no extra "is a menu open" guard is needed here.
  canvas.addEventListener('click', (event) => {
    if (event.button !== 0) return; // left click only
    tryAttack();
  });

  // Tracks the cursor so the player can face it (see updatePlayerFacing()).
  // event.clientX/Y are in CSS pixels relative to the browser viewport; we
  // need canvas-internal coordinates instead (the ROOM_WIDTH x ROOM_HEIGHT
  // space everything is drawn in), which differs whenever the canvas is
  // rendered at a different size than its resolution -- style.css scales it
  // to `width: 100%` of its container, so the two are rarely equal in
  // practice. getBoundingClientRect() gives the canvas's actual on-screen
  // size, and dividing the internal resolution by that gives the scale
  // factor to convert one to the other.
  canvas.addEventListener('mousemove', (event) => {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    mouseX = (event.clientX - rect.left) * scaleX;
    mouseY = (event.clientY - rect.top) * scaleY;
  });
}


// -----------------------------------------------------------------------------
// SECTION 7: Main update step
// -----------------------------------------------------------------------------

function update(dt) {
  // Once the run has ended, freeze the simulation -- the last frame stays
  // on screen behind the game-over/victory overlay. The inventory panel
  // pauses the same way: the canvas keeps showing the last frame behind it,
  // nothing moves, until the player closes it.
  if (onTitleScreen || gameOver || victory || inventoryOpen) return;

  updatePlayerMovement(dt);
  updatePlayerFacing();
  updateTimers(dt);
  updateAttack(dt);
  updatePlayerAnimation(dt);
  updateEnemies(dt);
  checkPotionPickup();
  checkItemPickup();
  // Endless mode's single room has no doors to walk through (see
  // createEndlessRoom()) -- room transitions are dungeon-grid-only.
  if (gameMode === 'normal') checkRoomTransition();
}

/** Counts down the player's temporary timers (i-frames, attack cooldown). */
function updateTimers(dt) {
  if (player.invincibleTimer > 0) player.invincibleTimer -= dt * 1000;
  if (player.attackCooldownTimer > 0) player.attackCooldownTimer -= dt * 1000;
}


// --- Movement -----------------------------------------------------------

function updatePlayerMovement(dt) {
  let dx = 0;
  let dy = 0;
  if (keysDown['KeyW'] || keysDown['ArrowUp']) dy -= 1;
  if (keysDown['KeyS'] || keysDown['ArrowDown']) dy += 1;
  if (keysDown['KeyA'] || keysDown['ArrowLeft']) dx -= 1;
  if (keysDown['KeyD'] || keysDown['ArrowRight']) dx += 1;

  player.isMoving = dx !== 0 || dy !== 0;

  if (dx !== 0 || dy !== 0) {
    // Without this normalization step, pressing two keys at once (e.g. W+D
    // to move diagonally) would move the player faster than moving in a
    // single direction, because dx=1,dy=1 has a length of ~1.41, not 1.
    // Dividing by the vector's length ("magnitude") rescales it back to
    // length 1 no matter which direction it points.
    const length = Math.hypot(dx, dy);
    dx /= length;
    dy /= length;

    player.x += dx * player.speed * dt;
    player.y += dy * player.speed * dt;
  }

  resolveWallCollisions();
}

/**
 * Points the player toward the mouse cursor, independent of movement --
 * called every frame regardless of whether (or which way) the player is
 * moving. The hero sprite only has 4 directions, so we take the angle from
 * the player's center to the cursor and quantize it into one of 4 90-degree
 * slices centered on right/down/left/up (e.g. any angle within 45 degrees
 * of "straight right" counts as facing right).
 */
function updatePlayerFacing() {
  const centerX = player.x + player.width / 2;
  const centerY = player.y + player.height / 2;
  const dx = mouseX - centerX;
  const dy = mouseY - centerY;

  // If the cursor sits (almost) exactly on the player's center, atan2 would
  // still return a well-defined but essentially arbitrary angle -- leave
  // the existing facing alone rather than let it flicker.
  if (Math.hypot(dx, dy) < 1) return;

  const angleDeg = Math.atan2(dy, dx) * (180 / Math.PI); // canvas y grows downward, so +90 deg is "down"
  if (angleDeg >= -45 && angleDeg < 45) {
    player.facing = 'right';
  } else if (angleDeg >= 45 && angleDeg < 135) {
    player.facing = 'down';
  } else if (angleDeg >= -135 && angleDeg < -45) {
    player.facing = 'up';
  } else {
    player.facing = 'left';
  }
}

/**
 * Keeps the player inside the room's walls, except where a door gap allows
 * them to walk through into the neighboring room. The actual room switch
 * happens in checkRoomTransition() once the player has walked fully past
 * the edge -- this function's job is just "don't let the player clip
 * through solid stone."
 */
function resolveWallCollisions() {
  const room = rooms[currentRow][currentCol];
  const p = player;

  const doorGapXStart = ROOM_WIDTH / 2 - DOOR_SIZE / 2;
  const doorGapXEnd = ROOM_WIDTH / 2 + DOOR_SIZE / 2;
  const doorGapYStart = ROOM_HEIGHT / 2 - DOOR_SIZE / 2;
  const doorGapYEnd = ROOM_HEIGHT / 2 + DOOR_SIZE / 2;

  const centerX = p.x + p.width / 2;
  const centerY = p.y + p.height / 2;

  // Left wall
  if (p.x < WALL_THICKNESS) {
    const inDoorway = room.doors.left && centerY > doorGapYStart && centerY < doorGapYEnd;
    if (!inDoorway) p.x = WALL_THICKNESS;
  }
  // Right wall
  if (p.x + p.width > ROOM_WIDTH - WALL_THICKNESS) {
    const inDoorway = room.doors.right && centerY > doorGapYStart && centerY < doorGapYEnd;
    if (!inDoorway) p.x = ROOM_WIDTH - WALL_THICKNESS - p.width;
  }
  // Top wall
  if (p.y < WALL_THICKNESS) {
    const inDoorway = room.doors.up && centerX > doorGapXStart && centerX < doorGapXEnd;
    if (!inDoorway) p.y = WALL_THICKNESS;
  }
  // Bottom wall
  if (p.y + p.height > ROOM_HEIGHT - WALL_THICKNESS) {
    const inDoorway = room.doors.down && centerX > doorGapXStart && centerX < doorGapXEnd;
    if (!inDoorway) p.y = ROOM_HEIGHT - WALL_THICKNESS - p.height;
  }
}

/**
 * Decides which sprite animation the hero should be playing right now and
 * advances its frame timer. Priority is attack > walk > idle -- swinging
 * the sword always takes over the animation even if you're still holding a
 * movement key, and only falls back to walk/idle once the swing ends.
 *
 * Whenever the chosen state is *different* from last frame, we reset the
 * timer to 0 so every new action (e.g. starting a fresh swing) always
 * starts from its first frame instead of picking up mid-animation.
 */
function updatePlayerAnimation(dt) {
  const desiredState = player.attackActiveTimer > 0 ? 'attack' : (player.isMoving ? 'walk' : 'idle');

  if (desiredState !== player.animState) {
    player.animState = desiredState;
    player.animTimer = 0;
  } else {
    player.animTimer += dt * 1000;
  }
}

/**
 * If the player has walked entirely off one edge of the current room (which
 * is only possible where a door gap let them through), move them into the
 * neighboring room and place them just inside the OPPOSITE edge -- e.g.
 * walking off the right edge puts you just inside the left edge of the
 * room to the east. This is what makes the 3x3 grid feel like one
 * connected dungeon instead of nine separate screens.
 */
function checkRoomTransition() {
  const p = player;

  if (p.x + p.width < 0) {
    moveToRoom(0, -1);
    p.x = ROOM_WIDTH - WALL_THICKNESS - p.width - 4;
  } else if (p.x > ROOM_WIDTH) {
    moveToRoom(0, 1);
    p.x = WALL_THICKNESS + 4;
  } else if (p.y + p.height < 0) {
    moveToRoom(-1, 0);
    p.y = ROOM_HEIGHT - WALL_THICKNESS - p.height - 4;
  } else if (p.y > ROOM_HEIGHT) {
    moveToRoom(1, 0);
    p.y = WALL_THICKNESS + 4;
  }
}

function moveToRoom(rowDelta, colDelta) {
  const newRow = currentRow + rowDelta;
  const newCol = currentCol + colDelta;
  // Safety check: this should always be within range because we only ever
  // reach this code via a door gap, and door gaps only exist where a
  // neighboring room does -- but it costs nothing to guard against it.
  if (newRow < 0 || newRow >= GRID_SIZE || newCol < 0 || newCol >= GRID_SIZE) return;

  currentRow = newRow;
  currentCol = newCol;
  rooms[currentRow][currentCol].visited = true;
  autoSave();
}


// --- Combat: player attacking enemies -----------------------------------

function tryAttack() {
  if (onTitleScreen || gameOver || victory || inventoryOpen) return;
  if (player.attackCooldownTimer > 0) return; // still on cooldown, ignore

  player.attackCooldownTimer = ATTACK_COOLDOWN_MS;
  player.attackActiveTimer = ATTACK_DURATION_MS;
  player.hitEnemiesThisSwing = []; // fresh swing, hasn't hit anyone yet
}

/**
 * Returns the rectangle the sword currently occupies, positioned just in
 * front of the player based on which way they're facing. Used both for
 * hit detection and for drawing the swing effect.
 */
function getSwordHitbox() {
  const p = player;
  switch (p.facing) {
    case 'up':
      return { x: p.x + p.width / 2 - ATTACK_THICKNESS / 2, y: p.y - ATTACK_RANGE, width: ATTACK_THICKNESS, height: ATTACK_RANGE };
    case 'down':
      return { x: p.x + p.width / 2 - ATTACK_THICKNESS / 2, y: p.y + p.height, width: ATTACK_THICKNESS, height: ATTACK_RANGE };
    case 'left':
      return { x: p.x - ATTACK_RANGE, y: p.y + p.height / 2 - ATTACK_THICKNESS / 2, width: ATTACK_RANGE, height: ATTACK_THICKNESS };
    case 'right':
    default:
      return { x: p.x + p.width, y: p.y + p.height / 2 - ATTACK_THICKNESS / 2, width: ATTACK_RANGE, height: ATTACK_THICKNESS };
  }
}

/** Simple axis-aligned bounding box (AABB) overlap test used everywhere
 *  for collision: two rectangles overlap unless one is entirely to the
 *  left/right/above/below the other. */
function rectsOverlap(a, b) {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

function updateAttack(dt) {
  if (player.attackActiveTimer <= 0) return;
  player.attackActiveTimer -= dt * 1000;

  const hitbox = getSwordHitbox();
  const room = rooms[currentRow][currentCol];
  for (const enemy of room.enemies) {
    // hitEnemiesThisSwing stops a single swing from dealing damage every
    // single frame it overlaps an enemy -- without it, one swing could hit
    // for many times its intended damage.
    if (player.hitEnemiesThisSwing.includes(enemy)) continue;
    if (rectsOverlap(hitbox, enemy)) {
      damageEnemy(enemy, player.attack);
      player.hitEnemiesThisSwing.push(enemy);
    }
  }
}

function damageEnemy(enemy, amount) {
  if (enemy.isDying) return; // already defeated, ignore further hits while its death plays out

  enemy.health -= amount;
  enemy.hitFlashTimer = 120; // milliseconds the sprite flashes white for
  if (enemy.health <= 0) {
    enemy.health = 0;
    // Don't remove the enemy yet -- switch it into its death animation and
    // let updateEnemies() finish the job once that animation has played
    // all the way through (see the isDying branch there).
    enemy.isDying = true;
    enemy.animState = 'death';
    enemy.animTimer = 0;
  }
}

/** Actually removes a defeated enemy from the room and grants its rewards.
 *  Called once the death animation has finished playing (see updateEnemies). */
function killEnemy(enemy) {
  const room = rooms[currentRow][currentCol];
  room.enemies = room.enemies.filter((e) => e !== enemy);
  gainXP(enemy.xpValue);

  // Roll for a loot drop -- bosses always drop something, regular enemies
  // only sometimes. The item appears centered on where the enemy died.
  const dropChance = enemy.isBoss ? ITEM_DROP_CHANCE_BOSS : ITEM_DROP_CHANCE_REGULAR;
  if (Math.random() < dropChance) {
    const dropX = enemy.x + enemy.width / 2 - ITEM_DROP_SIZE / 2;
    const dropY = enemy.y + enemy.height / 2 - ITEM_DROP_SIZE / 2;
    room.items.push(createItemDrop(dropX, dropY));
  }

  if (gameMode === 'endless') {
    // Endless has no final boss to permanently defeat -- clearing a room
    // (regular or boss) just advances to the next level instead of ever
    // reaching triggerVictory().
    if (room.enemies.length === 0) {
      advanceEndlessLevel();
    }
  } else if (enemy.isBoss) {
    triggerVictory();
  }
}


// --- Leveling -------------------------------------------------------------

function gainXP(amount) {
  player.xp += amount;
  // A `while` loop (not `if`) handles the rare case where a single kill
  // grants enough XP to gain more than one level at once.
  while (player.xp >= player.xpToNext) {
    player.xp -= player.xpToNext;
    levelUp();
  }
}

function levelUp() {
  player.level += 1;
  player.baseMaxHealth += 20;
  player.baseAttack += 4;
  recalculatePlayerStats(); // folds the new base stats together with whatever's equipped
  player.health = player.maxHealth; // leveling up fully heals the player
  player.xpToNext = xpRequiredForLevel(player.level);
  autoSave();
}


// --- Enemies: AI movement and contact damage -------------------------------

function updateEnemies(dt) {
  const room = rooms[currentRow][currentCol];

  for (const enemy of room.enemies) {
    if (enemy.hitFlashTimer > 0) enemy.hitFlashTimer -= dt * 1000;

    if (enemy.isDying) {
      // Let the death animation play instead of moving or dealing damage.
      // Once it's shown its last frame, actually remove the enemy and hand
      // out its XP/victory-trigger via killEnemy().
      enemy.animTimer += dt * 1000;
      const deathMeta = ENEMY_ANIM_META[enemy.type].death;
      const deathDuration = deathMeta.frameCount * FRAME_INTERVAL_MS;
      if (enemy.animTimer >= deathDuration) {
        killEnemy(enemy);
      }
      continue;
    }

    // --- Vector-based chase AI ---
    // The enemy always moves directly toward the player. We compute the
    // vector (dx, dy) pointing from the enemy to the player, then
    // "normalize" it (scale it down to length 1) so multiplying by `speed`
    // gives a consistent speed regardless of how far away the player is.
    // Without normalizing, enemies far from the player would move faster
    // than the intended speed (a longer vector = a bigger step).
    const targetX = player.x + player.width / 2;
    const targetY = player.y + player.height / 2;
    const enemyCenterX = enemy.x + enemy.width / 2;
    const enemyCenterY = enemy.y + enemy.height / 2;

    const dx = targetX - enemyCenterX;
    const dy = targetY - enemyCenterY;
    const distance = Math.hypot(dx, dy);

    const isMoving = distance > 1; // avoid dividing by ~0 when already on top of the player
    if (isMoving) {
      const dirX = dx / distance;
      const dirY = dy / distance;
      enemy.x += dirX * enemy.speed * dt;
      enemy.y += dirY * enemy.speed * dt;
      enemy.facingLeft = dirX < 0; // mirror the sprite to face the direction it's actually moving
    }

    // Swap between the "run" and "idle" sheets based on whether it moved
    // this frame, resetting the frame timer whenever that state changes
    // (same pattern as the player's updatePlayerAnimation()).
    const desiredState = isMoving ? 'run' : 'idle';
    if (desiredState !== enemy.animState) {
      enemy.animState = desiredState;
      enemy.animTimer = 0;
    } else {
      enemy.animTimer += dt * 1000;
    }

    // --- Contact damage ---
    if (rectsOverlap(enemy, player) && player.invincibleTimer <= 0) {
      damagePlayer(enemy.attack);
    }
  }
}

function damagePlayer(amount) {
  player.health -= amount;
  player.invincibleTimer = INVINCIBILITY_MS; // brief immunity so one touch can't chain-hit you every frame
  if (player.health <= 0) {
    player.health = 0;
    triggerGameOver();
  }
}


// --- Potions ----------------------------------------------------------------

function checkPotionPickup() {
  const room = rooms[currentRow][currentCol];
  const remaining = [];
  for (const potion of room.potions) {
    if (rectsOverlap(potion, player)) {
      player.potions += 1; // picked up -- add to inventory, don't keep it in the room
      autoSave();
    } else {
      remaining.push(potion);
    }
  }
  room.potions = remaining;
}

function tryDrinkPotion() {
  if (onTitleScreen || gameOver || victory || inventoryOpen) return;
  if (player.potions <= 0) return;
  if (player.health >= player.maxHealth) return; // don't waste one at full health

  player.potions -= 1;
  player.health = Math.min(player.maxHealth, player.health + POTION_HEAL_AMOUNT);
}


// --- Loot & inventory ---------------------------------------------------

/** Same pattern as checkPotionPickup(): walking over a dropped item adds it
 *  straight to the inventory (not auto-equipped) and removes it from the
 *  room floor. */
function checkItemPickup() {
  const room = rooms[currentRow][currentCol];
  const remaining = [];
  for (const item of room.items) {
    if (rectsOverlap(item, player)) {
      player.inventory.push(item);
    } else {
      remaining.push(item);
    }
  }
  room.items = remaining;
}

/** Equips an inventory item by id into the appropriate slot (weapon or
 *  armor), replacing whatever was equipped there before -- the replaced
 *  item stays in the inventory, it's just not equipped anymore, so the
 *  player can freely swap back and forth. */
function equipItem(id) {
  const item = player.inventory.find((i) => i.id === id);
  if (!item) return;

  if (item.category === 'weapon') {
    player.equippedWeaponId = id;
  } else {
    player.equippedArmorId = id;
  }

  recalculatePlayerStats();
  autoSave();
}

/** Looks up whichever inventory item is currently equipped in the given
 *  slot ('weapon' or 'armor'), or null if nothing is. */
function getEquippedItem(category) {
  const id = category === 'weapon' ? player.equippedWeaponId : player.equippedArmorId;
  return player.inventory.find((item) => item.id === id) || null;
}

/**
 * Recomputes the player's real attack/maxHealth from their base stats (set
 * by level) plus whatever gear is currently equipped. Called any time
 * either half of that equation changes -- leveling up or equipping/
 * swapping gear -- so the two systems never fight over who "owns" these
 * fields.
 *
 * Equipping better armor raises the health ceiling but doesn't refill it
 * (that's what potions are for) -- we only ever clamp `health` DOWN here,
 * in case a max-health change ever left it above the new max.
 */
function recalculatePlayerStats() {
  const weapon = getEquippedItem('weapon');
  const armor = getEquippedItem('armor');

  player.attack = player.baseAttack + (weapon ? WEAPON_ATTACK_BONUS[weapon.tier] : 0);
  player.maxHealth = player.baseMaxHealth + (armor ? ARMOR_HEALTH_BONUS[armor.tier] : 0);
  player.health = Math.min(player.health, player.maxHealth);
}

function capitalize(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Opens or closes the inventory panel, pausing/unpausing the game to
 *  match (see the inventoryOpen check at the top of update()). */
function toggleInventory() {
  if (onTitleScreen || gameOver || victory) return; // don't let the menu pop up over an end screen

  inventoryOpen = !inventoryOpen;
  const overlay = document.getElementById('inventory-overlay');
  if (inventoryOpen) {
    renderInventoryPanel();
    overlay.classList.remove('hidden');
  } else {
    overlay.classList.add('hidden');
  }
}

/** Rebuilds the inventory grid's contents from scratch. Called whenever the
 *  panel opens and again after every equip click, so the "Equipped" tag
 *  and highlighted border always match the current equipment. */
function renderInventoryPanel() {
  const grid = document.getElementById('inventory-grid');
  grid.innerHTML = '';

  if (player.inventory.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'inventory-empty';
    empty.textContent = 'No items yet -- defeated enemies have a chance to drop weapons and armor.';
    grid.appendChild(empty);
    return;
  }

  for (const item of player.inventory) {
    const isEquipped = item.id === player.equippedWeaponId || item.id === player.equippedArmorId;

    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = `inventory-item tier-${item.tier}` + (isEquipped ? ' equipped' : '');

    const icon = document.createElement('div');
    icon.className = `item-icon tier-${item.tier}-bg`;
    const img = document.createElement('img');
    img.src = `assets/items/${item.category}_${item.tier}.png`;
    // Same fallback contract as everywhere else: if the image 404s, hide it
    // and let the tier-colored background square underneath show through
    // instead of a broken-image icon.
    img.onerror = () => { img.style.display = 'none'; };
    icon.appendChild(img);

    const bonus = item.category === 'weapon'
      ? `+${WEAPON_ATTACK_BONUS[item.tier]} ATK`
      : `+${ARMOR_HEALTH_BONUS[item.tier]} HP`;
    const label = document.createElement('div');
    label.className = 'item-label';
    label.innerHTML = `<strong>${capitalize(item.tier)}</strong><br>${capitalize(item.category)}<br>${bonus}` +
      (isEquipped ? '<br><em>Equipped</em>' : '');

    tile.appendChild(icon);
    tile.appendChild(label);
    tile.addEventListener('click', () => {
      equipItem(item.id);
      renderInventoryPanel(); // refresh highlighting/labels to reflect the new equip state
    });

    grid.appendChild(tile);
  }
}


// -----------------------------------------------------------------------------
// SECTION 8: Rendering
// -----------------------------------------------------------------------------
// Every frame we clear the canvas and redraw the current room from the
// ground up: floor, walls, potions, dropped items, enemies, player, then
// any effects (the sword swing) on top. Draw order matters -- later draws
// appear on top of earlier ones, like stacking sheets of paper.

function render() {
  ctx.clearRect(0, 0, ROOM_WIDTH, ROOM_HEIGHT);
  drawFloor();
  drawWalls();
  drawPotions();
  drawItems();
  drawEnemies();
  drawPlayer();
  drawSwordSwing();
}

function drawFloor() {
  const room = rooms[currentRow][currentCol];
  const background = sprites['dungeon_floor'];

  if (background && background.loaded && !background.failed) {
    drawBackgroundCover(background);

    // The old placeholder floor told boss rooms apart with a different
    // flat base color. There's no "base color" to swap once we're drawing
    // real art, so instead we lay a translucent red wash on top of it --
    // same "this room feels hotter/tenser" effect, just as an overlay.
    if (room.isBoss) {
      ctx.fillStyle = 'rgba(150, 20, 20, 0.28)';
      ctx.fillRect(0, 0, ROOM_WIDTH, ROOM_HEIGHT);
    }
    return;
  }

  // Fallback: the original placeholder floor (flat tint + faint grid),
  // used until dungeon_floor.png loads and any time it's missing/fails.
  ctx.fillStyle = room.isBoss ? '#2a1414' : '#1a1622';
  ctx.fillRect(0, 0, ROOM_WIDTH, ROOM_HEIGHT);

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.03)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= ROOM_WIDTH; x += 40) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, ROOM_HEIGHT);
    ctx.stroke();
  }
  for (let y = 0; y <= ROOM_HEIGHT; y += 40) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(ROOM_WIDTH, y);
    ctx.stroke();
  }
}

/**
 * Draws `img` scaled up UNIFORMLY (preserving its aspect ratio) until it
 * fully covers the ROOM_WIDTH x ROOM_HEIGHT room, centered, with any
 * overflow simply falling outside the canvas edges (which clip it for
 * free). Same idea as CSS's `background-size: cover`.
 *
 * We need this instead of a plain stretch because dungeon_floor.png is a
 * 16:9 image (1920x1080) but the room canvas is 4:3 (800x600) -- a
 * non-uniform stretch would visibly squash the pillars and archways.
 * Covering crops a bit off the left/right edges instead, which keeps
 * everything in proportion.
 */
function drawBackgroundCover(img) {
  const scale = Math.max(ROOM_WIDTH / img.width, ROOM_HEIGHT / img.height);
  const drawWidth = img.width * scale;
  const drawHeight = img.height * scale;
  const drawX = (ROOM_WIDTH - drawWidth) / 2;
  const drawY = (ROOM_HEIGHT - drawHeight) / 2;
  ctx.drawImage(img, drawX, drawY, drawWidth, drawHeight);
}

/**
 * Draws the four walls of the current room as thick rectangles, leaving a
 * gap in the middle of any side that has a door (i.e. a neighboring room).
 * Splitting each wall into "before the gap" and "after the gap" rectangles
 * is a simple way to draw a rectangle with a hole in it without needing
 * more advanced canvas path operations.
 */
function drawWalls() {
  const room = rooms[currentRow][currentCol];
  ctx.fillStyle = '#4a3a24';

  const gapXStart = ROOM_WIDTH / 2 - DOOR_SIZE / 2;
  const gapXEnd = ROOM_WIDTH / 2 + DOOR_SIZE / 2;
  const gapYStart = ROOM_HEIGHT / 2 - DOOR_SIZE / 2;
  const gapYEnd = ROOM_HEIGHT / 2 + DOOR_SIZE / 2;

  // Top wall
  if (room.doors.up) {
    ctx.fillRect(0, 0, gapXStart, WALL_THICKNESS);
    ctx.fillRect(gapXEnd, 0, ROOM_WIDTH - gapXEnd, WALL_THICKNESS);
  } else {
    ctx.fillRect(0, 0, ROOM_WIDTH, WALL_THICKNESS);
  }

  // Bottom wall
  if (room.doors.down) {
    ctx.fillRect(0, ROOM_HEIGHT - WALL_THICKNESS, gapXStart, WALL_THICKNESS);
    ctx.fillRect(gapXEnd, ROOM_HEIGHT - WALL_THICKNESS, ROOM_WIDTH - gapXEnd, WALL_THICKNESS);
  } else {
    ctx.fillRect(0, ROOM_HEIGHT - WALL_THICKNESS, ROOM_WIDTH, WALL_THICKNESS);
  }

  // Left wall
  if (room.doors.left) {
    ctx.fillRect(0, 0, WALL_THICKNESS, gapYStart);
    ctx.fillRect(0, gapYEnd, WALL_THICKNESS, ROOM_HEIGHT - gapYEnd);
  } else {
    ctx.fillRect(0, 0, WALL_THICKNESS, ROOM_HEIGHT);
  }

  // Right wall
  if (room.doors.right) {
    ctx.fillRect(ROOM_WIDTH - WALL_THICKNESS, 0, WALL_THICKNESS, gapYStart);
    ctx.fillRect(ROOM_WIDTH - WALL_THICKNESS, gapYEnd, WALL_THICKNESS, ROOM_HEIGHT - gapYEnd);
  } else {
    ctx.fillRect(ROOM_WIDTH - WALL_THICKNESS, 0, WALL_THICKNESS, ROOM_HEIGHT);
  }
}

function drawPotions() {
  const room = rooms[currentRow][currentCol];
  for (const potion of room.potions) {
    drawSprite('potion', potion.x, potion.y, potion.width, potion.height, () => {
      // Fallback: a simple green circle standing in for a health potion.
      ctx.fillStyle = '#3fae4c';
      ctx.beginPath();
      ctx.arc(potion.x + potion.width / 2, potion.y + potion.height / 2, potion.width / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#1d5c26';
      ctx.lineWidth = 1;
      ctx.stroke();
    });
  }
}

function drawItems() {
  const room = rooms[currentRow][currentCol];
  for (const item of room.items) {
    const key = `item_${item.category}_${item.tier}`;
    drawSprite(key, item.x, item.y, item.width, item.height, () => {
      drawItemPlaceholder(item.x, item.y, item.width, item.height, item.category, item.tier);
    });
  }
}

/**
 * Fallback for dropped items when no icon art is available: a square in
 * the tier's color (bronze/iron/gold/diamond, matching TIER_COLORS and the
 * inventory panel's CSS) with a small glyph on top so weapon and armor
 * drops are still distinguishable from each other at a glance -- a
 * diagonal "blade" stroke for weapons, a rounded "shield" outline for
 * armor.
 */
function drawItemPlaceholder(x, y, w, h, category, tier) {
  ctx.fillStyle = TIER_COLORS[tier];
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)';
  ctx.lineWidth = 1;
  ctx.strokeRect(x, y, w, h);

  ctx.strokeStyle = 'rgba(0, 0, 0, 0.65)';
  ctx.lineWidth = 2;
  if (category === 'weapon') {
    ctx.beginPath();
    ctx.moveTo(x + w * 0.25, y + h * 0.75);
    ctx.lineTo(x + w * 0.75, y + h * 0.25);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(x + w / 2, y + h / 2, w * 0.28, 0, Math.PI * 2);
    ctx.stroke();
  }
}

function drawEnemies() {
  const room = rooms[currentRow][currentCol];
  for (const enemy of room.enemies) {
    const meta = ENEMY_ANIM_META[enemy.type][enemy.animState];
    const isFlashing = enemy.hitFlashTimer > 0;

    // Death doesn't loop -- hold on the last frame if we're ever asked to
    // draw a moment past when it technically finished (shouldn't normally
    // happen, since updateEnemies removes the enemy right after, but this
    // keeps rendering safe either way).
    const frameIndex = enemy.animState === 'death'
      ? Math.min(meta.frameCount - 1, Math.floor(enemy.animTimer / FRAME_INTERVAL_MS))
      : Math.floor(enemy.animTimer / FRAME_INTERVAL_MS) % meta.frameCount;

    // Boss art is drawn noticeably bigger than a regular enemy's, even
    // though it's the exact same sprite sheet -- this is what makes the
    // boss room read as a step up in threat without needing unique art.
    const scale = enemy.isBoss ? BOSS_SPRITE_SCALE : 1;
    const drawWidth = meta.frameWidth * scale;
    const drawHeight = meta.frameHeight * scale;
    const drawX = enemy.x + enemy.width / 2 - drawWidth / 2;
    const drawY = enemy.y + enemy.height - drawHeight;

    const spriteKey = `enemy_${enemy.type}_${enemy.animState}`;

    drawAnimatedSprite(spriteKey, frameIndex, meta.frameWidth, meta.frameHeight, drawX, drawY, drawWidth, drawHeight, enemy.facingLeft, () => {
      // Fallback: a colored rectangle. Flashes white briefly on hit so
      // damage feels responsive even without a real sprite.
      ctx.fillStyle = isFlashing ? '#ffffff' : (enemy.isBoss ? '#7c1616' : '#8c3a3a');
      ctx.fillRect(enemy.x, enemy.y, enemy.width, enemy.height);
      ctx.strokeStyle = '#2a0a0a';
      ctx.lineWidth = 2;
      ctx.strokeRect(enemy.x, enemy.y, enemy.width, enemy.height);
    });

    // The fallback rectangle flashes white via fillStyle above, but that
    // trick doesn't work on a real drawImage() sprite -- so for real
    // sprites we get the same "flash on hit" feedback by laying a
    // translucent white rectangle on top of it instead.
    if (isFlashing) {
      ctx.save();
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(drawX, drawY, drawWidth, drawHeight);
      ctx.restore();
    }

    if (!enemy.isDying) {
      drawMiniHealthBar(enemy.x, enemy.y - 8, enemy.width, enemy.health, enemy.maxHealth);
    }
  }
}

/** A tiny health bar drawn above enemies (and could be reused for anything
 *  else that needs one) -- red fill scaled to the current/max health ratio. */
function drawMiniHealthBar(x, y, width, current, max) {
  ctx.fillStyle = '#000000';
  ctx.fillRect(x, y, width, 4);
  ctx.fillStyle = '#d94f4f';
  ctx.fillRect(x, y, width * Math.max(0, current / max), 4);
}

function drawPlayer() {
  // While invincible, blink the player on and off so getting hit has clear
  // visual feedback (a common "i-frames" convention in action games).
  const isBlinkedOut = player.invincibleTimer > 0 && Math.floor(player.invincibleTimer / 100) % 2 === 0;
  if (isBlinkedOut) return;

  const anim = HERO_ANIMATIONS[player.animState];

  // The attack animation is tied to the sword's existing hit window
  // (ATTACK_DURATION_MS) rather than the general ANIM_FPS, so its 8 frames
  // always finish exactly when the hitbox does, no matter how many frames
  // the sheet has. Idle/walk loop continuously at the normal frame rate.
  let frameIndex;
  if (player.animState === 'attack') {
    const attackFrameInterval = ATTACK_DURATION_MS / anim.frameCount;
    frameIndex = Math.min(anim.frameCount - 1, Math.floor(player.animTimer / attackFrameInterval));
  } else {
    frameIndex = Math.floor(player.animTimer / FRAME_INTERVAL_MS) % anim.frameCount;
  }

  // We only have a "side" sheet (facing right); facing left reuses it
  // mirrored, so we never needed a separate left-facing sheet at all.
  const direction = (player.facing === 'left' || player.facing === 'right') ? 'side' : player.facing;
  const flip = player.facing === 'left';
  const spriteKey = `hero_${player.animState}_${direction}`;

  // Draw the sprite at its natural pixel size (bigger than the player's
  // tight collision box on purpose -- the hitbox stays small and fair for
  // movement/combat, while the art reads at full size). Anchored so the
  // sprite's bottom-center sits on the hitbox's bottom-center, i.e. the
  // character's feet line up with where collision actually happens.
  const drawWidth = anim.frameWidth;
  const drawHeight = anim.frameHeight;
  const drawX = player.x + player.width / 2 - drawWidth / 2;
  const drawY = player.y + player.height - drawHeight;

  drawAnimatedSprite(spriteKey, frameIndex, anim.frameWidth, anim.frameHeight, drawX, drawY, drawWidth, drawHeight, flip, () => {
    // Fallback: a blue rectangle standing in for the hero sprite.
    ctx.fillStyle = '#4d7fd8';
    ctx.fillRect(player.x, player.y, player.width, player.height);
    ctx.strokeStyle = '#1c2c50';
    ctx.lineWidth = 2;
    ctx.strokeRect(player.x, player.y, player.width, player.height);
  });

  drawFacingIndicator();
}

/** A small dot on whichever edge of the player they're facing, so the
 *  attack direction is visible even when using the plain rectangle
 *  fallback sprite (which otherwise looks the same from every angle). */
function drawFacingIndicator() {
  const p = player;
  let ix = p.x + p.width / 2;
  let iy = p.y + p.height / 2;
  if (p.facing === 'up') iy = p.y - 2;
  if (p.facing === 'down') iy = p.y + p.height + 2;
  if (p.facing === 'left') ix = p.x - 2;
  if (p.facing === 'right') ix = p.x + p.width + 2;

  ctx.fillStyle = '#ffe9a8';
  ctx.beginPath();
  ctx.arc(ix, iy, 4, 0, Math.PI * 2);
  ctx.fill();
}

/** Draws a translucent flash where the sword hitbox currently is, so the
 *  player can see the swing (and its range) as it happens. */
function drawSwordSwing() {
  if (player.attackActiveTimer <= 0) return;
  const hitbox = getSwordHitbox();
  ctx.fillStyle = 'rgba(255, 240, 180, 0.55)';
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
  ctx.lineWidth = 2;
  ctx.fillRect(hitbox.x, hitbox.y, hitbox.width, hitbox.height);
  ctx.strokeRect(hitbox.x, hitbox.y, hitbox.width, hitbox.height);
}


// -----------------------------------------------------------------------------
// SECTION 9: HUD (health/XP bars, level, potion count)
// -----------------------------------------------------------------------------
// The HUD is plain HTML/CSS sitting on top of the canvas (see index.html),
// so "drawing" it just means updating element styles and text content.

function updateHUD() {
  const healthPercent = Math.max(0, player.health / player.maxHealth) * 100;
  document.getElementById('health-bar-fill').style.width = healthPercent + '%';
  document.getElementById('health-text').textContent =
    `${Math.max(0, Math.ceil(player.health))} / ${player.maxHealth}`;

  const xpPercent = Math.min(100, (player.xp / player.xpToNext) * 100);
  document.getElementById('xp-bar-fill').style.width = xpPercent + '%';
  document.getElementById('xp-text').textContent = `${player.xp} / ${player.xpToNext}`;

  document.getElementById('level-display').textContent = `Level ${player.level}`;
  document.getElementById('potion-display').textContent = `\u{1F9EA} x${player.potions}`;

  const endlessEl = document.getElementById('endless-level-display');
  endlessEl.classList.toggle('js-hidden', gameMode !== 'endless');
  if (gameMode === 'endless') endlessEl.textContent = `Endless: Level ${endlessLevel}`;

  const weapon = getEquippedItem('weapon');
  const armor = getEquippedItem('armor');
  const weaponEl = document.getElementById('weapon-display');
  const armorEl = document.getElementById('armor-display');
  weaponEl.textContent = `⚔ ${weapon ? capitalize(weapon.tier) : 'None'}`;
  weaponEl.className = 'stat-pill' + (weapon ? ` tier-${weapon.tier}` : '');
  armorEl.textContent = `\u{1F6E1} ${armor ? capitalize(armor.tier) : 'None'}`;
  armorEl.className = 'stat-pill' + (armor ? ` tier-${armor.tier}` : '');
}


// -----------------------------------------------------------------------------
// SECTION 10: Minimap
// -----------------------------------------------------------------------------

/** Creates the 9 minimap cells once (called each time a new dungeon is
 *  generated, since the boss room's position is fixed but we rebuild
 *  cleanly on restart anyway). */
function buildMinimap() {
  const gridEl = document.getElementById('minimap-grid');
  gridEl.innerHTML = '';
  for (let row = 0; row < GRID_SIZE; row++) {
    for (let col = 0; col < GRID_SIZE; col++) {
      const cell = document.createElement('div');
      cell.className = 'minimap-cell';
      cell.dataset.row = row;
      cell.dataset.col = col;
      if (rooms[row][col].isBoss) cell.classList.add('boss');
      gridEl.appendChild(cell);
    }
  }
  updateMinimap();
}

/** Refreshes which cells are marked "visited" and which one is "current".
 *  Called whenever the player changes rooms. */
function updateMinimap() {
  const cells = document.querySelectorAll('.minimap-cell');
  cells.forEach((cell) => {
    const row = Number(cell.dataset.row);
    const col = Number(cell.dataset.col);
    cell.classList.toggle('visited', rooms[row][col].visited);
    cell.classList.toggle('current', row === currentRow && col === currentCol);
  });
}


// -----------------------------------------------------------------------------
// SECTION 11: Game over / victory / restart
// -----------------------------------------------------------------------------

function triggerGameOver() {
  gameOver = true;
  if (gameMode === 'endless') {
    if (endlessLevel > bestEndlessLevel) bestEndlessLevel = endlessLevel;
    autoSave(); // persist the new best immediately, same as every other progress-relevant moment
    showEndOverlay('You Died', `You reached level ${endlessLevel}. The dungeon claims another hero.`);
  } else {
    showEndOverlay('You Died', 'The dungeon claims another hero. Take heart, and try again.');
  }
}

function triggerVictory() {
  victory = true;
  player.wins += 1;
  addShopCurrency(1); // every boss win (any Normal Mode slot) feeds the same shared shop total
  autoSave(); // persist the new win count immediately, same as every other progress-relevant moment
  showEndOverlay('Victory!', `Boss defeated! Total wins: ${player.wins}. The dungeon is cleared... for now.`);
}

function showEndOverlay(title, message) {
  document.getElementById('end-title').textContent = title;
  document.getElementById('end-message').textContent = message;
  document.getElementById('end-overlay').classList.remove('hidden');
}

function hideEndOverlay() {
  document.getElementById('end-overlay').classList.add('hidden');
}

/** Resets everything: generates a brand new dungeon layout, a fresh player,
 *  and clears the end-of-game overlay. Used both for the very first game
 *  start and for the restart button -- callers decide separately whether
 *  that reset should be autosaved (see restartGame(), startNewGameInSlot()). */
function startNewGame() {
  if (gameMode === 'endless') {
    endlessLevel = 1;
    rooms = [[createEndlessRoom(endlessLevel)]];
  } else {
    rooms = createDungeon();
  }
  currentRow = 0;
  currentCol = 0;
  if (gameMode === 'normal') rooms[currentRow][currentCol].visited = true;

  player = createPlayer();

  gameOver = false;
  victory = false;
  inventoryOpen = false;
  hideEndOverlay();
  document.getElementById('inventory-overlay').classList.add('hidden');

  // The minimap only makes sense for the 3x3 dungeon grid.
  document.getElementById('minimap').classList.toggle('js-hidden', gameMode === 'endless');
  if (gameMode === 'normal') buildMinimap();
  updateHUD();
}

/** Restarts the current run (used by the game-over/victory overlay's
 *  Restart button): a fresh dungeon and a fresh level-1 character, same as
 *  it's always worked, but tied to the same save slot -- so death resets
 *  progress for that profile, same as the original single-save version of
 *  this game, and that reset is what gets persisted. */
function restartGame() {
  startNewGame();
  autoSave();
}


// -----------------------------------------------------------------------------
// SECTION 12: Save/load and the title screen
// -----------------------------------------------------------------------------
// Three save slots, one per localStorage key. Each slot stores just the
// character-progression fields listed in buildSaveData() below -- not the
// dungeon layout, since loading a save always generates a brand new random
// dungeon (see continueSlot()) and drops the restored character into its
// starting room.

const SAVE_KEY_PREFIX = 'dungeonQuest.save.';
const SAVE_SLOT_COUNT = 3;

/** Picks the localStorage key for a slot based on the currently active
 *  game mode (see the `gameMode` global) -- normal and endless each have
 *  their own 3 slots (ENDLESS_SAVE_KEY_PREFIX vs SAVE_KEY_PREFIX), so a
 *  profile in one mode can never read, overwrite, or collide with a
 *  profile in the other. */
function saveKey(slotIndex) {
  const prefix = gameMode === 'endless' ? ENDLESS_SAVE_KEY_PREFIX : SAVE_KEY_PREFIX;
  return prefix + slotIndex;
}

function readSave(slotIndex) {
  const raw = localStorage.getItem(saveKey(slotIndex));
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (e) {
    return null; // corrupted/foreign data in this key -- treat the slot as empty rather than crash
  }
}

function writeSave(slotIndex, data) {
  localStorage.setItem(saveKey(slotIndex), JSON.stringify(data));
}

function deleteSave(slotIndex) {
  localStorage.removeItem(saveKey(slotIndex));
}

/** Everything about a run that should survive a page reload. Deliberately
 *  excludes the dungeon layout/room contents (enemies, potions, floor
 *  items) -- those regenerate fresh every time a slot is loaded. Endless
 *  saves additionally track the level reached, since that (not just
 *  character level/gear) is the progress that matters in that mode. */
function buildSaveData() {
  const data = {
    profileName: currentProfileName,
    level: player.level,
    xp: player.xp,
    baseAttack: player.baseAttack,
    baseMaxHealth: player.baseMaxHealth,
    health: player.health,
    potions: player.potions,
    inventory: player.inventory,
    equippedWeaponId: player.equippedWeaponId,
    equippedArmorId: player.equippedArmorId,
    wins: player.wins,
  };
  if (gameMode === 'endless') {
    data.endlessLevel = endlessLevel;
    data.bestEndlessLevel = bestEndlessLevel;
  }
  return data;
}

/** Writes the current run's progress into its slot. A no-op while browsing
 *  the title screen (activeSlot is null there), which is what makes the
 *  Menu button "return without saving" -- it just never calls this. */
function autoSave() {
  if (activeSlot === null) return;
  writeSave(activeSlot, buildSaveData());
}

/** Copies a loaded save's fields onto the freshly-created `player` (from
 *  startNewGame()), overriding the level-1 defaults. Called right after
 *  startNewGame() as part of continueSlot(). */
function applySaveToPlayer(save) {
  player.level = save.level;
  player.xp = save.xp;
  player.xpToNext = xpRequiredForLevel(save.level);
  player.baseAttack = save.baseAttack;
  player.baseMaxHealth = save.baseMaxHealth;
  player.potions = save.potions;
  player.inventory = save.inventory || [];
  player.equippedWeaponId = save.equippedWeaponId;
  player.equippedArmorId = save.equippedArmorId;
  player.wins = save.wins || 0; // older saves predate this field -- default them to 0 rather than undefined

  // Restored inventory items carry their original ids -- make sure future
  // drops this session never reuse one of them.
  for (const item of player.inventory) {
    nextItemId = Math.max(nextItemId, item.id + 1);
  }

  recalculatePlayerStats(); // derives maxHealth/attack from the restored base stats + gear
  player.health = Math.min(save.health, player.maxHealth); // then restore the saved current HP, clamped to that max
}

/** Looks up the tier of whichever item a save has equipped in a slot, for
 *  display on the title screen -- without needing a live `player` object. */
function savedEquippedTier(save, itemId) {
  if (itemId == null) return null;
  const item = (save.inventory || []).find((i) => i.id === itemId);
  return item ? item.tier : null;
}

/** Prompts for a profile name and, if one is given, starts a brand new
 *  character in the given empty slot. */
function handleNewGame(slotIndex) {
  const input = window.prompt('Enter a profile name:', '');
  if (input === null) return; // cancelled
  const profileName = input.trim() || 'Hero';

  activeSlot = slotIndex;
  activeSlotMode = gameMode;
  currentProfileName = profileName;
  if (gameMode === 'endless') bestEndlessLevel = 1; // fresh profile -- don't inherit a value left over from a previously browsed slot
  startNewGame();
  autoSave(); // ties the slot to this profile immediately, even before any progress is made
  enterGame();
}

/** Loads a filled slot: generates a fresh random dungeon (or, in endless
 *  mode, a fresh room for whatever level was saved -- never mid-fight
 *  state), then restores the saved character on top of it. */
function continueSlot(slotIndex) {
  const save = readSave(slotIndex);
  if (!save) return;

  activeSlot = slotIndex;
  activeSlotMode = gameMode;
  currentProfileName = save.profileName || 'Hero';
  startNewGame();
  if (gameMode === 'endless') {
    endlessLevel = save.endlessLevel || 1;
    // older saves predate bestEndlessLevel -- fall back to the current level, since that's a lower bound on the best ever reached
    bestEndlessLevel = Math.max(save.bestEndlessLevel || 1, endlessLevel);
    rooms = [[createEndlessRoom(endlessLevel)]];
    currentRow = 0;
    currentCol = 0;
  }
  applySaveToPlayer(save);
  updateHUD();
  enterGame();
}

function handleDeleteSlot(slotIndex) {
  const save = readSave(slotIndex);
  const label = save && save.profileName ? save.profileName : 'this profile';
  if (!window.confirm(`Delete ${label}'s save? This cannot be undone.`)) return;
  deleteSave(slotIndex);
  renderTitleScreen();
}

/** Rebuilds the 3 save-slot boxes from localStorage. Called whenever the
 *  title screen is shown, since save data can have changed since the last
 *  time it was visible (a slot filled by a new game, a slot cleared by
 *  Delete). Built with DOM methods rather than innerHTML so a profile name
 *  containing HTML-ish characters can never be interpreted as markup. */
function renderTitleScreen() {
  const container = document.getElementById('save-slots');
  container.innerHTML = '';

  for (let i = 0; i < SAVE_SLOT_COUNT; i++) {
    const save = readSave(i);
    const box = document.createElement('div');
    box.className = 'save-slot';

    if (save) {
      const name = document.createElement('div');
      name.className = 'save-slot-name';
      name.textContent = save.profileName || 'Hero';
      box.appendChild(name);

      if (gameMode === 'endless') {
        const endlessLine = document.createElement('div');
        endlessLine.className = 'save-slot-detail';
        endlessLine.textContent = `Endless: Level ${save.endlessLevel || 1}`;
        box.appendChild(endlessLine);

        const bestLine = document.createElement('div');
        bestLine.className = 'save-slot-detail';
        bestLine.textContent = `Best: Level ${save.bestEndlessLevel || 1}`;
        box.appendChild(bestLine);

        const charLevelLine = document.createElement('div');
        charLevelLine.className = 'save-slot-detail';
        charLevelLine.textContent = `Character Level ${save.level}`;
        box.appendChild(charLevelLine);
      } else {
        const levelLine = document.createElement('div');
        levelLine.className = 'save-slot-detail';
        levelLine.textContent = `Level ${save.level}`;
        box.appendChild(levelLine);

        const winsLine = document.createElement('div');
        winsLine.className = 'save-slot-detail';
        winsLine.textContent = `Wins: ${save.wins || 0}`; // older saves predate this field
        box.appendChild(winsLine);
      }

      const weaponTier = savedEquippedTier(save, save.equippedWeaponId);
      const armorTier = savedEquippedTier(save, save.equippedArmorId);
      const gearLine = document.createElement('div');
      gearLine.className = 'save-slot-detail';
      gearLine.textContent =
        `⚔ ${weaponTier ? capitalize(weaponTier) : 'None'}   \u{1F6E1} ${armorTier ? capitalize(armorTier) : 'None'}`;
      box.appendChild(gearLine);

      const actions = document.createElement('div');
      actions.className = 'save-slot-actions';

      const continueBtn = document.createElement('button');
      continueBtn.type = 'button';
      continueBtn.className = 'continue-btn';
      continueBtn.textContent = 'Continue';
      continueBtn.addEventListener('click', () => continueSlot(i));
      actions.appendChild(continueBtn);

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'delete-btn';
      deleteBtn.textContent = 'Delete';
      deleteBtn.addEventListener('click', () => handleDeleteSlot(i));
      actions.appendChild(deleteBtn);

      box.appendChild(actions);
    } else {
      const label = document.createElement('div');
      label.className = 'save-slot-empty-label';
      label.textContent = `Slot ${i + 1} - Empty`;
      box.appendChild(label);

      const actions = document.createElement('div');
      actions.className = 'save-slot-actions';

      const newGameBtn = document.createElement('button');
      newGameBtn.type = 'button';
      newGameBtn.className = 'new-game-btn';
      newGameBtn.textContent = 'New Game';
      newGameBtn.addEventListener('click', () => handleNewGame(i));
      actions.appendChild(newGameBtn);

      box.appendChild(actions);
    }

    container.appendChild(box);
  }
}

/** Hides the title screen and un-pauses the game loop. Called once a slot
 *  has been chosen (new game or continue). */
function enterGame() {
  onTitleScreen = false;
  document.getElementById('title-screen').classList.add('hidden');
}

/** Shows the title screen and pauses the game loop -- used both by
 *  chooseMode() and by the Menu button. Does NOT touch activeSlot/autosave;
 *  it's purely a navigation action (see goToMenu()). Renders whichever
 *  mode's 3 slots are currently active (see the `gameMode` global and
 *  renderTitleScreen()), and labels the screen accordingly. */
function showTitleScreen() {
  onTitleScreen = true;
  document.getElementById('mode-select-screen').classList.add('hidden');
  document.getElementById('title-screen-subheading').textContent =
    gameMode === 'endless' ? 'Endless Mode' : 'Normal Mode';
  renderTitleScreen();
  document.getElementById('title-screen').classList.remove('hidden');
}

/** Shows the mode-select screen and pauses the game loop -- shown after the
 *  splash screen's Play button, and again from the title screen's "Change
 *  Mode" button. Picking a mode there (see chooseMode()) is what decides
 *  which mode's save slots the title screen goes on to show. */
function showModeSelect() {
  onTitleScreen = true;
  document.getElementById('title-screen').classList.add('hidden');
  document.getElementById('mode-select-screen').classList.remove('hidden');
}

/** A mode-select button's handler: locks in which mode's 3 save slots
 *  every subsequent save/load/new-game action applies to, then moves on to
 *  the title screen. */
function chooseMode(mode) {
  gameMode = mode;
  showTitleScreen();
}

/** The Menu button's handler: pause and return to the current mode's
 *  title/save-slot screen without saving. Closes the inventory panel first
 *  if it happened to be open, so its overlay doesn't stay stuck on top of
 *  the title screen underneath. Goes straight to the save-slot screen (not
 *  mode-select or the splash screen) -- players switch modes explicitly via
 *  the title screen's "Change Mode" button instead. */
function goToMenu() {
  if (inventoryOpen) toggleInventory();
  showTitleScreen();
}

/** The splash screen's Play button: hides the splash for good and reveals
 *  the mode-select screen underneath it. Called exactly once per page
 *  load -- nothing else in the game ever re-shows the splash screen. */
function handlePlay() {
  document.getElementById('splash-screen').classList.add('hidden');
  showModeSelect();
}


// -----------------------------------------------------------------------------
// SECTION 12b: Shop
// -----------------------------------------------------------------------------
// Reached from the splash screen (see handlePlay()'s sibling, showShopScreen()
// below) rather than from the title screen -- the shop isn't tied to any one
// save slot or game mode, it can send an item to any of them. Every read/
// write here goes straight to localStorage by raw key, not through
// readSave()/writeSave()/saveKey() (which all depend on the `gameMode`
// global for a slot tied to the *currently active* run) -- the shop has no
// active run at all, and needs to reach into slots across both modes at
// once.

function getShopCurrency() {
  const raw = localStorage.getItem(SHOP_CURRENCY_KEY);
  const value = raw === null ? 0 : parseInt(raw, 10);
  return Number.isFinite(value) ? value : 0;
}

function setShopCurrency(amount) {
  localStorage.setItem(SHOP_CURRENCY_KEY, String(amount));
}

function addShopCurrency(amount) {
  setShopCurrency(getShopCurrency() + amount);
}

/** Scans all 6 possible save keys (3 Normal + 3 Endless) and returns one
 *  entry per slot that's actually filled, each carrying enough to both
 *  label it in the slot picker and read/write its save data directly. */
function listAllFilledSlots() {
  const slots = [];
  for (const mode of ['normal', 'endless']) {
    const prefix = mode === 'endless' ? ENDLESS_SAVE_KEY_PREFIX : SAVE_KEY_PREFIX;
    for (let slotIndex = 0; slotIndex < SAVE_SLOT_COUNT; slotIndex++) {
      const key = prefix + slotIndex;
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      try {
        slots.push({ mode, slotIndex, key, save: JSON.parse(raw) });
      } catch (e) {
        // Corrupted/foreign data in this key -- treat it as empty, same as readSave() does.
      }
    }
  }
  return slots;
}

/** A collision-safe id for an item created outside any live game session
 *  (no `nextItemId` counter to draw from here, since the shop can write into
 *  a slot that isn't the one currently loaded, if any is). Combining the
 *  current time with a random component keeps two purchases in the same
 *  millisecond from ever colliding. */
function generateShopItemId() {
  return Date.now() * 1000 + randomInt(0, 999);
}

function showShopMessage(text, isError) {
  const el = document.getElementById('shop-message');
  el.textContent = text;
  el.classList.toggle('shop-message-error', !!isError);
}

function clearShopMessage() {
  showShopMessage('', false);
}

/** Rebuilds the 8 purchasable-item tiles (weapon/armor x bronze/iron/gold/
 *  diamond) and refreshes the currency total. Reuses the same tier-colored
 *  placeholder styling as the inventory panel (see renderInventoryPanel())
 *  for visual consistency, but tiles here are static (no click-to-equip --
 *  each has its own Buy button, since one purchase can be made repeatedly
 *  for different slots). */
function renderShopScreen() {
  document.getElementById('shop-currency-amount').textContent = getShopCurrency();

  const grid = document.getElementById('shop-items-grid');
  grid.innerHTML = '';

  for (const category of ITEM_CATEGORIES) {
    for (const tier of ITEM_TIERS) {
      const cost = SHOP_ITEM_COSTS[tier];

      const box = document.createElement('div');
      box.className = `shop-item tier-${tier}`;
      box.dataset.category = category;
      box.dataset.tier = tier;

      const icon = document.createElement('div');
      icon.className = `item-icon tier-${tier}-bg`;
      const img = document.createElement('img');
      img.src = `assets/items/${category}_${tier}.png`;
      img.onerror = () => { img.style.display = 'none'; }; // same fallback contract as the inventory panel
      icon.appendChild(img);

      const bonus = category === 'weapon'
        ? `+${WEAPON_ATTACK_BONUS[tier]} ATK`
        : `+${ARMOR_HEALTH_BONUS[tier]} HP`;
      const label = document.createElement('div');
      label.className = 'item-label';
      label.innerHTML = `<strong>${capitalize(tier)}</strong><br>${capitalize(category)}<br>${bonus}<br>Cost: ${cost}`;

      const buyBtn = document.createElement('button');
      buyBtn.type = 'button';
      buyBtn.className = 'shop-buy-btn';
      buyBtn.textContent = 'Buy';
      buyBtn.addEventListener('click', () => {
        clearShopMessage();
        openSlotPicker(category, tier);
      });

      box.appendChild(icon);
      box.appendChild(label);
      box.appendChild(buyBtn);
      grid.appendChild(box);
    }
  }
}

/** Shows the slot-picker panel for a given category/tier: one button per
 *  existing save slot across both modes, or a message telling the player to
 *  create a profile first if there are none at all yet. */
function openSlotPicker(category, tier) {
  const cost = SHOP_ITEM_COSTS[tier];
  const slots = listAllFilledSlots();

  document.getElementById('shop-slot-picker-title').textContent =
    `Send ${capitalize(tier)} ${capitalize(category)} (${cost} currency) to:`;

  const listEl = document.getElementById('shop-slot-list');
  listEl.innerHTML = '';

  if (slots.length === 0) {
    const msg = document.createElement('p');
    msg.className = 'shop-slot-empty';
    msg.textContent = 'No save slots exist yet -- create a profile first from Play.';
    listEl.appendChild(msg);
  } else {
    for (const slot of slots) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'shop-slot-btn';
      const name = slot.save.profileName || 'Hero';
      const modeLabel = slot.mode === 'endless' ? 'Endless' : 'Normal';
      btn.textContent = `${name} (${modeLabel})`;
      btn.addEventListener('click', () => purchaseItem(category, tier, slot.key, slot.mode, slot.slotIndex));
      listEl.appendChild(btn);
    }
  }

  document.getElementById('shop-slot-picker').classList.remove('js-hidden');
}

function closeSlotPicker() {
  document.getElementById('shop-slot-picker').classList.add('js-hidden');
}

/** Spends currency to send one item into a specific slot's save data.
 *  Normally that means reading/writing localStorage directly -- there's no
 *  live player object for an arbitrary slot to update (it may not even be
 *  the slot currently loaded, if any is). But when the target slot IS the
 *  run currently loaded (paused behind the title screen via Menu), the live
 *  `player` object is the actual source of truth, not the localStorage
 *  snapshot -- it can hold progress (e.g. a floor item just picked up) that
 *  hasn't hit an autosave point yet, so we apply the purchase there instead
 *  and let autoSave() persist the merged result, same as equipItem() does.
 *  Either way, the new item auto-equips only if it beats whatever's
 *  currently equipped in that slot, compared via the same
 *  WEAPON_ATTACK_BONUS/ARMOR_HEALTH_BONUS tables recalculatePlayerStats()
 *  uses for a live player. */
function purchaseItem(category, tier, key, mode, slotIndex) {
  const cost = SHOP_ITEM_COSTS[tier];
  const currency = getShopCurrency();
  if (currency < cost) {
    showShopMessage(`Not enough currency -- need ${cost}, have ${currency}.`, true);
    return;
  }

  // activeSlotMode (not the possibly-since-changed `gameMode` global) is
  // what activeSlot was actually loaded under -- see its declaration for
  // why comparing against `gameMode` here would be unsafe.
  const isActiveRun = activeSlot !== null && slotIndex === activeSlot && mode === activeSlotMode && gameMode === activeSlotMode;

  // Same shape as createItemDrop()'s items -- x/y/width/height are only
  // ever read for items still lying on a room floor, never for inventory
  // items, but keeping every field present matches the shape exactly.
  const newItem = {
    id: generateShopItemId(),
    category,
    tier,
    x: 0,
    y: 0,
    width: ITEM_DROP_SIZE,
    height: ITEM_DROP_SIZE,
  };

  const equippedIdField = category === 'weapon' ? 'equippedWeaponId' : 'equippedArmorId';
  const bonusTable = category === 'weapon' ? WEAPON_ATTACK_BONUS : ARMOR_HEALTH_BONUS;
  let profileName;

  if (isActiveRun) {
    player.inventory.push(newItem);
    const currentEquipped = getEquippedItem(category);
    const currentBonus = currentEquipped ? bonusTable[currentEquipped.tier] : 0;
    if (bonusTable[tier] > currentBonus) {
      player[equippedIdField] = newItem.id;
    }
    nextItemId = Math.max(nextItemId, newItem.id + 1); // keep future drops this session id-safe, same as applySaveToPlayer()
    recalculatePlayerStats();
    updateHUD();
    autoSave(); // persists the merged live state -- the freshest picture of this run
    profileName = currentProfileName;
  } else {
    const raw = localStorage.getItem(key);
    if (!raw) {
      showShopMessage('That save no longer exists.', true);
      closeSlotPicker();
      renderShopScreen();
      return;
    }

    let save;
    try {
      save = JSON.parse(raw);
    } catch (e) {
      showShopMessage('That save is corrupted and could not be updated.', true);
      return;
    }

    save.inventory = save.inventory || [];
    save.inventory.push(newItem);

    const currentTier = savedEquippedTier(save, save[equippedIdField]);
    const currentBonus = currentTier ? bonusTable[currentTier] : 0;
    if (bonusTable[tier] > currentBonus) {
      save[equippedIdField] = newItem.id;
    }

    localStorage.setItem(key, JSON.stringify(save));
    profileName = save.profileName || 'Hero';
  }

  setShopCurrency(currency - cost);

  const modeLabel = mode === 'endless' ? 'Endless' : 'Normal';
  showShopMessage(`Sent to ${profileName || 'Hero'} (${modeLabel})!`, false);
  closeSlotPicker();
  renderShopScreen();
}

// Which overlay screen (by element id) the shop was opened from, and
// therefore where its Back button should return to -- set right before
// showShopScreen() is called from each entry point (the splash screen's
// Shop button and the title screen's Shop button, see init()), since
// showShopScreen()/hideShopScreen() themselves are shared, unmodified, by
// both entry points.
let shopReturnScreenId = 'splash-screen';

/** The Shop button's handler (splash screen or title screen, whichever set
 *  shopReturnScreenId beforehand): hides that screen and shows the shop
 *  screen in its place. */
function showShopScreen() {
  document.getElementById(shopReturnScreenId).classList.add('hidden');
  clearShopMessage();
  closeSlotPicker();
  renderShopScreen();
  document.getElementById('shop-screen').classList.remove('hidden');
}

/** The shop screen's Back button: returns to whichever screen it was opened
 *  from (see shopReturnScreenId). */
function hideShopScreen() {
  document.getElementById('shop-screen').classList.add('hidden');
  document.getElementById(shopReturnScreenId).classList.remove('hidden');
}


// -----------------------------------------------------------------------------
// SECTION 13: Main loop and startup
// -----------------------------------------------------------------------------

function gameLoop(timestamp) {
  // While the title screen is up there's no dungeon/player to simulate or
  // draw yet (or there still is one, but it's paused behind the Menu
  // button) -- either way, skip straight to scheduling the next frame.
  if (onTitleScreen) {
    requestAnimationFrame(gameLoop);
    return;
  }

  if (!lastTimestamp) lastTimestamp = timestamp;

  // Delta time in seconds since the previous frame. Clamped to a max of
  // 50ms so that if the browser tab was backgrounded (or the debugger
  // paused execution) for a while, we don't simulate one giant leap when
  // it resumes -- the player wouldn't be able to react to enemies suddenly
  // moving a huge distance in one step.
  let dt = (timestamp - lastTimestamp) / 1000;
  dt = Math.min(dt, 0.05);
  lastTimestamp = timestamp;

  update(dt);
  render();
  updateHUD();
  // The minimap is a 3x3 dungeon-grid concept; endless mode's `rooms` is a
  // 1x1 array, so indexing into a 3x3 worth of cells here would throw.
  if (gameMode === 'normal') updateMinimap();

  requestAnimationFrame(gameLoop);
}

function init() {
  canvas = document.getElementById('gameCanvas');
  ctx = canvas.getContext('2d');

  loadSprites();
  setupInput();
  document.getElementById('restart-btn').addEventListener('click', restartGame);
  document.getElementById('close-inventory-btn').addEventListener('click', toggleInventory);
  document.getElementById('menu-btn').addEventListener('click', goToMenu);
  document.getElementById('play-btn').addEventListener('click', handlePlay);
  document.getElementById('shop-btn').addEventListener('click', () => {
    shopReturnScreenId = 'splash-screen';
    showShopScreen();
  });
  document.getElementById('title-shop-btn').addEventListener('click', () => {
    shopReturnScreenId = 'title-screen';
    showShopScreen();
  });
  document.getElementById('shop-back-btn').addEventListener('click', hideShopScreen);
  document.getElementById('shop-slot-cancel-btn').addEventListener('click', closeSlotPicker);
  document.getElementById('mode-normal-btn').addEventListener('click', () => chooseMode('normal'));
  document.getElementById('mode-endless-btn').addEventListener('click', () => chooseMode('endless'));
  document.getElementById('mode-back-btn').addEventListener('click', showModeSelect);

  // The splash screen is visible by default in the HTML (#title-screen
  // starts with the "hidden" class) -- onTitleScreen is already true from
  // its declaration, which is enough to keep gameLoop() paused until Play
  // is clicked, so there's nothing else to do here to show it.
  requestAnimationFrame(gameLoop);
}

// Wait for the HTML document to be fully parsed before touching any
// elements (getElementById would fail on elements that don't exist yet if
// this script ran too early -- but since we load game.js at the very end
// of <body>, DOMContentLoaded will actually already have fired by then in
// most cases; listening for it anyway makes this safe regardless of where
// the <script> tag ends up).
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
