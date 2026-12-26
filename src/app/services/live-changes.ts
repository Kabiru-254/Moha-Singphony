type Fields = Record<string, any>;

const plain = (value: unknown): value is Fields =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const clean = (value: unknown) =>
  value === undefined ? null : JSON.parse(JSON.stringify(value));

// These hold independent facts, such as the key beside the current slide.
// Everything else is saved whole so its parts always belong together.
const SPLIT = ['current', 'current/song', 'bandDisplay'];

/**
 * The live fields a local edit changed, as Firebase paths. `stored` is what
 * Firebase holds: a part missing there is written whole, never as a fragment.
 */
export function changedLiveFields(
  before: Fields,
  after: Fields,
  stored: Fields,
): Fields {
  const changes: Fields = {};

  const compare = (a: any, b: any, saved: any, path: string): void => {
    if (JSON.stringify(a) === JSON.stringify(b)) return;
    const sameSong = path !== 'current/song' || a?.entryId === b?.entryId;

    if (SPLIT.includes(path) && sameSong && plain(a) && plain(b) && plain(saved)) {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)]))
        compare(a[key], b[key], saved[key], `${path}/${key}`);
    } else {
      changes[path] = b ?? null;
    }
  };

  const from = clean(before);
  const to = clean(after);
  for (const name of new Set([...Object.keys(from), ...Object.keys(to)]))
    compare(from[name], to[name], stored[name], name);
  return changes;
}

/**
 * Add newer updates to older unsent ones. Firebase refuses an update that
 * names both a path and something inside it, so overlapping paths are folded.
 */
export function mergeUpdates(older: Fields, newer: Fields): Fields {
  const result: Fields = { ...older };

  for (const [path, value] of Object.entries(newer)) {
    for (const other of Object.keys(result))
      if (other.startsWith(path + '/')) delete result[other];

    const parent = Object.keys(result).find((other) => path.startsWith(other + '/'));
    if (parent === undefined) {
      result[path] = value;
      continue;
    }

    const root = plain(result[parent]) ? structuredClone(result[parent]) : {};
    const keys = path.slice(parent.length + 1).split('/');
    let target = root;
    for (const key of keys.slice(0, -1))
      target = target[key] = plain(target[key]) ? target[key] : {};
    target[keys.at(-1)!] = value;
    result[parent] = root;
  }

  return result;
}
