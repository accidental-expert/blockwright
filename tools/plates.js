// Print plates for a layout's build list: the blocks packed onto a printer's
// bed by their real footprints and written as one multi-plate project 3MF,
// with the printer, process and filament settings of the slicer that prints it
// (Bambu Studio for the A1, ElegooSlicer for the Centauri Carbon), and a plate
// list beside it.
//
// Every block keeps MARGIN_MM clear of the bed's edges and of its excluded
// areas, measured from the block's own footprint (its box seen from above),
// not from its cell, so wide and overhanging blocks keep the full margin too.
// An earlier hand-made script packed fixed 35 mm cells 5 mm from the edge,
// which put the wider blocks too close to it.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { pathFor } from './platform-path.js';
import { env as processEnv, platform as processPlatform } from 'node:process';
import { randomUUID } from 'node:crypto';
import { parseStl } from '../src/lib/stl.js';
import { zipFile } from './colorize-files.js';

export const MARGIN_MM = 10;
export const GAP_MM = 5; // between blocks
const SPARSE_INFILL = '5%';
// Bambu Studio and its forks lay plates out in a grid with this gap, as a share of the bed.
const PLATE_GAP = 1 / 5;

export const PRINTERS = {
  a1: {
    label: 'Bambu Lab A1',
    short: 'A1',
    slicer: 'Bambu Studio',
    // Bambu Studio's own format of version. OrcaSlicer 2.5.3 refuses a Bambu project newer
    // than 02.05 as "no geometry", and Bambu Studio 2.8 opens this one, so both can read it.
    application: 'BambuStudio-02.05.00.00',
    slicerId: 'bambu',
    machine: 'Bambu Lab A1 0.4 nozzle',
    process: '0.20mm Standard @BBL A1',
    filament: 'Bambu PLA Basic @BBL A1'
  },
  a1mini: {
    label: 'Bambu Lab A1 mini',
    short: 'A1 mini',
    slicer: 'Bambu Studio',
    application: 'BambuStudio-02.05.00.00',
    slicerId: 'bambu',
    machine: 'Bambu Lab A1 mini 0.4 nozzle',
    process: '0.20mm Standard @BBL A1M',
    filament: 'Bambu PLA Basic @BBL A1M'
  },
  cc: {
    label: 'Elegoo Centauri Carbon',
    short: 'CC',
    slicer: 'ElegooSlicer',
    // As ElegooSlicer writes its own projects: a newer version here makes it refuse the file.
    application: 'ElegooSlicer-1.5.3.5',
    metadata: { OrcaSlicer: '2.4.2' },
    version: '1.5.3.5',
    slicerId: 'elegoo',
    machine: 'Elegoo Centauri Carbon 0.4 nozzle',
    process: '0.20mm Standard @Elegoo CC 0.4 nozzle',
    filament: 'Elegoo PLA @ECC'
  }
};

// ---- Slicer profiles

// The slicers whose system profiles fill in a project's settings. Each keeps
// the profiles its printer maker publishes in system/<vendor> under its
// settings folder, which it fills in and updates when it runs, and ships a
// copy with the program in profiles/<vendor>. The settings folder is looked in
// first, as it has the newest profiles.
export const SLICERS = {
  bambu: { name: 'Bambu Studio', vendor: 'BBL', folder: 'BambuStudio', flatpak: 'com.bambulab.BambuStudio', linuxInstalls: ['/opt/bambu-studio/resources', '/usr/share/BambuStudio', '/usr/share/bambu-studio'], programName: 'Bambu Studio', appName: 'BambuStudio' },
  elegoo: { name: 'ElegooSlicer', vendor: 'Elegoo', folder: 'ElegooSlicer', flatpak: 'com.elegoo.ElegooSlicer', linuxInstalls: ['/opt/elegoo-slicer/resources', '/usr/share/ElegooSlicer', '/usr/share/elegoo-slicer'], programName: 'ElegooSlicer', appName: 'ElegooSlicer' }
};

// The folders where `slicer`'s profiles for its vendor may be, most likely first.
export function profileFolders(slicer, { platform = processPlatform, env = processEnv, home = homedir() } = {}) {
  const { vendor, folder, flatpak, linuxInstalls, programName, appName } = slicer;
  const { join } = pathFor(platform);
  const settings = [];
  const installs = [];
  if (platform === 'win32') {
    const appData = env.APPDATA ?? join(home, 'AppData', 'Roaming');
    settings.push(join(appData, folder));
    for (const programs of new Set([env.ProgramFiles ?? 'C:\\Program Files', env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs')].filter(Boolean))) {
      installs.push(join(programs, programName, 'resources'));
    }
  } else if (platform === 'darwin') {
    settings.push(join(home, 'Library', 'Application Support', folder));
    for (const apps of ['/Applications', join(home, 'Applications')]) installs.push(join(apps, `${appName}.app`, 'Contents', 'Resources'));
  } else {
    settings.push(join(env.XDG_CONFIG_HOME || join(home, '.config'), folder), join(home, '.var', 'app', flatpak, 'config', folder));
    for (const root of [join(home, '.local', 'share', 'flatpak'), '/var/lib/flatpak']) installs.push(join(root, 'app', flatpak, 'current', 'active', 'files', 'share', folder));
    installs.push(...linuxInstalls);
  }
  return [...settings.map((root) => join(root, 'system', vendor)), ...installs.map((root) => join(root, 'profiles', vendor))];
}

// The profile folder for `printer`: the folder the owner chose for its slicer,
// or the first folder of profileFolders that holds the printer's profiles.
// `folders` replaces profileFolders' list. Returns { folder, index, chosen } or null.
export function findProfiles(printer, { chosen = {}, folders, ...options } = {}) {
  const slicer = SLICERS[printer.slicerId];
  const own = chosen[printer.slicerId];
  for (const folder of own ? [own] : (folders ?? profileFolders(slicer, options))) {
    if (!existsSync(folder)) continue;
    let index;
    try {
      index = profileIndex(folder);
    } catch {
      continue;
    }
    if ([printer.machine, printer.process, printer.filament].every((name) => index.has(name))) return { folder, index, chosen: Boolean(own) };
  }
  return null;
}

// The first of `slicer`'s settings or install folders that exists, to start
// looking for its profiles in, or null.
export function slicerFolder(slicer, { folders, ...options } = {}) {
  for (const folder of folders ?? profileFolders(slicer, options)) {
    for (const up of [dirname(dirname(folder)), dirname(folder)]) if (existsSync(up)) return existsSync(folder) ? folder : up;
  }
  return null;
}

// What to tell the owner when `printer`'s profiles were not found.
export function missingProfilesMessage(printer, chosen = {}) {
  const slicer = SLICERS[printer.slicerId];
  const own = chosen[printer.slicerId];
  if (own) return `The folder chosen for ${slicer.name}'s profiles (${own}) does not have the ${printer.label} profiles. Choose the "${slicer.vendor}" folder in ${slicer.name}'s settings folder.`;
  return `${slicer.name}'s printer profiles were not found. Install ${slicer.name} and open it once so it sets up its profiles, or choose the folder that holds them.`;
}

// Every profile file under `folder`, by its name.
function profileIndex(folder) {
  const index = new Map();
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith('.json')) {
        const name = entry.name.slice(0, -5);
        if (!index.has(name)) index.set(name, path);
      }
    }
  };
  walk(folder);
  return index;
}

// A profile with everything it inherits filled in.
function resolveProfile(index, name, seen = new Set()) {
  if (seen.has(name)) return {};
  seen.add(name);
  const path = index.get(name);
  if (!path) throw new Error(`The slicer profile "${name}" was not found.`);
  const data = JSON.parse(readFileSync(path, 'utf8'));
  const base = data.inherits ? resolveProfile(index, data.inherits, seen) : {};
  const own = { ...data };
  delete own.inherits;
  return { ...base, ...own };
}

// The printer's project settings, as the slicer writes them into a project
// 3MF, and its bed: { width, depth, exclude: [{ x0, y0, x1, y1 }] }.
// `chosen` is the profile folder the owner chose for each slicer, by slicer id.
export function printerSettings(printer, { chosen = {}, ...options } = {}) {
  const found = findProfiles(printer, { chosen, ...options });
  if (!found) throw Object.assign(new Error(missingProfilesMessage(printer, chosen)), { status: 424, slicer: printer.slicerId });
  const { index } = found;
  const machine = resolveProfile(index, printer.machine);
  const process = resolveProfile(index, printer.process);
  const filament = resolveProfile(index, printer.filament);
  const config = { ...filament, ...process, ...machine };
  for (const key of ['name', 'setting_id', 'instantiation', 'type', 'filament_id']) delete config[key];
  Object.assign(config, {
    from: 'project',
    name: 'project_settings',
    printer_settings_id: printer.machine,
    print_settings_id: printer.process,
    filament_settings_id: [printer.filament],
    filament_ids: [filament.filament_id ?? 'GFL99'],
    sparse_infill_density: SPARSE_INFILL,
    version: printer.version
  });
  return { config, bed: bedOf(machine) };
}

const point = (text) => String(text).split('x').map(Number);

export function bedOf(machine) {
  const area = (machine.printable_area ?? ['0x0', '256x0', '256x256', '0x256']).map(point);
  const xs = area.map(([x]) => x), ys = area.map(([, y]) => y);
  const [left, front] = [Math.min(...xs), Math.min(...ys)];
  const exclude = [];
  const zone = (machine.bed_exclude_area ?? []).map(point);
  if (zone.length >= 3) {
    const zx = zone.map(([x]) => x - left), zy = zone.map(([, y]) => y - front);
    exclude.push({ x0: Math.min(...zx), y0: Math.min(...zy), x1: Math.max(...zx), y1: Math.max(...zy) });
  }
  return { width: Math.max(...xs) - left, depth: Math.max(...ys) - front, exclude };
}

// ---- Packing

// Packs parts onto as few plates as it can, in rows from the back of the bed.
// `parts` is [{ key, w, d, qty }] with w and d the footprint in mm; a part
// may be turned a quarter turn to fit. Bigger parts go first, and copies of
// a part stay together. Returns plates as [{ items: [{ key, x, y, turned }] }]
// with x and y the centre of the part on the bed (y from the front), and
// throws if a part does not fit on an empty bed.
export function packPlates(parts, bed, { margin = MARGIN_MM, gap = GAP_MM } = {}) {
  const left = margin, right = bed.width - margin, front = margin, back = bed.depth - margin;
  // Excluded areas, grown by the margin: no part may reach into them.
  const blocked = (bed.exclude ?? []).map((zone) => ({ x0: zone.x0 - margin, y0: zone.y0 - margin, x1: zone.x1 + margin, y1: zone.y1 + margin }));
  const clash = (x0, y0, x1, y1) => blocked.find((zone) => x0 < zone.x1 && x1 > zone.x0 && y0 < zone.y1 && y1 > zone.y0);

  // Lay each part with its long side across the bed, unless only the other way fits.
  const shaped = parts.map((part) => {
    let turned = part.d > part.w;
    let [w, d] = turned ? [part.d, part.w] : [part.w, part.d];
    if (w > right - left) [w, d, turned] = [d, w, !turned];
    if (w > right - left || d > back - front) throw new Error(`${part.key} (${Math.round(part.w)} × ${Math.round(part.d)} mm) does not fit on the bed with ${margin} mm round it.`);
    return { ...part, w, d, turned };
  });
  shaped.sort((a, b) => b.d - a.d || b.w - a.w || String(a.key).localeCompare(String(b.key)));

  const plates = [];
  const newPlate = () => {
    const plate = { items: [], rows: [], top: back };
    plates.push(plate);
    return plate;
  };
  // Tries to put the part in the row, from its cursor, stepping past excluded areas.
  const tryRow = (row, part) => {
    let x = row.cursor;
    for (;;) {
      if (x + part.w > right) return null;
      const zone = clash(x, row.y1 - part.d, x + part.w, row.y1);
      if (!zone) return x;
      x = zone.x1;
    }
  };
  const put = (plate, row, part, x) => {
    plate.items.push({ key: part.key, x: x + part.w / 2, y: row.y1 - part.d / 2, turned: part.turned });
    row.cursor = x + part.w + gap;
  };
  const place = (part) => {
    for (const plate of plates) {
      for (const row of plate.rows) {
        if (part.d > row.depth) continue;
        const x = tryRow(row, part);
        if (x !== null) return put(plate, row, part, x);
      }
      // A new row under the last one.
      const y1 = plate.rows.length ? plate.top - gap : back;
      if (y1 - part.d >= front) {
        const row = { y1, depth: part.d, cursor: left };
        const x = tryRow(row, part);
        if (x !== null) {
          plate.rows.push(row);
          plate.top = y1 - part.d;
          return put(plate, row, part, x);
        }
      }
    }
    const plate = newPlate();
    const row = { y1: back, depth: part.d, cursor: left };
    const x = tryRow(row, part);
    if (x === null) throw new Error(`${part.key} does not fit beside the bed's excluded area.`);
    plate.rows.push(row);
    plate.top = back - part.d;
    put(plate, row, part, x);
  };
  for (const part of shaped) for (let n = 0; n < part.qty; n++) place(part);
  return plates.map((plate) => ({ items: plate.items }));
}

// ---- Meshes

// An indexed mesh centred on its box, with its box size: { vertices, indices, size }.
export function indexMesh(triangles) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < triangles.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      const v = triangles[i + a];
      if (v < min[a]) min[a] = v;
      if (v > max[a]) max[a] = v;
    }
  }
  const center = [0, 1, 2].map((a) => (min[a] + max[a]) / 2);
  const seen = new Map();
  const vertices = [];
  const indices = new Uint32Array(triangles.length / 3);
  for (let i = 0; i < triangles.length; i += 3) {
    const key = `${triangles[i]},${triangles[i + 1]},${triangles[i + 2]}`;
    let at = seen.get(key);
    if (at === undefined) {
      at = vertices.length / 3;
      seen.set(key, at);
      vertices.push(triangles[i] - center[0], triangles[i + 1] - center[1], triangles[i + 2] - center[2]);
    }
    indices[i / 3] = at;
  }
  return { vertices, indices, size: [0, 1, 2].map((a) => max[a] - min[a]) };
}

// ---- The 3MF

const xml = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const NAMESPACES =
  'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:BambuStudio="http://schemas.bambulab.com/package/2021" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" requiredextensions="p"';
const round = (value) => Number(value.toFixed(4));
const encode = (text) => new TextEncoder().encode(text);

function objectModel(id, mesh) {
  const parts = [`<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" ${NAMESPACES}>\n <metadata name="BambuStudio:3mfVersion">1</metadata>\n <resources>\n  <object id="${id}" p:UUID="${randomUUID()}" type="model">\n   <mesh>\n    <vertices>\n`];
  const v = mesh.vertices;
  for (let i = 0; i < v.length; i += 3) parts.push(`     <vertex x="${round(v[i])}" y="${round(v[i + 1])}" z="${round(v[i + 2])}"/>\n`);
  parts.push('    </vertices>\n    <triangles>\n');
  const t = mesh.indices;
  for (let i = 0; i < t.length; i += 3) parts.push(`     <triangle v1="${t[i]}" v2="${t[i + 1]}" v3="${t[i + 2]}"/>\n`);
  parts.push('    </triangles>\n   </mesh>\n  </object>\n </resources>\n <build/>\n</model>\n');
  return encode(parts.join(''));
}

// The files of a project 3MF. `blocks` is [{ key, code, name, mesh, source }],
// `plates` comes from packPlates (with keys of `blocks`).
export function projectEntries({ title, printer, config, bed, blocks, plates }) {
  const byKey = new Map(blocks.map((block, i) => [block.key, { ...block, meshId: i + 1, path: `/3D/Objects/${String(i + 1).padStart(3, '0')}_${block.code}.model` }]));
  let nextId = blocks.length + 1;
  const resources = [], build = [], objects = [], plateConfigs = [];
  const counts = new Map();
  const columns = Math.ceil(Math.sqrt(plates.length));
  plates.forEach((plate, p) => {
    const originX = (p % columns) * bed.width * (1 + PLATE_GAP);
    const originY = -Math.floor(p / columns) * bed.depth * (1 + PLATE_GAP);
    const instances = [];
    for (const item of plate.items) {
      const block = byKey.get(item.key);
      const id = nextId++;
      counts.set(block.key, (counts.get(block.key) ?? 0) + 1);
      const label = `${block.code} ${block.name} ${counts.get(block.key)}`;
      const turn = item.turned ? '0 1 0 -1 0 0 0 0 1' : '1 0 0 0 1 0 0 0 1';
      resources.push(`  <object id="${id}" p:UUID="${randomUUID()}" type="model">\n   <components>\n    <component p:path="${xml(block.path)}" objectid="${block.meshId}" p:UUID="${randomUUID()}" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>\n   </components>\n  </object>`);
      build.push(`  <item objectid="${id}" p:UUID="${randomUUID()}" transform="${turn} ${round(originX + item.x)} ${round(originY + item.y)} ${round(block.mesh.size[2] / 2)}" printable="1"/>`);
      objects.push(
        `  <object id="${id}">\n    <metadata key="name" value="${xml(label)}"/>\n    <metadata key="extruder" value="1"/>\n` +
          `    <part id="${block.meshId}" subtype="normal_part">\n      <metadata key="name" value="${xml(`${block.code} ${block.name}`)}"/>\n` +
          `      <metadata key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>\n      <metadata key="source_file" value="${xml(block.source)}"/>\n` +
          `      <metadata key="source_object_id" value="0"/>\n      <metadata key="source_volume_id" value="0"/>\n    </part>\n  </object>`
      );
      instances.push(`    <model_instance>\n      <metadata key="object_id" value="${id}"/>\n      <metadata key="instance_id" value="0"/>\n      <metadata key="identify_id" value="${id * 10}"/>\n    </model_instance>`);
    }
    plateConfigs.push(
      `  <plate>\n    <metadata key="plater_id" value="${p + 1}"/>\n    <metadata key="plater_name" value="${xml(plateName(plate, byKey))}"/>\n    <metadata key="locked" value="false"/>\n` +
        `    <metadata key="filament_map_mode" value="Auto For Flush"/>\n    <metadata key="filament_maps" value="1"/>\n${instances.join('\n')}\n  </plate>`
    );
  });
  const mainModel =
    `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" ${NAMESPACES}>\n <metadata name="Application">${xml(printer.application)}</metadata>\n` +
    Object.entries(printer.metadata ?? {}).map(([key, value]) => ` <metadata name="${xml(key)}">${xml(value)}</metadata>\n`).join('') +
    ` <metadata name="BambuStudio:3mfVersion">1</metadata>\n <metadata name="Title">${xml(title)}</metadata>\n <resources>\n${resources.join('\n')}\n </resources>\n` +
    ` <build p:UUID="${randomUUID()}">\n${build.join('\n')}\n </build>\n</model>\n`;
  const relationships = [...byKey.values()]
    .map((block, i) => ` <Relationship Target="${xml(block.path)}" Id="rel-${i + 1}" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>`)
    .join('\n');
  return [
    {
      name: '[Content_Types].xml',
      data: encode('<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>\n <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>\n <Default Extension="png" ContentType="image/png"/>\n <Default Extension="gcode" ContentType="text/x.gcode"/>\n</Types>\n')
    },
    { name: '_rels/.rels', data: encode('<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n <Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>\n</Relationships>\n') },
    { name: '3D/3dmodel.model', data: encode(mainModel) },
    { name: '3D/_rels/3dmodel.model.rels', data: encode(`<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n${relationships}\n</Relationships>\n`) },
    ...[...byKey.values()].map((block) => ({ name: block.path.slice(1), data: objectModel(block.meshId, block.mesh) })),
    { name: 'Metadata/model_settings.config', data: encode(`<?xml version="1.0" encoding="UTF-8"?>\n<config>\n${objects.join('\n')}\n${plateConfigs.join('\n')}\n</config>\n`) },
    { name: 'Metadata/project_settings.config', data: encode(JSON.stringify(config, null, 4)) }
  ];
}

// A plate's name: the block names on it, in order, cut to 60 characters.
function plateName(plate, byKey) {
  const names = [...new Set(plate.items.map((item) => byKey.get(item.key).name))].join(', ');
  return names.length > 60 ? `${names.slice(0, 57)}...` : names;
}

// ---- The build folder

// What is on each plate: [{ count, blocks: [{ code, name, qty, file }] }].
export function plateSummary(plates, blocks) {
  const byKey = new Map(blocks.map((block) => [block.key, block]));
  return plates.map((plate) => {
    const counts = new Map();
    for (const item of plate.items) counts.set(item.key, (counts.get(item.key) ?? 0) + 1);
    return {
      count: plate.items.length,
      blocks: [...counts].map(([key, qty]) => ({ code: byKey.get(key).code, name: byKey.get(key).name, qty, file: byKey.get(key).fileName }))
    };
  });
}

export function plateListMarkdown({ title, printer, file, summary, skipped }) {
  const lines = [`# ${title}: plate list`, '', `File: \`${file}\` (${printer.label}, ${printer.process}, ${printer.filament}, ${SPARSE_INFILL} infill, ${MARGIN_MM} mm clear of the bed edge).`, ''];
  if (skipped.length) lines.push(`Left out: ${skipped.map((block) => `${block.code} ${block.name} (×${block.qty})`).join(', ')}.`, '');
  lines.push('| Plate | Parts |', '|---|---|');
  summary.forEach((plate, i) => lines.push(`| ${i + 1} | ${plate.count} |`));
  lines.push(`| **Total** | **${summary.reduce((sum, plate) => sum + plate.count, 0)}** |`, '');
  summary.forEach((plate, i) => {
    lines.push(`## Plate ${i + 1} (${plate.count} parts)`, '', '| Done | Code | Name | Qty | STL |', '|---|---|---|---|---|');
    for (const block of plate.blocks) lines.push(`| [ ] | ${block.code} | ${block.name} | ${block.qty} | \`${block.file}\` |`);
    lines.push('');
  });
  return lines.join('\n');
}

// A file name that is not taken yet: "name.ext", then "name (2).ext"...
export function freeName(folder, stem, extension) {
  for (let n = 1; ; n++) {
    const name = n === 1 ? `${stem}${extension}` : `${stem} (${n})${extension}`;
    if (!existsSync(join(folder, name))) return name;
  }
}

export const safeName = (title) => title.replace(/[/\\:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim() || 'Untitled layout';

// Makes the plates for `blocks` ([{ key, code, name, qty, stlPath }]) and
// writes the 3MF and its plate list into `folder` (made if needed). Never
// replaces a file. Returns { file, list, plates: plateSummary }.
export async function writePlates({ title, printerId, blocks, skipped = [], folder, profiles = {}, onProgress = () => {} }) {
  const printer = PRINTERS[printerId];
  if (!printer) throw new Error(`There is no printer "${printerId}".`);
  const { config, bed } = printerSettings(printer, { chosen: profiles });
  const loaded = [];
  for (const [i, block] of blocks.entries()) {
    onProgress({ step: 'read', done: i, total: blocks.length, name: block.name });
    const bytes = readFileSync(block.stlPath);
    const mesh = indexMesh(parseStl(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)));
    loaded.push({ ...block, mesh, source: block.stlPath, fileName: basename(block.stlPath) });
  }
  const plates = packPlates(loaded.map((block) => ({ key: block.key, w: block.mesh.size[0], d: block.mesh.size[1], qty: block.qty })), bed);
  onProgress({ step: 'write', done: blocks.length, total: blocks.length });
  const data = await zipFile(projectEntries({ title, printer, config, bed, blocks: loaded, plates }));
  mkdirSync(folder, { recursive: true });
  const stem = `${safeName(title)} [${printer.short}, ${plates.length} plate${plates.length === 1 ? '' : 's'}]`;
  const file = freeName(folder, stem, '.3mf');
  writeFileSync(join(folder, file), data);
  const summary = plateSummary(plates, loaded);
  const list = freeName(folder, `${stem} - plate list`, '.md');
  writeFileSync(join(folder, list), plateListMarkdown({ title, printer, file, summary, skipped }));
  return { file, list, plates: summary };
}
