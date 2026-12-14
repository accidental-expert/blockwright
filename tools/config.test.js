import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appDataDir, checkStlFolder, defaultConfigPath, loadConfig, pathExample, saveSettings, saveSlicerProfiles, validateSettings } from './config.js';

let root;
let path;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'blockwright-config-'));
  path = join(root, 'blockwright.config.json');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const write = (settings) => writeFileSync(path, typeof settings === 'string' ? settings : JSON.stringify(settings));

describe('loadConfig', () => {
  it('renames an old dblocks.config.json to the new name', () => {
    writeFileSync(join(root, 'dblocks.config.json'), JSON.stringify({ port: 9090 }));
    expect(loadConfig(path)).toMatchObject({ found: true, port: 9090 });
    expect(existsSync(join(root, 'dblocks.config.json'))).toBe(false);
  });

  it('leaves an old dblocks.config.json alone when the new file exists', () => {
    write({ port: 9091 });
    writeFileSync(join(root, 'dblocks.config.json'), JSON.stringify({ port: 9090 }));
    expect(loadConfig(path).port).toBe(9091);
    expect(existsSync(join(root, 'dblocks.config.json'))).toBe(true);
  });

  it('gives the defaults when there is no file', () => {
    const config = loadConfig(path);
    expect(config).toMatchObject({ found: false, stlFolder: null, organize: false, libraryFolder: join(root, 'library'), host: '127.0.0.1', port: 8080, deployFolder: null });
  });

  it('makes relative folders relative to the config file and keeps absolute ones', () => {
    write({ stlFolder: 'stls', libraryFolder: '/srv/library', deployFolder: '../site' });
    const config = loadConfig(path);
    expect(config.found).toBe(true);
    expect(config.stlFolder).toBe(join(root, 'stls'));
    // An absolute folder stays where it is (on Windows, on the settings file's drive).
    expect(config.libraryFolder).toBe(resolve(root, '/srv/library'));
    expect(config.deployFolder).toBe(join(root, '..', 'site'));
  });

  it('reads host and port', () => {
    write({ host: '0.0.0.0', port: 3000 });
    expect(loadConfig(path)).toMatchObject({ host: '0.0.0.0', port: 3000 });
  });

  it('refuses a file that is not valid JSON', () => {
    write('{ "stlFolder": ');
    expect(() => loadConfig(path)).toThrow(/not valid JSON/);
  });

  it('refuses a file that is not one object', () => {
    write('["stls"]');
    expect(() => loadConfig(path)).toThrow(/one JSON object/);
  });

  it('refuses a folder that is not text', () => {
    write({ stlFolder: 5 });
    expect(() => loadConfig(path)).toThrow(/"stlFolder" must be text/);
    write({ libraryFolder: '' });
    expect(() => loadConfig(path)).toThrow(/"libraryFolder" must be text/);
  });

  it('refuses organize that is not true or false', () => {
    write({ organize: 'yes' });
    expect(() => loadConfig(path)).toThrow(/"organize" must be true or false/);
  });

  it('refuses a port that is not a whole number from 1 to 65535', () => {
    for (const port of ['8080', 0, 70000, 80.5]) {
      write({ port });
      expect(() => loadConfig(path)).toThrow(/"port"/);
    }
  });
});

describe('checkStlFolder', () => {
  it('asks for a config file when there is none', () => {
    expect(() => checkStlFolder(loadConfig(path))).toThrow(/No blockwright.config.json found/);
  });

  it('asks for stlFolder when it is not set', () => {
    write({});
    expect(() => checkStlFolder(loadConfig(path))).toThrow(/Set "stlFolder"/);
  });

  it('refuses a folder that does not exist, or a file', () => {
    write({ stlFolder: 'missing' });
    expect(() => checkStlFolder(loadConfig(path))).toThrow(/not a folder/);
    writeFileSync(join(root, 'file.stl'), '');
    write({ stlFolder: 'file.stl' });
    expect(() => checkStlFolder(loadConfig(path))).toThrow(/not a folder/);
  });

  it('accepts a folder that exists', () => {
    mkdirSync(join(root, 'stls'));
    write({ stlFolder: 'stls' });
    expect(() => checkStlFolder(loadConfig(path))).not.toThrow();
  });
});

describe('validateSettings', () => {
  const stl = () => {
    mkdirSync(join(root, 'stls', 'sub'), { recursive: true });
    writeFileSync(join(root, 'stls', 'sub', 'MT1-001.stl'), 'solid');
    return join(root, 'stls');
  };
  const check = (input) => validateSettings(input, { home: root, base: join(root, 'project') });
  const projectLibrary = () => join(root, 'project', 'library');

  it('accepts an STL folder with an STL in a subfolder, and uses the project library without organize', () => {
    const result = check({ stlFolder: stl(), libraryFolder: '/ignored' });
    expect(result).toEqual({ values: { stlFolder: join(root, 'stls'), organize: false, libraryFolder: projectLibrary(), platesFolder: null }, errors: {} });
  });

  it('uses the given library folder with organize, relative to the project folder', () => {
    const result = check({ stlFolder: stl(), organize: true, libraryFolder: 'copies' });
    expect(result).toEqual({ values: { stlFolder: join(root, 'stls'), organize: true, libraryFolder: join(root, 'project', 'copies'), platesFolder: null }, errors: {} });
  });

  it('needs a library folder with organize', () => {
    const result = check({ stlFolder: stl(), organize: true, libraryFolder: '  ' });
    expect(result.errors.libraryFolder).toMatch(/Enter the folder for the organized copies/);
    expect(result.values.libraryFolder).toBeNull();
  });

  it('only treats organize: true as organize', () => {
    expect(check({ stlFolder: stl(), organize: 'yes', libraryFolder: '/x' }).values).toMatchObject({ organize: false, libraryFolder: projectLibrary() });
  });

  it('trims spaces', () => {
    expect(check({ stlFolder: `  ${stl()}  ` }).values.stlFolder).toBe(join(root, 'stls'));
  });

  it('removes quotes around a folder, as Windows Explorer adds them', () => {
    const stlFolder = stl();
    expect(check({ stlFolder: `"${stlFolder}"`, organize: true, libraryFolder: ` '${join(root, 'library')}' ` }).values).toEqual({ stlFolder, organize: true, libraryFolder: join(root, 'library'), platesFolder: null });
  });

  it('gives an example path for this kind of computer', () => {
    expect(validateSettings({ stlFolder: 'stls' }, { platform: 'win32' }).errors.stlFolder).toContain('C:\\Users\\you\\Downloads\\Dungeon Blocks');
    expect(pathExample('darwin')).toBe('/Users/you/Downloads/Dungeon Blocks');
    expect(pathExample('linux')).toBe('/home/you/Downloads/Dungeon Blocks');
  });

  it('expands ~ to the home folder', () => {
    stl();
    expect(check({ stlFolder: '~/stls', organize: true, libraryFolder: '~/library' }).values).toEqual({ stlFolder: join(root, 'stls'), organize: true, libraryFolder: join(root, 'library'), platesFolder: null });
  });

  it('needs an STL folder that is a full path, exists, and holds STL files', () => {
    expect(check({}).errors.stlFolder).toMatch(/Enter the folder/);
    expect(check({ stlFolder: 42 }).errors.stlFolder).toMatch(/Enter the folder/);
    expect(check({ stlFolder: 'stls' }).errors.stlFolder).toMatch(/full path/);
    expect(check({ stlFolder: join(root, 'missing') }).errors.stlFolder).toMatch(/does not exist/);
    mkdirSync(join(root, 'empty'));
    expect(check({ stlFolder: join(root, 'empty') }).errors.stlFolder).toMatch(/no STL files/);
    expect(check({ stlFolder: join(root, 'missing') }).values.stlFolder).toBeNull();
  });

  it('refuses a library inside the STL folder, or one that holds it', () => {
    const stlFolder = stl();
    const organized = (libraryFolder) => check({ stlFolder, organize: true, libraryFolder }).errors.libraryFolder;
    expect(organized(join(stlFolder, 'library'))).toMatch(/inside the STL folder/);
    expect(organized(stlFolder)).toMatch(/inside the STL folder/);
    expect(organized(root)).toMatch(/inside the STL folder/);
  });

  it('accepts a library folder next to the STL folder whose name starts the same', () => {
    const stlFolder = stl();
    expect(check({ stlFolder, organize: true, libraryFolder: join(root, 'stls-library') }).errors).toEqual({});
  });

  it('refuses a library folder that is a file or holds other files', () => {
    const stlFolder = stl();
    writeFileSync(join(root, 'file'), '');
    expect(check({ stlFolder, organize: true, libraryFolder: join(root, 'file') }).errors.libraryFolder).toMatch(/is a file/);
    mkdirSync(join(root, 'documents'));
    writeFileSync(join(root, 'documents', 'taxes.pdf'), '');
    expect(check({ stlFolder, organize: true, libraryFolder: join(root, 'documents') }).errors.libraryFolder).toMatch(/holds other files/);
  });

  it('accepts an empty library folder or an existing library', () => {
    const stlFolder = stl();
    mkdirSync(join(root, 'empty'));
    writeFileSync(join(root, 'empty', '.DS_Store'), '');
    expect(check({ stlFolder, organize: true, libraryFolder: join(root, 'empty') }).errors).toEqual({});
    mkdirSync(join(root, 'old'));
    writeFileSync(join(root, 'old', 'catalog.json'), '{}');
    expect(check({ stlFolder, organize: true, libraryFolder: join(root, 'old') }).errors).toEqual({});
  });
});

describe('saveSettings', () => {
  it('writes the folders and keeps the other settings', () => {
    write({ port: 9000, stlFolder: '/old' });
    saveSettings({ stlFolder: '/new/stls', organize: true, libraryFolder: '/new/library' }, path);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ port: 9000, stlFolder: '/new/stls', organize: true, libraryFolder: '/new/library' });
  });

  it('replaces a file that is not valid JSON or not an object', () => {
    for (const text of ['{', '[1]', 'null']) {
      write(text);
      saveSettings({ stlFolder: '/stls', organize: false, libraryFolder: '/library' }, path);
      expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ stlFolder: '/stls', organize: false, libraryFolder: '/library' });
    }
  });

  it('creates the file when there is none', () => {
    saveSettings({ stlFolder: '/stls', organize: false, libraryFolder: '/library' }, path);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ stlFolder: '/stls', organize: false, libraryFolder: '/library' });
  });
});

describe('appDataDir', () => {
  it('uses the usual per-user folder on each system', () => {
    expect(appDataDir({ platform: 'linux', env: {}, home: '/home/you' })).toBe('/home/you/.config/Blockwright');
    expect(appDataDir({ platform: 'linux', env: { XDG_CONFIG_HOME: '/cfg' }, home: '/home/you' })).toBe('/cfg/Blockwright');
    expect(appDataDir({ platform: 'darwin', env: {}, home: '/Users/you' })).toBe('/Users/you/Library/Application Support/Blockwright');
    expect(appDataDir({ platform: 'win32', env: { APPDATA: 'C:/Users/you/AppData/Roaming' }, home: 'C:/Users/you' })).toBe('C:\\Users\\you\\AppData\\Roaming\\Blockwright');
  });
});

describe('defaultConfigPath', () => {
  it('uses BLOCKWRIGHT_CONFIG when it is set', () => {
    expect(defaultConfigPath({ env: { BLOCKWRIGHT_CONFIG: path }, project: root })).toBe(path);
  });

  it('keeps a settings file that is already in the project folder', () => {
    write({});
    expect(defaultConfigPath({ env: {}, project: root })).toBe(path);
  });

  it('keeps an old dblocks.config.json in the project folder, to be renamed', () => {
    writeFileSync(join(root, 'dblocks.config.json'), '{}');
    expect(defaultConfigPath({ env: {}, project: root })).toBe(path);
  });

  it('uses the per-user app folder otherwise', () => {
    expect(defaultConfigPath({ env: {}, project: root, platform: 'linux', home: '/home/you' })).toBe('/home/you/.config/Blockwright/blockwright.config.json');
  });
});

describe('saveSettings in a new app folder', () => {
  it('makes the folder first', () => {
    const nested = join(root, 'app', 'Blockwright', 'blockwright.config.json');
    saveSettings({ stlFolder: root, organize: false, libraryFolder: join(root, 'library') }, nested);
    expect(JSON.parse(readFileSync(nested, 'utf8')).stlFolder).toBe(root);
  });
});

describe('slicerProfiles', () => {
  let dir;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'blockwright-slicer-config-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('saves and forgets a folder for a slicer and keeps the other settings', () => {
    const path = join(dir, 'blockwright.config.json');
    writeFileSync(path, JSON.stringify({ stlFolder: '/stls', port: 8090 }));
    expect(loadConfig(path).slicerProfiles).toEqual({});
    saveSlicerProfiles('bambu', '/profiles/BBL', path);
    expect(loadConfig(path)).toMatchObject({ stlFolder: resolve(dir, '/stls'), port: 8090, slicerProfiles: { bambu: resolve(dir, '/profiles/BBL') } });
    saveSlicerProfiles('bambu', null, path);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ stlFolder: '/stls', port: 8090 });
  });

  it('refuses a slicerProfiles that is not folders by slicer', () => {
    const path = join(dir, 'blockwright.config.json');
    writeFileSync(path, JSON.stringify({ slicerProfiles: ['/x'] }));
    expect(() => loadConfig(path)).toThrow(/slicerProfiles/);
    writeFileSync(path, JSON.stringify({ slicerProfiles: { bambu: 3 } }));
    expect(() => loadConfig(path)).toThrow(/slicerProfiles/);
  });
});

describe('platesFolder', () => {
  let dir;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'blockwright-plates-config-'));
    mkdirSync(join(dir, 'stls'));
    writeFileSync(join(dir, 'stls', 'MT1-001.stl'), 'solid');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const check = (platesFolder) => validateSettings({ stlFolder: join(dir, 'stls'), platesFolder }, { home: dir, base: dir });

  it('is empty by default, and takes a folder that exists or can be made', () => {
    expect(check('').values.platesFolder).toBeNull();
    expect(check(undefined).errors).toEqual({});
    expect(check('~/plates').values.platesFolder).toBe(join(dir, 'plates'));
    expect(check('~/plates').errors).toEqual({});
    expect(check('plates').errors.platesFolder).toMatch(/full path/);
    expect(check(join(dir, 'stls', 'MT1-001.stl')).errors.platesFolder).toMatch(/a file/);
    expect(check(join(dir, 'no', 'such')).errors.platesFolder).toMatch(/Neither/);
  });

  it('is saved when set and removed when cleared', () => {
    const path = join(dir, 'blockwright.config.json');
    saveSettings({ stlFolder: '/stls', organize: false, libraryFolder: '/library', platesFolder: '/plates' }, path);
    expect(loadConfig(path).platesFolder).toBe(resolve(dir, '/plates'));
    saveSettings({ stlFolder: '/stls', organize: false, libraryFolder: '/library', platesFolder: null }, path);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ stlFolder: '/stls', organize: false, libraryFolder: '/library' });
  });
});
