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
  const trace = [];
  // 0 is "no path"; a stored value encodes the old position and the edit direction in one integer.
  const encode = (oldPos, deletion) => ((oldPos + 2) << 1) | (deletion ? 0 : 1);
  const position = (encoded) => (encoded >> 1) - 2;

  const advance = (oldPos, diagonal) => {
    let newPos = oldPos - diagonal;
    while (newPos + 1 < newLen && oldPos + 1 < oldLen && oldTokens[oldPos + 1] === newTokens[newPos + 1]) {
      newPos += 1;
      oldPos += 1;
    }
    return oldPos;
  };

  const first = new Int32Array(3);
  first[1] = encode(advance(-1, 0), true);
  trace.push(first);
  const startPosition = position(first[1]);
  if (startPosition + 1 >= oldLen && startPosition + 1 >= newLen) return [[KEEP, startPosition + 1]];

  for (let d = 1; d <= maxEdit; d += 1) {
    const row = new Int32Array(2 * d + 3);
    trace.push(row);
    for (let k = -d; k <= d; k += 2) {
      const previous = trace[d - 1];
      const removeCode = previous[k - 1 + d] | 0;
      const addCode = previous[k + 1 + d] | 0;
      const removeOld = (removeCode >> 1) - 2;
      const addOld = (addCode >> 1) - 2;
      const canRemove = removeCode !== 0 && removeOld + 1 < oldLen;
      const canAdd = addCode !== 0 && addOld - k < newLen;
      if (!canRemove && !canAdd) continue;
      const byDeletion = canRemove ? removeOld + 1 : -2;
      const byInsertion = canAdd ? addOld : -2;
      const deletion = byDeletion >= byInsertion;
      const oldPos = deletion ? removeOld + 1 : addOld;
      const reached = advance(oldPos, k);
      row[k + d + 1] = encode(reached, deletion);
      if (reached + 1 >= oldLen && reached - k + 1 >= newLen) {
        const backward = [];
        let depth = d;
        let diagonal = k;
        while (depth > 0) {
          const code = trace[depth][diagonal + depth + 1];
          const wasDeletion = (code & 1) === 0;
          const priorDiagonal = wasDeletion ? diagonal - 1 : diagonal + 1;
          const priorOld = position(trace[depth - 1][priorDiagonal + depth]);
          const currentOld = position(code);
          const common = wasDeletion ? currentOld - priorOld - 1 : currentOld - priorOld;
          if (common > 0) backward.push([KEEP, common]);
          backward.push([wasDeletion ? DELETE : INSERT, 1]);
          depth -= 1;
          diagonal = priorDiagonal;
        }
        if (startPosition + 1 > 0) backward.push([KEEP, startPosition + 1]);
        return backward.reverse();
      }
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
