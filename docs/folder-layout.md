# How Blockwright finds your files

Blockwright does not need your Dungeon Blocks downloads in any particular folder layout.
Choose the folder that holds them in the setup form, and the library build looks through it and every folder inside it.

## STL files

Each block's set comes from its file name, not from the folder it is in.

Two things do depend on folder names:

- **Custom blocks** count as custom only when they are in a folder called "Custom Blocks" (or "Custom Block") directly inside the folder you chose.
- **Blocks without the logo** are recognised by a folder whose name contains "No Logo", at any level.

## Set PDFs

The PDFs can be anywhere inside the folder you chose, at any depth, including directly in it.
The pictures of the blocks are cut from them.
For each set, Blockwright takes the first PDF that matches, in this order:

1. **The exact PDF the stored picture positions were made from**, found by its size and a fingerprint of its contents, so under any name and in any folder.
2. **The usual file name** of the set's PDF, such as the name it had when downloaded, in any folder.
3. **Another version of the set's PDF**, when its name starts with the set code or set name and says "PDF", such as `MT2-PDF.pdf` or `Toxic Sewer-PDF.pdf`. A number at the start, such as `03-`, is ignored. When several fit, the one that gives the most pictures wins. Builder code PDFs are never used.

### Limits

- The PDFs must be inside the folder you chose. A PDF in a separate folder elsewhere is not found, and there is no separate setting for a PDF folder.
- A renamed PDF that is a different version from the one the stored positions came from is found only if its new name starts with the set code or name and includes "PDF". The exact original PDF is found under any name.
