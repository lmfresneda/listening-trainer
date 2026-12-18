// Pure text helpers: caption words, tokenizing and word-level diff.
(() => {
  const norm = (w) =>
    w
      .toLowerCase()
      .replace(/[‘’`]/g, "'")
      .replace(/[^a-z0-9']/g, '')
      .replace(/^'+|'+$/g, '');

  const tokenize = (text) =>
    text
      .split(/\s+/)
      .map((raw) => ({ raw, n: norm(raw) }))
      .filter((t) => t.n);

  function lev(a, b) {
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const row = [i];
      for (let j = 1; j <= b.length; j++) {
        row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = row;
    }
    return prev[b.length];
  }

  const similar = (a, b) => {
    const m = Math.min(a.length, b.length);
    if (m < 4) return false;
    return lev(a, b) <= (m < 6 ? 1 : 2);
  };

  const WILD = { "'s": ['is', 'has', 'us'], "'d": ['would', 'had', 'did'] };
  const same = (a, b) => a === b || !!WILD[a]?.includes(b) || !!WILD[b]?.includes(a);
  const DEFAULT_FILLERS = ['uh', 'uhh', 'um', 'umm', 'uhm', 'er', 'erm', 'ah', 'ahh', 'eh', 'hm', 'hmm', 'mm', 'mmm', 'mhm', 'huh', 'uhhuh'];
  let FILLERS = new Set(DEFAULT_FILLERS);
  let REPEATS = true;
  let CONTRACTIONS = true;
  function configure(o = {}) {
    if (o.fillers) FILLERS = new Set(o.fillers.map(norm).filter(Boolean));
    if ('repeats' in o) REPEATS = !!o.repeats;
    if ('contractions' in o) CONTRACTIONS = !!o.contractions;
  }
  const filler = (n) => FILLERS.has(n);
  const gap = (tok) => (tok.opt ? 0.1 : 1);
  const subCost = (a, b) => {
    if (same(a, b)) return 0;
    if (filler(a) || filler(b)) return filler(a) && filler(b) ? 0 : 9;
    return similar(a, b) ? 0.6 : 1.2;
  };
  // Optional tokens: fillers and immediate repeats of 1 to 3 words ("we we", "I think I think").
  function mark(toks) {
    const out = toks.map((t) => ({ ...t, opt: filler(t.n) }));
    for (let len = 1; REPEATS && len <= 3; len++) {
      for (let i = 0; i + 2 * len <= out.length; i++) {
        let rep = true;
        for (let k = 0; k < len && rep; k++) rep = out[i + k].n === out[i + len + k].n;
        if (rep) for (let k = 0; k < len; k++) out[i + k].opt = true;
      }
    }
    return out;
  }

  const SAME = {
    wanna: ['want', 'to'],
    gonna: ['going', 'to'],
    gotta: ['got', 'to'],
    kinda: ['kind', 'of'],
    "won't": ['will', 'not'],
    "can't": ['can', 'not'],
    cannot: ['can', 'not'],
    "shan't": ['shall', 'not'],
  };
  const TAIL = { re: 'are', ve: 'have', ll: 'will', m: 'am', s: "'s", d: "'d" };
  const split = (n) => {
    if (SAME[n]) return SAME[n];
    let m = n.match(/^(.+)n't$/);
    if (m) return [m[1], 'not'];
    m = n.match(/^(.+)'(re|ve|ll|m|s|d)$/);
    return m ? [m[1], TAIL[m[2]]] : null;
  };
  const expand = (toks) =>
    !CONTRACTIONS ? toks : toks.flatMap((t) => {
      const parts = split(t.n);
      return parts ? parts.map((n, i) => ({ raw: i ? '' : t.raw, n })) : [t];
    });

  // A = typed tokens, B = reference tokens. ops: eq | typo | sub | del (typed only) | ins (reference only)
  function align(A, B) {
    A = mark(expand(A));
    B = mark(expand(B));
    const n = A.length;
    const m = B.length;
    const D = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
    for (let i = 1; i <= n; i++) D[i][0] = D[i - 1][0] + gap(A[i - 1]);
    for (let j = 1; j <= m; j++) D[0][j] = D[0][j - 1] + gap(B[j - 1]);
    for (let i = 1; i <= n; i++) {
      for (let j = 1; j <= m; j++) {
        D[i][j] = Math.min(
          D[i - 1][j - 1] + subCost(A[i - 1].n, B[j - 1].n),
          D[i - 1][j] + gap(A[i - 1]),
          D[i][j - 1] + gap(B[j - 1])
        );
      }
    }
    const ops = [];
    let i = n;
    let j = m;
    while (i > 0 || j > 0) {
      if (i > 0 && j > 0) {
        const sc = subCost(A[i - 1].n, B[j - 1].n);
        if (Math.abs(D[i][j] - (D[i - 1][j - 1] + sc)) < 1e-9) {
          const t = sc === 0 ? 'eq' : sc < 1 ? 'typo' : 'sub';
          ops.push({ t, typed: A[i - 1].raw, ref: B[j - 1].raw, filler: B[j - 1].opt });
          i--;
          j--;
          continue;
        }
      }
      if (i > 0 && Math.abs(D[i][j] - (D[i - 1][j] + gap(A[i - 1]))) < 1e-9) {
        ops.push({ t: 'del', typed: A[i - 1].raw, filler: A[i - 1].opt });
        i--;
      } else {
        ops.push({ t: 'ins', ref: B[j - 1].raw, n: B[j - 1].n, filler: B[j - 1].opt });
        j--;
      }
    }
    ops.reverse();
    ops.forEach((o, k) => {
      if (o.t === 'ins' && !o.ref && ops[k - 1]?.t !== 'ins') o.ref = o.n;
    });
    const eq = ops.filter((o) => o.t === 'eq' && !o.filler).length;
    const total = B.filter((b) => !b.opt).length;
    return { cost: D[n][m], ops, score: total ? eq / total : 1 };
  }

  const clean = (s) => s.replace(/\[[^\]]*\]|\([^)]*\)|>>|[♪♫]/g, ' ');

  // json3 events -> [{raw, n, t}] with t in seconds
  function buildWords(events) {
    const out = [];
    let precise = false;
    for (const ev of events) {
      if (!ev.segs) continue;
      const t0 = ev.tStartMs || 0;
      const timed = ev.segs.some((s) => s.tOffsetMs != null);
      if (timed) {
        precise = true;
        for (const s of ev.segs) {
          const t = (t0 + (s.tOffsetMs || 0)) / 1000;
          for (const tok of tokenize(clean(s.utf8 || ''))) out.push({ ...tok, t });
        }
      } else {
        const text = clean(ev.segs.map((s) => s.utf8 || '').join(''));
        const total = text.length || 1;
        const dur = ev.dDurationMs || 0;
        const re = /\S+/g;
        let m;
        while ((m = re.exec(text))) {
          const n = norm(m[0]);
          if (n) out.push({ raw: m[0], n, t: (t0 + (dur * m.index) / total) / 1000 });
        }
      }
    }
    out.sort((a, b) => a.t - b.t);
    return { words: out, precise };
  }

  const api = { norm, tokenize, align, buildWords, configure, fillers: DEFAULT_FILLERS };
  if (typeof module !== 'undefined') module.exports = api;
  else globalThis.LT = api;
})();
