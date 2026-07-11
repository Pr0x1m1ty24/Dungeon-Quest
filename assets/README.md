# assets/

Real sprite sheets from the **Pixel Crawler — Free Pack** (Anokolisa), copied
in from `assets/_incoming/` and used by `game.js`.

## hero/

The "Body_A" character rig, as directional animation sheets (each a single
row of 64x64 frames):

- `idle_down.png`, `idle_side.png`, `idle_up.png` — 4 frames
- `walk_down.png`, `walk_side.png`, `walk_up.png` — 6 frames
- `attack_down.png`, `attack_side.png`, `attack_up.png` — 8 frames (the "Slice" sword-swing animation)

There's no separate left-facing sheet — `game.js` reuses `*_side.png`
mirrored horizontally when the player faces left.

## enemies/

Idle/run/death sheets for all 8 regular enemy types (Orc Crew: `orc`,
`orc_rogue`, `orc_shaman`, `orc_warrior`; Skeleton Crew: `skeleton_base`,
`skeleton_mage`, `skeleton_rogue`, `skeleton_warrior`), named
`{type}_idle.png`, `{type}_run.png`, `{type}_death.png`.

`orc_warrior` and `skeleton_base` do double duty: they're also the two
possible boss sprites (one is picked at random per dungeon) — `game.js`
just draws them at 2x scale and with boosted stats when used as the boss,
no separate boss art needed.

## items/

Empty for now. Weapon/armor loot drops look for
`{category}_{tier}.png` here (e.g. `weapon_bronze.png`, `armor_diamond.png`
— 8 files total, `weapon`/`armor` x `bronze`/`iron`/`gold`/`diamond`).

`Icons/Resources.aseprite` in the source pack was checked first (it's the
only "Icons" file in the pack, and the obvious place equipment icons would
live), but exporting it turned out to show it's a farming/crafting resource
sheet — carrots, cabbages, wood logs, etc. — not weapons, armor, or
potions. No matching icon art exists anywhere else in the pack either, so
every item drop currently falls back to a tier-colored placeholder square
(see "Fallback behavior" below). Dropping in real art with the filenames
above would be picked up automatically, no code changes needed.

## backgrounds/

`dungeon_floor.png` — a single full-scene backdrop (not a repeating tile),
sourced from the separate **"Old Dungeon"** pack (`assets/_incoming/Old
Dungeon/OldDungeon.png`, the flattened 1920x1080 composite of its 6
parallax layers — border frame, pillars, torches, glow, cobwebs). Drawn by
`drawFloor()`/`drawBackgroundCover()` scaled-to-cover (like CSS
`background-size: cover`) since the room canvas is 4:3 but the source art
is 16:9 — a plain stretch would squash it, so it's uniformly scaled up and
center-cropped instead. The boss room's red tint is now a translucent red
overlay drawn on top of this image rather than a different base fill
color.

The source folder's individual numbered layers (`0.png`-`5.png`, at both
1920x1080 and 320x180) weren't used — only the pre-flattened composite was
needed for a static floor. They're still there in `_incoming/` if a future
change wants the torch glow as an animated layer on its own.

## Fallback behavior

No image here is required for the game to run. If a file is missing, fails
to load, or is ever removed, `drawAnimatedSprite()` in `game.js` falls back
to drawing a simple colored placeholder rectangle instead (blue for the
hero, red for enemies/boss) — so the game always renders something and
never breaks. `potion.png` doesn't exist yet (no potion art was in the
source pack), so it always falls back to a green circle.

Item drops fall back the same way, to a small square colored by tier
(bronze/iron/gold/diamond — see `TIER_COLORS` in `game.js`, kept in sync
with the `.tier-*-bg` CSS classes used by the inventory panel) with a
glyph on top so weapon vs. armor is still distinguishable: a diagonal
blade stroke for weapons, a rounded shield outline for armor.

If `dungeon_floor.png` is missing, `drawFloor()` falls back to the
original placeholder floor (a flat tinted rectangle with a faint grid
overlay) exactly as it rendered before this background art existed.

## License

Pack license is copied at
`assets/_incoming/Pixel Crawler - Free Pack 2.11/Pixel Crawler - Free Pack/Terms.txt`
— free for commercial/non-commercial use, no credit required, but the pack
itself can't be resold or re-marketed even if modified.
