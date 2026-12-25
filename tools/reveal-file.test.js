import { describe, expect, it } from 'vitest';
import { revealCommands, revealFile } from './reveal-file.js';

describe('revealCommands', () => {
  it('selects the file over D-Bus on Linux, with xdg-open on the folder as the fallback', () => {
    const [dbus, fallback] = revealCommands('/stls/Custom Blocks/tower #1.stl', 'linux');
    expect(dbus[0]).toBe('dbus-send');
    expect(dbus[1]).toContain('array:string:file:///stls/Custom%20Blocks/tower%20%231.stl');
    expect(fallback).toEqual(['xdg-open', ['/stls/Custom Blocks'], { detached: true }]);
  });

  it('encodes a comma, which dbus-send would take as the end of the array item', () => {
    const [dbus] = revealCommands('/stls/3mf-Plates/Keep/Keep [A1, 2 plates].3mf', 'linux');
    expect(dbus[1]).toContain('array:string:file:///stls/3mf-Plates/Keep/Keep%20%5BA1%2C%202%20plates%5D.3mf');
  });

  it('uses the system tools on macOS and Windows', () => {
    expect(revealCommands('/a/b.stl', 'darwin')).toEqual([['open', ['-R', '/a/b.stl']]]);
    expect(revealCommands('C:\\a\\b.stl', 'win32')[0][1]).toEqual(['/select,C:\\a\\b.stl']);
  });

  it('refuses a file that is not there', async () => {
    expect(await revealFile('/no/such/file.stl')).toMatchObject({ ok: false });
  });
});
