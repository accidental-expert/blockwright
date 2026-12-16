// The owner's collection on the page: the stored entries, loaded from and
// saved to the local server (see tools/collection.js and collection.js).
// Changes show at once; saves go to the server one at a time, in order, so
// quick clicks on + and − cannot arrive out of order.

import { countChanges, resolveCollection } from './collection.js';
import { fetchCollection, saveCollection } from './localApi.js';

export function createCollection() {
  let blocks = $state.raw({});
  let loaded = $state(false);
  let error = $state('');
  let queue = Promise.resolve();
  let pending = 0;

  async function load() {
    const answer = await fetchCollection();
    if (answer.ok) {
      blocks = answer.blocks;
      error = '';
    } else error = answer.message;
    loaded = answer.ok;
  }

  // Sends changes after any save already on its way. The server's answer
  // replaces the entries only when no later save is waiting.
  function send(changes, replace = false) {
    pending++;
    const run = queue.then(async () => {
      const answer = await saveCollection(changes, replace);
      pending--;
      if (answer.ok) {
        error = '';
        if (pending === 0) blocks = answer.blocks;
      } else {
        error = answer.message;
        if (pending === 0) await load();
      }
      return answer;
    });
    queue = run.catch(() => {});
    return run;
  }

  // Shows changes before the server answers.
  function applyLocally(changes, replace) {
    const next = replace ? {} : { ...blocks };
    for (const change of changes) {
      if (change.remove || !(change.printed > 0)) delete next[change.id];
      else next[change.id] = { ...(next[change.id] ?? {}), printed: change.printed, painted: Math.min(change.painted ?? 0, change.printed) };
    }
    blocks = next;
  }

  return {
    get blocks() {
      return blocks;
    },
    get loaded() {
      return loaded;
    },
    get error() {
      return error;
    },
    load,
    // Matches the entries to the catalog's versions (see resolveCollection).
    resolve(versionsById) {
      return resolveCollection(blocks, versionsById);
    },
    // Sets one version's counts. `byId` is the resolved collection, so an entry
    // matched by code moves to the version's id.
    setCounts(versionId, counts, byId) {
      const printed = Math.max(0, Math.round(counts.printed));
      const painted = Math.max(0, Math.round(counts.painted));
      const changes = countChanges(versionId, { printed: Math.max(printed, painted), painted }, byId);
      applyLocally(changes, false);
      return send(changes);
    },
    // Removes stored entries by their stored id, such as ones whose block left the catalog.
    remove(ids) {
      const changes = ids.map((id) => ({ id, remove: true }));
      applyLocally(changes, false);
      return send(changes);
    },
    // Sets the counts of many versions at once: entries = [{ id, printed, painted }].
    setMany(entries, byId, replace = false) {
      const changes = replace ? entries.map(({ id, printed, painted }) => ({ id, printed, painted })) : entries.flatMap(({ id, printed, painted }) => countChanges(id, { printed, painted }, byId));
      applyLocally(changes, replace);
      return send(changes, replace);
    }
  };
}
