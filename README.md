# Blockwright

**A desktop app for your Dungeon Blocks collection: browse every block you own, design maps, and turn them into print plates, all on your own computer.**

![The catalog](docs/screenshots/catalog.png)

Blockwright reads the Dungeon Blocks STL files and set PDFs you already downloaded. It cuts a picture of every block from the PDFs, sorts them by set and category, and gives you tools to plan, combine and print them.

It is an unofficial fan project, not made by or affiliated with the makers of Dungeon Blocks or dungeonblocksbuilder.com. It holds no models: you need your own Dungeon Blocks files.

## What it does

### A catalog of everything you own

Every block from every set you have, with its picture from the set PDF. Search by name or code, filter by set, category, height, footprint and more, and open any block in 3D.
Add your own notes and tags, set a picture for blocks the PDF does not show, and queue blocks to download as one zip.

![A block in the viewer](docs/screenshots/viewer.png)

### Colors from the set pictures

**Colorize** paints a block from its picture, then shows it in full color or in your filaments. Download it as a painted 3MF for Orca-based slicers.

![A block colored from its picture](docs/screenshots/colorize.png)

### A map builder

Lay out a dungeon in 2D on several levels, and see it in 3D as you go. Open and save designs in the dungeonblocksbuilder.com format, so maps you made there open here.
The build list counts every block the map needs, and queues their STLs in one click.

![The map builder](docs/screenshots/map-builder.png)

### Print plates from a map

**Make print plates** packs a map's build list onto build plates and writes a 3MF project for Bambu Studio (Bambu Lab A1 and A1 mini) or ElegooSlicer (Elegoo Centauri Carbon), with a printable plate list.

![Print plates for a map, printing only what the collection is missing](docs/screenshots/plates.png)

### Track what you have printed and painted

Count the prints and painted copies of each block from its viewer, from a map's build list, or straight after making plates. Filter the catalog to what you have not printed yet, see each map's "still to print" list, follow each set's progress, and move your counts in and out as CSV.

![The collection page](docs/screenshots/collection.png)

### Kitbash your own blocks

Set any STL on a Dungeon Blocks base, from another creator's model to another block from your catalog, and join them into one printable block that fits the grid. Save it straight into your catalog as a custom block.

![Kitbash](docs/screenshots/kitbash.png)

### Merge blocks and make grids

Join 1x1 blocks into one bigger piece, with a plug under each square for the classic grid or one plug for the XL grid. Make grids of any size, with optional magnet holes.

![Merged blocks](docs/screenshots/merge.png)

### Check the catalog

A check runs after each library update: it finds files that are copies of other blocks, sizes that do not match the name, and blocks without a picture. The **Review** page shows each block's PDF picture next to a render of its STL, so you can check a whole set at a glance.

![The review page](docs/screenshots/review.png)

## Download

Download the latest version (older ones are on the [Releases page](https://github.com/accidental-expert/blockwright/releases)):

| System | File |
|--------|------|
| Linux | [`Blockwright-x86_64.AppImage`](https://github.com/accidental-expert/blockwright/releases/latest/download/Blockwright-x86_64.AppImage): make it executable, then run it. |
| Windows | [`Blockwright-setup.exe`](https://github.com/accidental-expert/blockwright/releases/latest/download/Blockwright-setup.exe) to install, or [`Blockwright-portable.exe`](https://github.com/accidental-expert/blockwright/releases/latest/download/Blockwright-portable.exe) to run without installing. |
| macOS | No app yet: [run it from source](docs/developers.md#run-it-on-your-computer). |

The Windows files are not signed yet, so Windows SmartScreen warns the first time: choose **More info**, then **Run anyway**.

From version 0.1.3 on, the AppImage and the installed Windows app update themselves: see [Updates](docs/user-guide.md#updates).

## Getting started

1. Start Blockwright.
2. Click **Browse…** and choose the folder that holds your Dungeon Blocks STL files and PDFs. Any folder layout works; subfolders are searched too.
3. If that folder is on a cloud or network drive, tick **Keep a local copy of the STL files**. Everything is much faster from a copy on your own disk.
4. Click **Save and build the library**.

The first build reads every file and cuts the pictures from the PDFs. The catalog shows within seconds and fills in as the build goes. Later starts only look at new or changed files.

![First-time setup](docs/screenshots/setup.png)

The [user guide](docs/user-guide.md) explains every part of the app.

## More

- [User guide](docs/user-guide.md): how to use the catalog, the map builder, print plates, Kitbash and the rest.
- [How Blockwright finds your files](docs/folder-layout.md): folder names that matter, and how set PDFs are matched.
- [Builder codes](docs/builder-codes.md): where dungeonblocksbuilder.com numbers blocks differently from the files.
- [For developers](docs/developers.md): running from source, building the apps, settings and commands.
- [How it works](about.md): how the catalog, pictures and merges are made.

## Credits

Blockwright is based on [dblocks](https://github.com/ringmaster/dblocks) by Owen Winkler, and has been changed a lot since (December 2026).

## License

Copyright (C) 2026 Owen Winkler (original dblocks)
Changes Copyright (C) 2026 the Blockwright contributors

This program is free software: you can redistribute it and change it under the terms of the [GNU General Public License](LICENSE), version 2 or (at your option) any later version.
It comes with no warranty. See [LICENSE](LICENSE) for the full terms.

This repository holds no model files, and no code from the libraries below.
`npm install` downloads the libraries, each under its own license.
The page that `npm start` builds includes them, except jpeg-js, which only the library build uses. A copy of a built page must follow their licenses too.

| Library | What it does here | License |
|---------|-------------------|---------|
| [Svelte](https://github.com/sveltejs/svelte) | The page framework | [MIT](https://github.com/sveltejs/svelte/blob/main/LICENSE.md) |
| [Online 3D Viewer](https://github.com/kovacsv/Online3DViewer) | The 3D viewer | [MIT](https://github.com/kovacsv/Online3DViewer/blob/master/LICENSE.md) |
| [three.js](https://github.com/mrdoob/three.js) | The map builder's and Kitbash's 3D views, and the top views in the merge dialog | [MIT](https://github.com/mrdoob/three.js/blob/dev/LICENSE) |
| [client-zip](https://github.com/Touffy/client-zip) | The zip download | [MIT](https://github.com/Touffy/client-zip/blob/master/LICENSE.txt) |
| [jpeg-js](https://github.com/jpeg-js/jpeg-js) | Cutting the block pictures from the PDFs, and the catalog check's renders | [BSD-3-Clause](https://github.com/jpeg-js/jpeg-js/blob/master/LICENSE) |
| [Manifold](https://github.com/elalish/manifold) (`manifold-3d`) | Kitbash, the block merge, and the classic grid conversion in the library build | [Apache-2.0](https://github.com/elalish/manifold/blob/master/LICENSE) |
| [openscad-wasm](https://github.com/openscad/openscad-wasm) | OpenSCAD for the grid maker and the magnet pusher | [GPL-2.0](https://github.com/openscad/openscad-wasm/blob/main/COPYING) |

The `openscad-wasm` package on npm is a WebAssembly build of [OpenSCAD](https://github.com/openscad/openscad) ([license](https://github.com/openscad/openscad/blob/master/COPYING)).
The package does not name its source repository. OpenSCAD's source, and the project that builds OpenSCAD for WebAssembly, are at the two links above.

The libraries that these libraries use, and the development tools such as Vite and Vitest, are listed with their versions in `package-lock.json`.
Each one's license is in its folder in `node_modules` after `npm install`.
