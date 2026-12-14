![Blockwright](docs/catalog.png)

# Blockwright

A self-hosted catalog, map builder and print-plate maker for Dungeon Blocks terrain.
Browse your STL files with pictures and a 3D viewer, open and edit map designs in 2D with a 3D preview, and turn a map's build list into ready-to-slice 3MF plates.
It also makes grids and merges 1x1 blocks into one piece to print.

Blockwright is based on [dblocks](https://github.com/ringmaster/dblocks) by Owen Winkler, and has been changed a lot since (December 2026).
It is an unofficial fan project, not made by or affiliated with the makers of Dungeon Blocks or dungeonblocksbuilder.com.

This repository holds no models. You need your own Dungeon Blocks STL files and PDFs.

The page is a Svelte 5 app built with Vite.
The 3D viewer is Online 3D Viewer.
The zip is built in the browser with client-zip.

## Run it on your computer

It runs on Windows, macOS and Linux.

### What you need first

- **Node.js 22.12 or later**, which includes npm. Use the LTS version.
- **Git**, to clone the repo. Without Git, use "Code > Download ZIP" on the repo page and unzip it.
- **On macOS, optionally, Swift.** It is needed only for a set PDF that the repo has no stored picture positions for (see below). It comes with the Xcode command line tools.

Install them with these commands, or with the installers from https://nodejs.org and https://git-scm.com.

| System | Command |
|--------|---------|
| Windows (PowerShell) | `winget install OpenJS.NodeJS.LTS`, then `winget install Git.Git` |
| macOS | `xcode-select --install` for Git and Swift, then the Node.js installer from https://nodejs.org |
| Linux | Git from your package manager. Your distribution's Node.js can be too old; use https://nodejs.org/en/download instead. |

Open a new terminal after you install, then check the versions with `node --version` and `git --version`.
`npm start` stops with a message when Node.js is older than 22.12.

The pictures of the blocks are cut from the set PDFs.
The repo stores where each picture is on each page, for the exact PDFs it was made from, in `tools/stored/pictures/`.
When your PDF is the same file, the pictures are cut on any system.
When it is a different version, the build finds the pictures with macOS text recognition.
On Windows and Linux, a set with a different PDF, or without its PDF, shows a drawn box with each block's footprint instead.
Everything else works the same.

### Steps

1. Clone the repo: `git clone <repo url>`
2. In the cloned directory, run `npm install`.
3. Run `npm start`.
4. Open http://127.0.0.1:8080 in a browser.
5. In the form that appears, click "Browse…" and choose the folder that holds your STL files and PDFs, then click "Save and build the library".
   You can also paste the path; on Windows, Explorer's "Copy as path" works.

The server checks the settings, writes them to `blockwright.config.json`, and builds the library.
The catalog shows a few seconds after the build lists your files.
It lists only the models in your STL folder.

The repo stores the measurements of every STL file and the result of each classic grid conversion, in `tools/stored/`.
A file with the same name and size as a stored one is not read when the catalog is first made.
The build then reads those files in the background, and updates the catalog if one differs.

Without "Keep a local copy", the pictures and the classic grid versions of XL blocks are made when the page first asks for them:

- A card shows a drawn box until its picture is cut, which takes less than a second.
- The viewer shows "Please wait, caching rendered classic base..." while it converts a classic grid block, which takes a few seconds.
- Adding a classic grid block to the queue starts its conversion, so the zip does not wait for it.
- When nothing else is asked for, the server makes the rest.

The STL folder can have any subfolders, and the catalog only reads it.
By default, the catalog serves the STL files and PDFs from where they are.
The `library` folder beside the settings file then holds only the catalog, the pictures and the converted XL blocks.

To work from a local copy of the STL files (much faster when they are on a cloud or network drive), check "Keep a local copy of the STL files" and give a new or empty folder. The copy is only a cache: notes, pictures and custom blocks made in the app are always saved next to the original STL files, so the copy can be deleted and rebuilt at any time.
The copies need about as much disk space as the STL folder.
A folder with copies can also be served by any static web server (see `npm run deploy` below).

Each later `npm start` updates the library in the background and handles only new or changed files.
Run `npm start -- --skip-library` to serve without checking for new files.
To change the folders, click "Settings" in the catalog.

### Desktop app

`npm run app` builds the page and opens Blockwright in its own window (Electron) instead of a browser.
It runs the same server as `npm start`, on 127.0.0.1 port 47615 (another free port when that one is taken), and uses the same settings.
Only one copy runs at a time; starting it again brings its window to the front.
Closing the window stops the app and any library build, which continues at the next start.

`npm run dist:linux` builds `dist-app/Blockwright-<version>-x86_64.AppImage`, one file that runs on most Linux desktops without Node.js.
The packaged app keeps its settings and library in `~/.config/Blockwright`.
`npm run dist:win` builds the Windows installer (`Blockwright-<version>-setup.exe`) and a portable `Blockwright-<version>-portable.exe` that runs without installing; build it on Windows.
The "Build apps" GitHub Actions workflow builds the AppImage and both Windows files: run it from the Actions tab, or push a tag such as `v0.2.0`, and download the files from the run.
The Windows files are not signed yet, so Windows SmartScreen warns before the first start ("More info", then "Run anyway").
The app's files are not packed into an asar archive, because the library build runs as a separate process and cuts pictures in worker threads, which both load their code from plain files.

### Settings

`blockwright.config.json` is not in git. The setup form writes `stlFolder`, `organize` and `libraryFolder`.
You can also write the file by hand; `blockwright.config.example.json` shows the format.
A relative folder is relative to the folder that holds the settings file.

Where the settings file (and, by default, the library) is kept:

1. The path in the `BLOCKWRIGHT_CONFIG` environment variable, if it is set.
2. The project folder, if `blockwright.config.json` (or an old `dblocks.config.json`) is already there.
3. Otherwise the per-user app folder:

| System | Folder |
|--------|--------|
| Linux | `~/.config/Blockwright` (or `$XDG_CONFIG_HOME/Blockwright`) |
| Windows | `%APPDATA%\Blockwright` |
| macOS | `~/Library/Application Support/Blockwright` |

An old `dblocks.config.json` is renamed to `blockwright.config.json` the first time it is read.

| Setting | Default | Meaning |
|---------|---------|---------|
| `stlFolder` | none | The folder with your downloaded STL files and PDFs |
| `organize` | `false` | `true` copies the STL files and PDFs into `libraryFolder`, sorted by set. `false` serves them from `stlFolder`. |
| `libraryFolder` | `library` | Where the library is built and served from. The setup form sets it only with `organize`. |
| `host` | `127.0.0.1` | The address to serve on. Use `0.0.0.0` to open the catalog from other devices on your network. |
| `port` | `8080` | The port to serve on |
| `deployFolder` | none | The site folder that `npm run deploy` copies the page to |

The form only accepts changes from the computer that runs the catalog, even when `host` is `0.0.0.0`.
It refuses a library folder that holds other files, or one inside the STL folder, because the build writes into it.

## Colors from the set pictures

The viewer's **Colorize** button colors a block from its picture, in the browser.
It works on a static copy of the page too.
It takes about 15 seconds for an Ultimate Dungeon block and about 40 seconds for an XL block, which also colors its classic grid version.
A bar shows the progress and the time left.

When it is done, choose **Plain**, **Full color** or **Filaments**.
The Standard and Classic grid buttons keep the colors, and the view stays where it is.
**Download painted 3MF** saves the version on screen with each triangle painted with its filament, for Snapmaker Orca and other Orca-based slicers.
Add the filaments in the listed order.

A set can have a filament scheme in `tools/colorize-schemes/`, so that the same color prints with the same filament on every block of the set.
Without one, each block gets the filaments that best fit its own picture.
Make or update a scheme with:

```sh
node tools/colorize.js scheme <SET>
```

This analyzes every block of the set, which takes about 10 minutes for 200 blocks, and writes `colorize-out/<SET>/set.html` with every block in its filaments.
A rule in the scheme file sets the filament of a color whose nearest filament looks wrong, such as the water in Maxi Jungle.
Rebuild the page after a scheme changes, because the page includes the schemes.

## The library folder

| Path | Contents |
|------|----------|
| `catalog.json` | Every model with its set, size, purposes, tags and picture |
| `files.json` | Without `organize`: the library path of each STL file and PDF, mapped to its file in the STL folder (the page is served from these) |
| `sources.json` | Always: the same map, used to find the original of a copied STL, where notes, pictures and custom blocks are kept |
| `sets/<set>/stl/` | With `organize`: the set's STL files |
| `sets/<set>/images/` | One picture per model, cut from the set's PDF, and `thumbs.json` |
| `sets/<set>/<PDF>` | With `organize`: a copy of the set's "All blocks" PDF |
| `sets/<set>/stl-classic/` | XL blocks converted for the classic grid |
| `sets/basics/stl/` | With `organize`: grids, borders, keys and adaptors |
| `sets/hg2-haunted-graveyard-non-denominational/` | The pictures of the HG2 alternate versions, and with `organize`, their STL files and PDF |
| `.cache/measurements.json` | STL sizes and hashes, so a rebuild skips unchanged files |
| `.cache/classic-grid.json` | Classic grid conversion results, so a rebuild skips unchanged XL blocks |
| `.cache/on-demand.json` | The pictures and classic grid blocks that the server makes when the page asks for them |

## Other commands

Rebuild the library without serving it. `--source`, `--library` and the copy setting default to the config file.

```sh
npm run library -- [--source <STL folder>] [--library <library folder>] [--copy | --no-copy]
```

- `--copy` copies the STL files and PDFs into the library, as `organize` does. `--no-copy` writes `files.json` instead.

- Add `--dry-run` to write the catalog and pictures without copying STL or PDF files or converting XL blocks.
- Add `--pictures` to extract every set's PDF pictures again.

Work on the page with live reload. The dev server reads the library from `libraryFolder`:

```sh
npm run dev
```

Host the catalog on a static web server, such as Caddy, with the library in a `library/` folder next to the page.
The library must be built with `--copy`, because a static server cannot read `files.json`.

```sh
npm run deploy
```

This runs the tests, builds the page, and copies it to `deployFolder` as `catalog.html` with its `assets/` folder.
It changes nothing else in that folder.

Save the stored data in `tools/stored/`: the measurements, the classic grid results and the picture positions.
Run it after a set is added to `tools/sets.js` or the seller changes a file. It needs macOS.
It reuses the library's caches, so it reads only new or changed files. Commit `tools/stored/` afterward.

```sh
npm run stored-data -- [--source <STL folder>] [--library <library folder>]
```

For how the catalog is made, the generators, the block merge and the tests, see [about.md](about.md).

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
| [three.js](https://github.com/mrdoob/three.js) | The top views in the merge dialog | [MIT](https://github.com/mrdoob/three.js/blob/dev/LICENSE) |
| [client-zip](https://github.com/Touffy/client-zip) | The zip download | [MIT](https://github.com/Touffy/client-zip/blob/master/LICENSE.txt) |
| [jpeg-js](https://github.com/jpeg-js/jpeg-js) | Cutting the block pictures from the PDFs in the library build | [BSD-3-Clause](https://github.com/jpeg-js/jpeg-js/blob/master/LICENSE) |
| [Manifold](https://github.com/elalish/manifold) (`manifold-3d`) | The block merge, and the classic grid conversion in the library build | [Apache-2.0](https://github.com/elalish/manifold/blob/master/LICENSE) |
| [openscad-wasm](https://github.com/openscad/openscad-wasm) | OpenSCAD for the grid maker and the magnet pusher | [GPL-2.0](https://github.com/openscad/openscad-wasm/blob/main/COPYING) |

The `openscad-wasm` package on npm is a WebAssembly build of [OpenSCAD](https://github.com/openscad/openscad) ([license](https://github.com/openscad/openscad/blob/master/COPYING)).
The package does not name its source repository. OpenSCAD's source, and the project that builds OpenSCAD for WebAssembly, are at the two links above.

The libraries that these libraries use, and the development tools such as Vite and Vitest, are listed with their versions in `package-lock.json`.
Each one's license is in its folder in `node_modules` after `npm install`.
