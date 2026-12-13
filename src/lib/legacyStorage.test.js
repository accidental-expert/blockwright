import { describe, expect, it } from 'vitest';
import { moveLegacyKeys } from './legacyStorage.js';

function memoryStorage(entries = {}) {
  const store = new Map(Object.entries(entries));
  return {
    store,
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
}

describe('moveLegacyKeys', () => {
  it('moves values saved under the old dblocks keys', () => {
    const storage = memoryStorage({ 'dblocks-cart-v1': '["a"]', 'dblocks.platePrinter': 'cc' });
    moveLegacyKeys(storage);
    expect(Object.fromEntries(storage.store)).toEqual({ 'blockwright-cart-v1': '["a"]', 'blockwright.platePrinter': 'cc' });
  });

  it('keeps a value already saved under the new key', () => {
    const storage = memoryStorage({ 'dblocks-merge-v1': 'old', 'blockwright-merge-v1': 'new' });
    moveLegacyKeys(storage);
    expect(Object.fromEntries(storage.store)).toEqual({ 'blockwright-merge-v1': 'new' });
  });
});
