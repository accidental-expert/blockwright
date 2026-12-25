# Builder codes and file codes

Every block has a code such as `UD-001`. Usually the code on the STL file and the code dungeonblocksbuilder.com uses are the same.
For a few Ultimate Dungeon bonus blocks and the basics they are not, and some file codes mean a *different* block in the builder.

Blockwright's maps use the builder's codes, so a map opens the same here and in the builder.

## The blocks whose codes differ

| Block | Code on the file | Builder code |
|---|---|---|
| Wall Round Angle | UD-101 | UD-093 |
| Stair Without Bones | UD-102 | UD-094 |
| Stair Angle Without Bones | UD-103 | UD-095 |
| Wall Corner | UD-105 | UD-096 |
| Wall Diagonal | UD-106 | UD-097 |
| Prison Cell Door 2 | UD-109 | UD-098 |
| Level Grid 1x1 | UD-107 | UD-911 |
| Level Grid 2X2 | UD-095 | UD-922 |
| Level Grid 2X3 | UD-096 | UD-923 |
| Level Grid 3X3 | UD-094 | UD-933 |
| Level Grid 3X6 | UD-097 | UD-936 |
| Grid 3X3 | (no code) | BB-001 |
| Key 2 | UD-108 | BB-003 |
| XL Lock Grid ("XL Basic Grid" in the builder) | (no code) | BB-004 |

The Ultimate Dungeon PDF numbers its pictures the builder's way: picture 093 is Wall Round Angle, not the file UD-093.

Two files have a code the builder uses for another block, and are not in the builder at all:

- **UD-093 Key**: builder UD-093 is Wall Round Angle.
- **UD-098 Border Straight Line**: builder UD-098 is Prison Cell Door 2.

A map saves these two by name (`UD:Key`, `UD:Border Straight Line`) so they cannot turn into the other block when the map is opened.
UD-099 Border Angle keeps its code: the builder does not use UD-099.

## What you see in Blockwright

- **Block picker in the map builder:** each picture is labelled with the builder code. Where the file code differs, it is shown underneath in small type ("file UD-101"). The two blocks the builder does not have are labelled with their name and file code.
- **Searching:** either code finds the block.
- **Build list:** file codes, because that is what you look up on disk and print. A block whose builder code differs says so, for example "UD-101 Wall Round Angle (builder UD-093)".

## Where this lives in the code

`BUILDER_CODES` in `src/lib/layout.js` lists the builder codes, each marked *confirmed* (checked against a build list the builder printed) or *inferred* (worked out from real designs). `blockLabel` and `layoutCodeFor` in the same file decide what is shown and what a map saves.

## Blocks that share a name

The Infinite Spaceship set comes with its own Border and Border Angle (2024), which look like the older UD-098/099 borders in a list.
Blockwright shows them as **Sci-Fi Border** and **Sci-Fi Border Angle** (`DISPLAY_NAMES` in `tools/sets.js`).
Only the name shown changes: the files keep their names, and maps still save them as `BASE:Border` and `BASE:Border Angle`.
