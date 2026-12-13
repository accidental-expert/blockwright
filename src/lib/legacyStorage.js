// Blockwright was called dblocks. Its browser storage keys started with
// "dblocks", so move any value saved under an old key to its new key once.
// main.js imports this first, before any module that reads these keys.

export const LEGACY_KEYS = {
  'dblocks-cart-v1': 'blockwright-cart-v1',
  'dblocks-merge-v1': 'blockwright-merge-v1',
  'dblocks-layout-draft-v1': 'blockwright-layout-draft-v1',
  'dblocks.platePrinter': 'blockwright.platePrinter',
};

export function moveLegacyKeys(storage) {
  for (const [oldKey, newKey] of Object.entries(LEGACY_KEYS)) {
    const value = storage.getItem(oldKey);
    if (value === null) continue;
    if (storage.getItem(newKey) === null) storage.setItem(newKey, value);
    storage.removeItem(oldKey);
  }
}

try {
  if (typeof localStorage !== 'undefined') moveLegacyKeys(localStorage);
} catch {
  // Storage can be blocked; the app then starts with empty settings.
}
