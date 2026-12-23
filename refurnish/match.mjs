// Finds, in refurnish's minified code, the same T3 Code pieces the OpenBot frontend uses.
import { hashOf, localNames, namesIn, resolveName, shapeOf, sourceOf } from "./code.mjs";

const MIN_CONTEXT = 25;
const MIN_SIMILARITY = 0.9;

function declarationsByShape(chunks) {
  const all = [];
  const byShape = new Map();
  for (const file in chunks) {
    for (const [name, node] of Object.entries(chunks[file].declarations)) {
      const shape = shapeOf(node);
      const entry = { file, name, node, shape, id: `${file}:${name}` };
      const hash = hashOf(shape);
      all.push(entry);
      if (!byShape.has(hash)) byShape.set(hash, []);
      byShape.get(hash).push(entry);
    }
  }
  return { all, byShape };
}

/** Code that is the same in both builds also uses the same things: count which name stands for which. */
function countPairs(ours, theirs, ourIndex, theirIndex) {
  const pairs = new Map();
  const add = (from, to) => {
    if (!from || !to) return;
    if (!pairs.has(from.id)) pairs.set(from.id, new Map());
    const counts = pairs.get(from.id);
    counts.set(to.id, (counts.get(to.id) ?? 0) + 1);
  };
  for (const [hash, [mine, ...more]] of ourIndex.byShape) {
    const matches = theirIndex.byShape.get(hash);
    if (more.length > 0 || matches?.length !== 1 || mine.shape.length < MIN_CONTEXT) continue;
    const other = matches[0];
    add(mine, other);
    const mineLocal = localNames(mine.node);
    const otherLocal = localNames(other.node);
    const otherNames = namesIn(other.node);
    const seen = new Set();
    namesIn(mine.node).forEach((name, index) => {
      if (seen.has(name) || mineLocal.has(name) || otherLocal.has(otherNames[index])) return;
      seen.add(name);
      add(resolveName(ours, mine.file, name), resolveName(theirs, other.file, otherNames[index]));
    });
  }
  return pairs;
}

function mostSimilar(shape, candidates) {
  const count = (items) => {
    const counts = new Map();
    for (const item of items) counts.set(item, (counts.get(item) ?? 0) + 1);
    return counts;
  };
  const wanted = count(shape);
  let best = null;
  for (const entry of candidates) {
    const size = entry.shape.length;
    if (size < 12 || size < shape.length * 0.7 || size > shape.length * 1.4) continue;
    let shared = 0;
    for (const [item, times] of count(entry.shape)) shared += Math.min(times, wanted.get(item) ?? 0);
    const score = (2 * shared) / (shape.length + size);
    if (score > (best?.score ?? MIN_SIMILARITY)) best = { score, entry };
  }
  return best?.entry.id ?? null;
}

/** Returns `{ [bridge name]: "chunk.js:name" }` and the names it could not place. */
export function matchShared({ ours, theirs, bridgeFile, shared }) {
  const ourIndex = declarationsByShape(ours);
  const theirIndex = declarationsByShape(theirs);
  const pairs = countPairs(ours, theirs, ourIndex, theirIndex);
  const paired = (id) =>
    [...(pairs.get(id) ?? [])].sort((left, right) => right[1] - left[1])[0]?.[0] ?? null;

  const found = {};
  const missing = [];
  for (const { id, name, marker } of shared) {
    if (marker) {
      // Changed too much to match; refurnish has one component with this attribute.
      const hits = theirIndex.all.filter((entry) => sourceOf(theirs, entry).includes(marker));
      if (hits.length === 1) found[id] = hits[0].id;
      else missing.push(name);
      continue;
    }
    let mine = resolveName(ours, bridgeFile, ours[bridgeFile].exports[id]);
    // The bridge may hold an alias of the real thing.
    for (let depth = 0; mine?.node.type === "Identifier" && !pairs.has(mine.id) && depth < 5; depth++) {
      mine = resolveName(ours, mine.file, mine.node.name) ?? mine;
    }
    const shape = mine && shapeOf(mine.node);
    const same = (shape && theirIndex.byShape.get(hashOf(shape))) ?? [];
    const exact = same.length === 1 && shape.length > 4 ? same[0].id : null;
    const match = mine && (paired(mine.id) ?? exact ?? mostSimilar(shape, theirIndex.all));
    if (match) found[id] = match;
    else missing.push(name);
  }
  return { found, missing };
}

/** The CommonJS factory behind React and friends, found by how a chunk calls it. */
export function findFactory(chunks, member) {
  const pattern = new RegExp(`\\(0,([\\w$]+)\\.${member}\\)\\(`, "g");
  for (const file in chunks) {
    for (const [, name] of chunks[file].source.matchAll(pattern)) {
      let call = chunks[file].declarations[name];
      if (call?.type === "CallExpression" && call.arguments[0]?.type === "CallExpression") {
        call = call.arguments[0];
      }
      if (call?.type !== "CallExpression" || call.arguments.length > 0) continue;
      const factory = resolveName(chunks, file, call.callee.name);
      if (factory) return factory.id;
    }
  }
  throw new Error(`Could not find ${member} in refurnish.`);
}
