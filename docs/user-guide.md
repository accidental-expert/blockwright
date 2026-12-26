# Blockwright user guide

How to use each part of Blockwright. To install it, see the [README](../README.md#download).

- [Setting up](#setting-up)
- [The catalog](#the-catalog)
- [A block in the viewer](#a-block-in-the-viewer)
- [Custom blocks](#custom-blocks)
- [Replacing a block](#replacing-a-block)
- [The download queue](#the-download-queue)
- [The map builder](#the-map-builder)
- [Print plates](#print-plates)
- [Your collection](#your-collection)
- [Kitbash](#kitbash)
- [Merge blocks](#merge-blocks)
- [Make a grid](#make-a-grid)
- [Checking the catalog](#checking-the-catalog)
- [Updates](#updates)
- [Where your files go](#where-your-files-go)

## Setting up

The first time Blockwright starts, it asks for your **STL folder**: the folder with the Dungeon Blocks STL files and set PDFs you downloaded.

- Any layout works. Blockwright looks through the folder and every folder inside it, and works out each block's set from its file name.
- Put the set PDFs anywhere in that folder. The pictures of the blocks are cut from them.
- Put your own blocks in a folder called **Custom Blocks** directly inside the STL folder (see [Custom blocks](#custom-blocks)).

[How Blockwright finds your files](folder-layout.md) has the details.

**Keep a local copy of the STL files** copies them to a folder on your own disk and works from there. Tick it when your STL folder is on a cloud drive (pCloud, Dropbox, OneDrive) or a network share: reading thousands of files over the network is slow. The copy needs about as much space as the STL folder. It is only a cache: your notes, pictures and custom blocks always stay next to the original files, so the copy can be deleted at any time and is made again at the next start.

**Save print plates in another folder** is for print plates only; by default they go to `3mf-Plates/` in your STL folder.

Click **Save and build the library**. The first build reads every file and can take a while, most of all with a local copy of a cloud drive; you can stop it and it continues where it stopped at the next start. Every later start only looks at new or changed files.

A file or folder that Blockwright cannot read is skipped, and the catalog says how many were. Click **Show the list** to see which ones and why. The next start tries them again.

If the build fails, the setup page shows the error. **Copy log** copies the details for a problem report, and the full log is in `library-build.log` beside Blockwright's settings file; the page shows where. The log contains file and folder names from your computer.

To change the folders later, click **Settings** in the catalog.

## The catalog

The catalog shows every block in your STL folder with its picture from the set PDF.

- **Search** by name, code (such as `UD-025`) or set.
- **Filters** narrow the list by set and by:
  - **Purpose**: the block's categories, such as Walls, Floors & ground, Doors, windows & arches, Stairs, levels & bridges, Furniture & props, Storage & organizers, Grids, and Bases, keys & borders. Categories come from the block's name and height; a block can be in more than one.
  - **Height**, **Footprint** (in 35 mm squares) and **Scale** (standard or XL).
  - **Logo**: "No Logo" (NL) files have no logo on the bottom.
  - **Picture**: blocks with a PDF picture, a picture you added, or none.
  - **My tags**: tags you added to blocks.
- Click a block to open it in the viewer.
- **Add to queue** on a block puts it in the [download queue](#the-download-queue).

## A block in the viewer

The viewer shows the block in 3D: drag to turn it, scroll to zoom, right-drag to move it.

- **Versions**: an XL block also has a **Classic grid** version, converted to stand on the classic grid. Some sets have alternate versions, such as the Haunted Graveyard non-denominational blocks.
- **Picture**: when the set PDF has no picture of a block, **Add picture** uses an image file, **Use this view** uses the 3D view as you have turned it, and pasting an image works too. The picture is saved next to the STL file.
- **Notes** and **My tags** are yours: print settings, paint schemes, "printed", "boss room". They are saved in a small text file next to the STL.
- **Show in folder** opens the folder with the block's STL file.
- **Download STL** saves the file; **Open the set PDF** opens the set's PDF.

## Custom blocks

Blocks in the **Custom Blocks** folder of your STL folder, and blocks you save from [Kitbash](#kitbash), are custom blocks. They work like any other block, with a few extras in the viewer:

- **Name**: show the block under a better name than its file name. The file keeps its name.
- **Categories**: Blockwright works out categories from the name. Tick categories to choose them yourself; untick them all to go back to the automatic ones.
- **Delete this custom block…** moves the STL file, its notes and its picture to the system trash, so you can get them back from there.

Every file in the Custom Blocks folder is a custom block, even when its name starts with a set code.

## Replacing a block

To use your own version of an official block, such as a repaired file, put it in place of the original with **exactly the same file name** (for example `UD-001-Wall.stl`). Blockwright sees the changed file the next time it starts and measures it again. Everything else carries over:

- **Picture**: pictures from the set PDF are matched by the set code and number in the file name, so the block keeps its picture.
- **Notes and your own picture**: they are kept next to the STL under the same name, so they stay with it.
- **Maps and your collection**: both refer to the block by its code, so your maps and your printed and painted counts carry over.
- **Downloads and print plates** use your file from then on.

Keep the original outside your STL folder if you want a backup. Blockwright reads every folder inside the STL folder, so with two files of the same name it shows both: the newer one as the block and the other as an "older version".

## The download queue

**Add to queue** collects blocks from anywhere in the catalog. Open the queue from the top bar to see them, then **Download zip** to save all their STL files in one zip. The map builder can fill the queue with everything a map needs.

## The map builder

**Map builder** opens a 2D grid for planning a map, with a 3D view beside it.

- **Placing blocks**: find a block in the list (search by name or code, such as `wall` or `MT1-012`), then click the grid to place it.
- **Tools**:

  | Key | Tool or action |
  |-----|----------------|
  | V | Select and move blocks (arrow keys move the selected blocks) |
  | B | Place the chosen block |
  | C | Place more of the block selected in the grid or the 3D view, or of the one under the pointer in the grid, turned the same way |
  | E | Erase blocks |
  | R | Turn the block, or all the selected blocks together (Shift+R turns them even over other blocks). Works while dragging too |
  | Delete | Remove the selected blocks |
  | Ctrl+click | Add a block to the selection, or take it out (in the grid or the 3D view) |
  | Ctrl+drag | Select every block in a box, starting anywhere |
  | Ctrl+A | Select the whole level |
  | Ctrl+C / Ctrl+X / Ctrl+V | Copy / cut / paste the selected blocks |
  | F | Fit the map in both views |
  | Page Up / Page Down | Go up or down a level |
  | Ctrl+Z / Ctrl+Shift+Z or Ctrl+Y | Undo / redo |
  | Ctrl+S | Save |

- **Several blocks at once**: select them, then drag one to move them all, or turn, copy or delete them together; each is one step to undo. A selection is always on one level. After **Ctrl+V** the copied blocks follow the pointer: go to the level you want, turn them with R, and click to place them. They can also go into another map: copy, open the other map, then paste. A spot that is taken shows red; hold Shift to place over it.
- **Swapping blocks**: select one or more blocks, click **Replace…** above the map, then pick the new block in the panel on the right. It goes in the same place, turned the same way. To change every block of one kind on a level, click one, then **Select all**, then **Replace…**. A block is left alone when the new one is larger and would cover a neighbour.
- **Levels**: **Add level** builds upward. **Show levels below** draws the levels under the one you are editing, faded, and each level can be hidden in both views.
- **The 3D view**: drag to orbit, right-drag to pan, scroll to zoom. Clicking a block there selects it.
- **Resizing the views**: drag the line between the 2D grid and the 3D view to give either one more room (or focus it and use the arrow keys). Double-click it for half and half. Blockwright remembers the split.
- **Saving and opening**: **Open…** lists the maps in the `Maps` folder of your STL folder, tagged by where they came from: **Official** (`Maps/Official/`, the maps that come with the sets), **Community** (`Maps/Community/`, maps other people shared) and **Your Maps** (`Maps/Your-Maps/`). Subfolders inside them, such as one per set or per author, are fine. **Save** (Ctrl+S) writes to `Maps/Your-Maps/`: your own maps are saved in place, and saving an official or community map makes a copy there, so the original is never changed. The list also shows, as **Official**, the maps that come inside the set downloads: when the library is built, Blockwright looks in each set's folder for map files and for zips with "map" in the name (such as `Pirate Ship Builder Maps.zip`), so you do not have to unzip them. A map that is already in `Maps/` is shown once. Blockwright makes the three folders the first time you open the list, and **Show Maps folder** there opens them in your file manager, ready for the maps that came with your sets (often a zip in the set's download) or ones other people shared. **Import from builder site…** opens a design saved from dungeonblocksbuilder.com (or any map file), and **Export for builder site** saves the map as a file that site can open. Blocks the site does not have, such as your custom blocks, will not show there. A few blocks have a different number on that site than in their file name; the block list shows both (see [Builder codes](builder-codes.md)).
- **The build list** counts every block the map uses. **Download these STLs** puts them in the download queue (a notice says how many were added), **Copy CSV** copies the list for a spreadsheet, and **Make print plates…** opens [Print plates](#print-plates).

## Print plates

**Make print plates…** in the map builder packs the map's build list onto build plates for your printer and writes a project file to open in the slicer.

1. Choose the printer: **Bambu Lab A1**, **Bambu Lab A1 mini** (Bambu Studio) or **Elegoo Centauri Carbon** (ElegooSlicer).
2. Blockwright needs the slicer's printer profiles. It finds them in the usual places; if the slicer is installed somewhere else, choose its profile folder.
3. It writes a 3MF project with every plate, and a plate list, to `3mf-Plates/<map name>/` in your STL folder. **Show in folder** opens it.

Reading the STL files takes a minute or two for a big map. Open the 3MF in the slicer, check the plates, and slice.

When your collection already has some of the map's blocks, **Only print what my collection is missing** is ticked, so the plates hold only the blocks you still need. Afterwards, **Mark these blocks as printed** adds them to your collection.

## Your collection

Blockwright counts how many of each block you have printed, and how many of those are painted.

- **In the block viewer**, *My collection* has a Printed and a Painted counter. Use − and +, or type a number. **Mark all painted** catches up after a painting session. Each version of a block (such as the non-denominational Haunted Graveyard pieces) has its own counts.
- **On the catalog cards**, a line shows the counts: blue when some are still unpainted, green when every one is painted.
- **In the filters**, *My collection* shows the blocks that are **Not printed**, **Printed**, **Printed, not all painted** or **All painted**. Combine it with a set to see what is left to print in that set.
- **In the map builder**, the build list shows how many you have of what the map uses (such as `10/14`, red when you are short) and how many are still to print and to paint. **Only blocks I still need** hides the rest. Click a block in the list to change its counts there. **Copy CSV** adds your counts.
- **The Collection page** (top bar) shows each set's progress: blocks printed and blocks fully painted, with links to those blocks in the catalog. **Export CSV** saves your counts for a spreadsheet or a backup. **Import…** reads them back, or reads your collection from dungeonblocksbuilder.com: **Add to my counts**, **Set these blocks** (other blocks keep their counts) or **Replace my whole collection**.

**Moving between Blockwright and dungeonblocksbuilder.com**: download your collection on the site and choose that JSON file with **Import…**. To go the other way, **Export for builder site…** saves a file the site can import. Every print is saved as printed, painted or not. If your collection on the site is set to Advanced, tick that box to keep painted blocks separate; a collection that is not does not show them.

- In an advanced collection on the site, a painted block no longer counts as printed; in Blockwright it counts as both. The numbers are converted, so 5 printed and 3 painted there are 8 printed, 3 of them painted, here.
- Blockwright has no planned counts, so those are left out. Importing on the site replaces the whole collection there, planned counts included.
- Blocks the site does not have, such as custom blocks, are left out.

An imported CSV needs a header row with a `code` (or `id`) column and a `printed` and/or `painted` column (`owned`, `count` and `qty` are read as printed). Codes can be file codes such as `UD-001` or the official builder's codes such as `BB-001`. Rows that match no block are listed before anything is saved.

The counts are saved in `Blockwright collection.json` in your STL folder, so they are backed up along with it. If a block's file is renamed, its counts follow it by code. Counts for blocks the catalog no longer has are listed on the Collection page, where you can remove them.

## Kitbash

**Kitbash** in the top bar opens the block tools: Kitbash, Merge blocks and Make a grid, each on its own tab. Kitbash sets STL parts on a Dungeon Blocks base and joins them into one block to print.

1. **Choose the base**:
   - **A plain base with the standard plug**, 1 to 3 squares each way, with the height of its top. For a base bigger than 1x1, choose a 1x1 plug under each square (it fits the 1x1 holes of the classic grid) or one plug under the whole base (for the XL grid).
   - **A block from the catalog**: choose **Use as the base**, then click a 1x1 block. **Turn the base 90°** turns it.
2. **Add parts**:
   - **Add STL files…** adds models from your computer, from any creator. A part far too big or too small for the base is resized to fit; change **Size** if that is wrong.
   - Click a block in the list to add it as a part. It stands at the height it has on the grid, with its own plug cut away, since the base has one.
3. **Place them**: drag a part across the base in the 3D view, or use the fields.

   | Key or button | What it does |
   |---------------|--------------|
   | Arrow keys | Move the selected part 1 mm (Shift: 5 mm) |
   | Page Up / Page Down | Raise or lower it |
   | Q / E | Turn it 15° |
   | C or **Center** | Move it to the middle of the base |
   | Delete | Remove it |
   | Ctrl+Z / Ctrl+Shift+Z or Ctrl+Y | Undo / redo |
   | **Fit to the base** | Size it to fill the top of the base |
   | **Tip forward**, **Tip sideways** | Stand up a model that was saved lying down |
   | **Duplicate** | Add a copy beside it |

   **Keep it standing on the base as it moves** keeps the part on the base's surface, even on rough ground. A part turns red when it hangs past the edge of the base or does not touch it.
4. **Name** the block, or leave the name empty to name it after its parts, then click **Build the block**.
5. **Download the block** saves the STL. **Save to Custom Blocks** saves it into your catalog, with categories taken from its parts.

A part whose file has holes cannot be joined; it is added to the file as it is, and the page says which one. Slicers usually print that fine.

## Merge blocks

The **Merge blocks** tab, next to Kitbash, joins 1x1 blocks from the catalog into one bigger piece.

1. Choose a block in the list, then click squares to place it. Press R to turn the selected block, Delete to remove it.
2. Choose the base: a 1x1 plug under each square, for the classic grid, or one plug under the whole piece, for the XL grid.
3. Click **Build the piece**, then download it. **Make a matching grid** opens the grid maker at the piece's size.

An empty square gets no base, so a separate block can stand in it.

## Make a grid

The **Make a grid** tab, next to Kitbash and Merge blocks, makes a grid of any size to print, with optional holes for 3 mm magnet balls that hold grids together. The message under the fields explains how to fit the magnets, and links to a tool for pushing them in.

## Checking the catalog

After each library update, Blockwright checks the catalog and shows what it found:

- **Different blocks with the same model**: two files that are really the same block, often a publishing mistake. Known ones are listed separately.
- **Size in the name is not the measured size**, and **"Tall" version not taller than the short one**.
- **No picture** and **No category**.

The **Review** page goes further: it shows each block's picture from the PDF next to a render of its STL, set by set. Mark each one **Looks right** or **Something's wrong** with a note, or **Mark the rest shown as right** once you have looked over a page. The filters show the blocks not marked yet, those the check flagged, and those you marked wrong.

## Updates

When the desktop app starts, it asks GitHub whether there is a new version, and shows a bar at the top when there is. Nothing is downloaded until you click **Update**. When the download is done, click **Restart now**, or keep working: the update goes in when you close the app.

- The Windows portable app cannot replace itself, so its bar links to the download instead. So does an AppImage in a folder you cannot write to.
- An AppImage keeps its file name when it updates, so shortcuts to it keep working. (Only a name with a version number in it, such as `Blockwright-0.1.2-x86_64.AppImage`, changes.)
- To stop the check at startup, click **Settings** and untick **Look for a new version on GitHub when Blockwright starts**. **Check now** still works.

## Where your files go

Blockwright only reads your STL folder, except for these files it writes there:

| File | Where |
|------|-------|
| Notes, tags, names and categories of a block | A `.md` file next to the block's STL |
| Pictures you add | An image next to the block's STL |
| Kitbash blocks you save | The `Custom Blocks` folder |
| Saved maps | `Maps/Your-Maps/` (it only reads `Maps/Official/` and `Maps/Community/`) |
| Print plates | `3mf-Plates/`, or the folder you chose |
| Your printed and painted counts | `Blockwright collection.json` |

Everything else (the catalog, the pictures cut from the PDFs, and the local copy) is in Blockwright's library folder, and can be made again from the STL folder at any time.
