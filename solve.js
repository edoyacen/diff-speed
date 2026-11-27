// A faster makefun-diff drop-in: the same greedy Myers search with flat arrays instead of linked objects.
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;
const MARKS = ['=', '-', '+'];
const CONTEXT = 3;
const FORMAT = 'makefun-diff/1';

export function tokenize(text) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const lines = new Array(last + (parts[last] === '' ? 0 : 1));
  let at = 0;
  for (let i = 0; i < last; i += 1) lines[at++] = `${parts[i]}\n`;
  if (parts[last] !== '') lines[at] = parts[last];
  return lines;
}

function editRuns(oldTokens, newTokens) {
  const oldLen = oldTokens.length;
  const newLen = newTokens.length;
  const maxEdit = oldLen + newLen;
  const offset = maxEdit + 1;
  const size = 2 * maxEdit + 3;
  const oldAt = new Int32Array(size).fill(-2);
  const nodeAt = new Int32Array(size).fill(-1);
  const previous = [];
  const kindOf = [];
  const countOf = [];

  const extend = (previousNode, kind, count) => {
    previous.push(previousNode);
    kindOf.push(kind);
    countOf.push(count);
    return previous.length - 1;
  };

  const walkCommon = (diagonal, oldPos, node) => {
    let newPos = oldPos - diagonal;
    let common = 0;
    while (newPos + 1 < newLen && oldPos + 1 < oldLen && oldTokens[oldPos + 1] === newTokens[newPos + 1]) {
      newPos += 1;
      oldPos += 1;
      common += 1;
    }
    return { oldPos, newPos, node: common > 0 ? extend(node, KEEP, common) : node };
  };

  const runsOf = (node) => {
    const runs = [];
    for (let at = node; at !== -1; at = previous[at]) runs.push([kindOf[at], countOf[at]]);
    runs.reverse();
    return runs;
  };

  oldAt[offset] = -1;
  let start = walkCommon(0, -1, -1);
  if (start.oldPos + 1 >= oldLen && start.newPos + 1 >= newLen) return runsOf(start.node);

  for (let d = 1; d <= maxEdit; d += 1) {
    for (let k = -d; k <= d; k += 2) {
      const removeIndex = offset + k - 1;
      const addIndex = offset + k + 1;
      const removeOld = oldAt[removeIndex];
      const addOld = oldAt[addIndex];
      const hasRemove = removeOld !== -2;
      const hasAdd = addOld !== -2;
      if (hasRemove) oldAt[removeIndex] = -2;
      const canRemove = hasRemove && removeOld + 1 < oldLen;
      const canAdd = hasAdd && addOld - k < newLen;
      if (!canRemove && !canAdd) {
        oldAt[offset + k] = -2;
        continue;
      }
      const byDeletion = canRemove ? removeOld + 1 : -2;
      const byInsertion = canAdd ? addOld : -2;
      let oldPos;
      let node;
      if (byDeletion >= byInsertion) {
        oldPos = removeOld + 1;
        node = extend(nodeAt[removeIndex], DELETE, 1);
      } else {
        oldPos = addOld;
        node = extend(nodeAt[addIndex], INSERT, 1);
      }
      const found = walkCommon(k, oldPos, node);
      if (found.oldPos + 1 >= oldLen && found.newPos + 1 >= newLen) return runsOf(found.node);
      oldAt[offset + k] = found.oldPos;
      nodeAt[offset + k] = found.node;
    }
  }
  throw new Error('makefun-diff: search ended without reaching both ends');
}

function written(mark, line) {
  return line.endsWith('\n') ? `${mark}${line}` : `${mark}${line}\n%\n`;
}

export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const a = tokenize(input.old);
  const b = tokenize(input.new);
  const n = a.length;
  const m = b.length;
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix += 1;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix += 1;

  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  if (prefix < n - suffix || prefix < m - suffix) {
    for (const item of editRuns(a.slice(prefix, n - suffix), b.slice(prefix, m - suffix))) runs.push(item);
  }
  if (suffix > 0) runs.push([KEEP, suffix]);

  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const [kind, count] of runs) {
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let change = changes[changes.length - 1];
    if (change === undefined || change.o + change.dels !== o || change.p + change.ins !== p) {
      change = { o, p, dels: 0, ins: 0 };
      changes.push(change);
    }
    if (kind === DELETE) {
      change.dels += count;
      o += count;
      deleted += count;
    } else {
      change.ins += count;
      p += count;
      inserted += count;
    }
  }

  const hunks = [];
  for (const change of changes) {
    const group = hunks[hunks.length - 1];
    const prev = group === undefined ? undefined : group[group.length - 1];
    if (prev !== undefined && change.o - (prev.o + prev.dels) <= 2 * CONTEXT) group.push(change);
    else hunks.push([change]);
  }

  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const group of hunks) {
    const first = group[0];
    const last = group[group.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const change of group) {
      for (; at < change.o; at += 1) out.push(written(MARKS[KEEP], a[at]));
      for (let i = 0; i < change.dels; i += 1) out.push(written(MARKS[DELETE], a[change.o + i]));
      for (let i = 0; i < change.ins; i += 1) out.push(written(MARKS[INSERT], b[change.p + i]));
      at = change.o + change.dels;
    }
    for (; at < oldEnd; at += 1) out.push(written(MARKS[KEEP], a[at]));
  }
  return out.join('');
}
