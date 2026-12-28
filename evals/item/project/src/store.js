/** Keeps values by kind and key. In production a database with the same methods stands in its place. */
export function createStore() {
  const values = new Map();
  const at = (kind, key) => `${kind}/${key}`;
  // Every call takes a moment, as the database does.
  const later = (work) => new Promise((resolve) => { setImmediate(() => resolve(work())); });
  return {
    get: (kind, key) => later(() => values.get(at(kind, key))),
    set: (kind, key, value) => later(() => { values.set(at(kind, key), value); }),
    remove: (kind, key) => later(() => { values.delete(at(kind, key)); }),
    /** Sets a value only if there is none, in one step. Returns whether it was set. */
    add: (kind, key, value) => later(() => !values.has(at(kind, key)) && Boolean(values.set(at(kind, key), value))),
  };
}
