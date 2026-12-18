(() => {
  'use strict';
  if (window.__ltContent) return;
  window.__ltContent = true;

  const LANG = 'en';
  const { norm, tokenize, align, buildWords } = globalThis.LT;

  const el = (tag, props = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v);
    }
    e.append(...kids);
    return e;
  };
  const fmt = (t) => {
    t = Math.max(0, Math.floor(t));
    return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
  };
  const video = () => document.querySelector('video.html5-main-video') || document.querySelector('video');
  const html = document.documentElement;

  const store = {
    get: (k) => chrome.storage.local.get(k).then((r) => r[k]),
    set: (k, v) => chrome.storage.local.set({ [k]: v }),
    remove: (k) => chrome.storage.local.remove(k),
    all: () => chrome.storage.local.get(null),
  };

  let videoId = null;
  let data = { segments: [] };
  let words = [];
  let precise = false;
  let capState = 'idle';
  let capWhy = '';
  let capKind = '';
  let open = false;
  let timer = null;
  let ui = null;
  const S = { mode: 'listen', segStart: null, maxT: 0, nextIdx: null, stopAt: null, cur: null, review: null, showDiff: true, shown: 8 };

  const resetSeg = () => Object.assign(S, { mode: 'listen', segStart: null, maxT: 0, nextIdx: null, stopAt: null, cur: null, review: null });
  const idxAt = (t) => {
    let i = 0;
    while (i < words.length && words[i].t < t) i++;
    return i;
  };
  const LANGS = {
    ar: 'Arabic', bg: 'Bulgarian', ca: 'Catalan', zh: 'Chinese', hr: 'Croatian', cs: 'Czech', da: 'Danish', nl: 'Dutch',
    eu: 'Basque', fi: 'Finnish', fr: 'French', gl: 'Galician', de: 'German', el: 'Greek', he: 'Hebrew', hi: 'Hindi',
    hu: 'Hungarian', id: 'Indonesian', it: 'Italian', ja: 'Japanese', ko: 'Korean', nb: 'Norwegian', fa: 'Persian',
    pl: 'Polish', pt: 'Portuguese', ro: 'Romanian', ru: 'Russian', sr: 'Serbian', sk: 'Slovak', es: 'Spanish',
    sv: 'Swedish', th: 'Thai', tr: 'Turkish', uk: 'Ukrainian', vi: 'Vietnamese',
  };
  const myLang = () => LANGS[navigator.language.split('-')[0]] || 'Spanish';
  const DEFAULTS = {
    chunk: 5,
    step: 2,
    shown: 8,
    autoplay: false,
    repeats: true,
    contractions: true,
    fillers: globalThis.LT.fillers.join(', '),
    kind: 'dictation',
    aiProvider: 'openai',
    aiBase: 'https://api.openai.com/v1',
    aiModel: '',
    aiKeys: {},
    aiLang: myLang(),
  };
  const PROVIDERS = {
    openai: ['OpenAI', 'https://api.openai.com/v1'],
    anthropic: ['Anthropic', ''],
    gemini: ['Google Gemini', 'https://generativelanguage.googleapis.com/v1beta/openai'],
    openrouter: ['OpenRouter', 'https://openrouter.ai/api/v1'],
    groq: ['Groq', 'https://api.groq.com/openai/v1'],
    mistral: ['Mistral', 'https://api.mistral.ai/v1'],
    ollama: ['Ollama (local)', 'http://localhost:11434/v1'],
    custom: ['Other (OpenAI-compatible)', ''],
  };
  const AI_KEYS = ['aiProvider', 'aiBase', 'aiModel', 'aiKeys', 'aiLang'];
  const cfg = { ...DEFAULTS };
  const applyCfg = () =>
    globalThis.LT.configure({ fillers: cfg.fillers.split(/[\s,]+/), repeats: cfg.repeats, contractions: cfg.contractions });
  function capFor(start) {
    const CHUNK = cfg.chunk;
    const key = start + ':' + words.length + ':' + CHUNK;
    if (S.capKey === key) return S.capAt;
    let cap = start + CHUNK;
    let best = null;
    for (let k = Math.max(1, idxAt(start + CHUNK - 2)); k < words.length && words[k].t <= start + CHUNK + 1.5; k++) {
      const score = words[k].t - words[k - 1].t - 0.2 * Math.abs(words[k].t - cap);
      if (!best || score > best.score) best = { score, k };
    }
    if (best) cap = Math.max(words[best.k - 1].t + 0.2, words[best.k].t - 0.1);
    S.capKey = key;
    S.capAt = cap;
    return cap;
  }
  const meaning = () => cfg.kind === 'meaning';
  const aiKey = () => cfg.aiKeys[cfg.aiProvider] || '';
  const aiCfg = () => ({ provider: cfg.aiProvider, base: cfg.aiBase, model: cfg.aiModel, key: aiKey(), lang: cfg.aiLang });
  const aiReady = () => !!cfg.aiModel && (cfg.aiProvider === 'anthropic' ? !!aiKey() : !!cfg.aiBase);
  const askModels = () =>
    chrome.runtime
      .sendMessage({ cmd: 'models', ai: aiCfg() })
      .then((r) => r || { ok: false, error: 'No answer from the extension. Reload it and this tab' })
      .catch((e) => ({ ok: false, error: e.message || String(e) }));
  const askAI = (payload) =>
    chrome.runtime
      .sendMessage({ cmd: 'judge', ai: aiCfg(), payload })
      .then((r) => r || { ok: false, error: 'No answer from the extension. Reload it and this tab' })
      .catch((e) => ({ ok: false, error: e.message || String(e) }));
  const verdict = (score) => (score >= 85 ? 'Got it' : score >= 50 ? 'Partly' : 'Missed');
  const setBlind = (on) => html.classList.toggle('lt-blind', on);
  const save = () => {
    if (!videoId) return;
    data.title = document.title.replace(/^\(\d+\)\s*/, '').replace(/ - YouTube$/, '');
    data.updated = Date.now();
    store.set('lt:' + videoId, data).catch(() => {});
  };

  // ---------- captions ----------
  function requestCaptions() {
    capState = 'loading';
    words = [];
    window.postMessage({ source: 'lt-content', cmd: 'captions', videoId, lang: LANG }, location.origin);
    renderStatus();
  }
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.source !== 'lt-inject' || e.data.videoId !== videoId) return;
    if (e.data.type === 'captions') {
      const built = buildWords(e.data.events);
      words = built.words;
      precise = built.precise;
      capKind = e.data.kind;
      capState = words.length ? 'ready' : 'none';
      S.nextIdx = null;
    } else if (e.data.type === 'none') {
      capState = 'none';
      capWhy = e.data.why || '';
    }
    if (open) renderStatus();
  });

  // ---------- playback ----------
  const togglePlay = () => {
    const v = video();
    if (!v) return;
    if (S.mode === 'check' && v.paused) return playCheck();
    if (S.mode === 'listen' && v.paused && S.segStart != null && v.currentTime >= capFor(S.segStart) - 0.05) {
      v.currentTime = S.segStart;
    }
    v.paused ? v.play() : v.pause();
  };
  const nudge = (d) => {
    const v = video();
    if (v) v.currentTime = Math.max(0, v.currentTime + d);
  };
  const replaySeg = () => {
    const v = video();
    if (!v) return;
    if (S.mode === 'check') return playCheck();
    if (S.segStart == null) return;
    v.currentTime = S.segStart;
    v.play();
  };

  function tick() {
    const v = video();
    if (!v || !ui) return;
    const t = v.currentTime;
    if (S.stopAt != null && t >= S.stopAt) {
      v.pause();
      S.stopAt = null;
    }
    if (S.mode === 'listen') {
      const empty = !ui.input.value.trim();
      if (S.segStart == null || (empty && (t < S.segStart - 5 || t > S.maxT + 1.5))) {
        S.segStart = t;
        S.maxT = t;
        S.nextIdx = null;
      } else if (t > S.maxT) {
        S.maxT = t;
      }
      const cap = capFor(S.segStart);
      if (t >= cap) {
        if (!v.paused) v.pause();
        if (t > cap + 0.15) v.currentTime = cap;
        S.maxT = cap;
      }
      ui.segLabel.textContent =
        'Chunk ' + fmt(S.segStart) + ' → ' + fmt(Math.max(S.maxT, S.segStart)) + (S.maxT >= cap ? ' · end of chunk' : '');
    } else if (S.mode === 'review') {
      const segs = data.segments;
      const j = segs.findIndex((s) => t >= s.start - 0.05 && t < s.end);
      if (j >= 0) {
        S.review.i = j;
      } else if (t >= segs[S.review.i].end) {
        const next = segs.findIndex((s) => s.start > t);
        if (next < 0) {
          v.pause();
          stopReview();
          return;
        }
        S.review.i = next;
        v.currentTime = segs[next].start;
      }
      markActive(S.review.i);
    }
    ui.playBtn.textContent = v.paused ? '▶' : '⏸';
    const last = data.segments[data.segments.length - 1];
    const far = S.mode === 'listen' && last && !ui.input.value.trim() && Math.abs(t - last.end) > 3;
    ui.resume.hidden = !far;
    if (far) ui.resume.textContent = 'Continue from ' + fmt(last.end);
  }

  // ---------- check / accept ----------
  function check() {
    const typed = ui.input.value.trim();
    const v = video();
    if (!typed || !v) return;
    if (capState === 'loading') return flash('Captions are still loading');
    if (capState === 'none' && capWhy !== 'no track') {
      requestCaptions();
      return flash('Captions failed to load, retrying. Check again in a few seconds');
    }
    if (meaning() && !words.length) return flash('Meaning mode needs captions');
    if (meaning() && !aiReady()) {
      openSettings();
      return flash('Set up the AI first');
    }
    v.pause();
    const tEnd = Math.max(S.maxT, S.segStart);
    const A = tokenize(typed);
    const cur = { typed, A, s: 0, e: 0, tStart: S.segStart, tEnd };
    if (meaning()) {
      cur.kind = 'meaning';
      cur.s = S.nextIdx ?? idxAt(S.segStart - 0.1);
      cur.e = Math.max(cur.s, idxAt(tEnd));
    } else if (words.length) {
      const tol = precise ? 0.6 : 1.5;
      const extra = tEnd >= capFor(S.segStart) - 0.05 ? 0 : precise ? 3 : 5;
      const sBase = S.nextIdx ?? idxAt(S.segStart - 0.1);
      const sLo = S.nextIdx ?? idxAt(S.segStart - tol);
      const sHi = S.nextIdx ?? idxAt(S.segStart + tol);
      const eBase = idxAt(tEnd);
      const eLo = idxAt(tEnd - tol);
      const eHi = Math.min(words.length, eBase + extra);
      let best = null;
      for (let s = sLo; s <= sHi; s++) {
        for (let e = Math.max(s, eLo); e <= eHi; e++) {
          const c = align(A, words.slice(s, e)).cost + 0.01 * Math.abs(e - eBase) + 0.01 * Math.abs(s - sBase);
          if (!best || c < best.c) best = { c, s, e };
        }
      }
      cur.s = best ? best.s : sBase;
      cur.e = best ? best.e : sBase;
    }
    S.cur = cur;
    S.mode = 'check';
    setBlind(false);
    renderMode();
    playCheck();
    if (cur.kind === 'meaning') judge();
  }

  let judgeTimer = null;
  function judge(delay = 0) {
    const c = S.cur;
    if (!c || c.kind !== 'meaning') return;
    const seq = (c.seq = (c.seq || 0) + 1);
    c.ai = { state: 'loading' };
    renderMode();
    clearTimeout(judgeTimer);
    judgeTimer = setTimeout(async () => {
      const ref = words.slice(c.s, c.e);
      if (!ref.length) {
        c.ai = { state: 'error', error: 'No captions in this chunk' };
        return S.cur === c && renderMode();
      }
      const text = (list) => list.map((w) => w.raw).join(' ');
      const t0 = ref[0].t;
      const t1 = ref[ref.length - 1].t;
      const r = await askAI({
        before: text(words.slice(idxAt(t0 - 10), c.s)),
        excerpt: text(ref),
        after: text(words.slice(c.e, idxAt(t1 + 5))),
        answer: c.typed,
      });
      if (S.cur !== c || c.seq !== seq) return;
      c.ai = r.ok ? { state: 'done', score: r.score, note: r.note } : { state: 'error', error: r.error };
      renderMode();
    }, delay);
  }

  function checkRange() {
    const c = S.cur;
    const ref = words.slice(c.s, c.e);
    if (!ref.length) return { ref, from: c.tStart, to: c.tEnd + 0.3 };
    const from = Math.max(0, ref[0].t - 0.15);
    const tail = Math.max(c.tEnd + 0.3, ref[ref.length - 1].t + 1.5);
    const to = c.e < words.length ? Math.min(words[c.e].t, tail) : tail;
    return { ref, from, to };
  }

  function playCheck() {
    const v = video();
    const { from, to } = checkRange();
    v.currentTime = from;
    S.stopAt = to;
    v.play();
  }

  function adjust(which, d) {
    const c = S.cur;
    if (!c || !words.length) return;
    if (which === 's') c.s = Math.max(0, Math.min(c.e, c.s + d));
    else c.e = Math.max(c.s, Math.min(words.length, c.e + d));
    if (c.kind === 'meaning') return judge(900);
    renderMode();
  }

  function accept() {
    const c = S.cur;
    const v = video();
    if (c.kind === 'meaning' && c.ai?.state === 'loading') return flash('Still checking the meaning');
    const { ref, from, to } = checkRange();
    const seg = {
      start: ref.length ? ref[0].t : from,
      end: to,
      typed: c.typed,
      ref: ref.length ? ref.map((w) => w.raw).join(' ') : c.typed,
      unchecked: !ref.length,
      at: Date.now(),
    };
    if (c.kind === 'meaning') {
      seg.kind = 'meaning';
      if (c.ai?.state === 'done') Object.assign(seg, { score: c.ai.score / 100, note: c.ai.note });
      else seg.unchecked = true;
    }
    data.segments.push(seg);
    data.segments.sort((a, b) => a.start - b.start);
    save();
    Object.assign(S, { mode: 'listen', cur: null, stopAt: null, segStart: to, maxT: to, nextIdx: words.length ? c.e : null });
    ui.input.value = '';
    setBlind(true);
    renderMode();
    renderList();
    refreshShare();
    v.currentTime = to;
    cfg.autoplay ? v.play() : v.pause();
  }

  function backToEdit() {
    S.mode = 'listen';
    S.cur = null;
    S.stopAt = null;
    setBlind(true);
    video()?.pause();
    renderMode();
  }

  // ---------- review ----------
  function startReview(i = 0) {
    const v = video();
    if (!data.segments.length || !v) return;
    S.mode = 'review';
    S.cur = null;
    S.stopAt = null;
    S.review = { i };
    if (data.segments.length - i > S.shown) {
      S.shown = data.segments.length - i;
      renderList();
    }
    setBlind(true);
    renderMode();
    v.currentTime = data.segments[i].start;
    v.play();
  }
  function stopReview() {
    resetSeg();
    const last = data.segments[data.segments.length - 1];
    const v = video();
    if (last && v) {
      v.pause();
      v.currentTime = last.end;
      Object.assign(S, { segStart: last.end, maxT: last.end });
    }
    markActive(-1);
    renderMode();
  }
  function markActive(i) {
    ui.list.querySelectorAll('.lt-line').forEach((line) => {
      const on = Number(line.dataset.i) === i;
      if (on && !line.classList.contains('lt-active')) line.scrollIntoView({ block: 'nearest' });
      line.classList.toggle('lt-active', on);
    });
  }

  // ---------- render ----------
  function diffNode(A, B) {
    const { ops, score } = align(A, B);
    const box = el('span', { class: 'lt-diff' });
    for (const o of ops) {
      const struck = o.t === 'del' || o.t === 'sub' || o.t === 'typo';
      if (o.t === 'eq' && o.ref) box.append(o.ref + ' ');
      const fill = o.filler ? 'lt-filler' : '';
      if (struck && o.typed) box.append(el('s', { class: fill, text: o.typed }), ' ');
      if ((o.t === 'ins' || o.t === 'sub') && o.ref) box.append(el('mark', { class: fill, text: o.ref }), ' ');
      if (o.t === 'typo' && o.ref) box.append(el('mark', { class: 'lt-typo', text: o.ref }), ' ');
    }
    return { box, score };
  }

  function renderStatus() {
    if (!ui) return;
    const txt = {
      idle: '',
      loading: 'Loading captions…',
      ready: capKind === 'asr' ? 'Auto-generated captions' : 'Author captions',
      none:
        capWhy === 'no track'
          ? 'No English captions: lines are saved unchecked'
          : 'Captions failed to load (' + capWhy + '). Click to retry',
    }[capState];
    ui.status.textContent = txt;
  }

  function renderMode() {
    if (!ui) return;
    const m = S.mode;
    ui.root.dataset.mode = m;
    ui.input.readOnly = m !== 'listen';
    ui.checkBox.replaceChildren();
    if (m === 'check') {
      const c = S.cur;
      const ref = words.slice(c.s, c.e);
      if (ref.length) {
        const isMeaning = c.kind === 'meaning';
        const ai = c.ai || { state: 'loading' };
        const { box, score } = isMeaning
          ? {
              box: el(
                'div',
                { class: 'lt-diff' },
                el('div', { text: ref.map((w) => w.raw).join(' ') }),
                ai.state === 'error'
                  ? el(
                      'div',
                      { class: 'lt-note lt-error' },
                      ai.error + ' ',
                      el('button', { class: 'lt-link', text: 'Retry', onclick: () => judge() })
                    )
                  : el('div', { class: 'lt-note', text: ai.state === 'done' ? verdict(ai.score) + '. ' + ai.note : 'Checking the meaning…' })
              ),
              score: ai.state === 'done' ? ai.score / 100 : null,
            }
          : diffNode(c.A, ref);
        const btn = (label, which, d, title) =>
          el('button', { class: 'lt-mini', text: label, title, onclick: () => adjust(which, d) });
        ui.checkBox.append(
          box,
          el(
            'div',
            { class: 'lt-adjust' },
            el('span', { text: 'Start' }),
            btn('−', 's', 1, 'Remove the first word'),
            btn('+', 's', -1, 'Add a word before'),
            el('span', { class: 'lt-score', text: score == null ? '…' : Math.round(score * 100) + '%' }),
            el('span', { text: 'End' }),
            btn('−', 'e', -1, 'Remove the last word'),
            btn('+', 'e', 1, 'Add a word after')
          )
        );
      } else {
        ui.checkBox.append(el('span', { class: 'lt-diff', text: c.typed }));
      }
    }
    ui.mainBtn.textContent = m === 'check' ? 'Save' : m === 'review' ? 'Stop review' : 'Check';
    ui.hint.textContent =
      m === 'check'
        ? 'Enter saves · Esc back to editing · Tab replays the chunk'
        : m === 'review'
          ? 'Esc stops the review'
          : 'Enter checks · Tab play/pause · Shift+Tab replays the chunk · Ctrl+J / Ctrl+L ∓' + cfg.step + ' s';
    ui.reviewBtn.textContent = m === 'review' ? '■ Stop' : '▶ Review';
    ui.input.placeholder = meaning() ? 'Write what it means, in your own language…' : 'Type what you hear…';
    ui.kindD.classList.toggle('lt-on', !meaning());
    ui.kindM.classList.toggle('lt-on', meaning());
    ui.input.focus();
  }

  function renderList(toTop) {
    if (!ui) return;
    ui.list.replaceChildren();
    let sum = 0;
    let scored = 0;
    let mSum = 0;
    let mScored = 0;
    const hidden = Math.max(0, data.segments.length - S.shown);
    if (hidden) {
      ui.list.append(
        el('button', {
          class: 'lt-link lt-more',
          text: 'Show earlier chunks (' + hidden + ' hidden)',
          onclick: () => {
            S.shown += cfg.shown;
            renderList(true);
          },
        })
      );
    }
    data.segments.forEach((seg, i) => {
      const isMeaning = seg.kind === 'meaning';
      const d = isMeaning ? { score: seg.score || 0 } : diffNode(tokenize(seg.typed), tokenize(seg.ref));
      if (!seg.unchecked) {
        if (isMeaning) {
          mSum += d.score;
          mScored++;
        } else {
          sum += d.score;
          scored++;
        }
      }
      const pct = Math.round(d.score * 100);
      const perfect = !seg.unchecked && pct === 100;
      if (i < hidden) return;
      let body;
      if (S.showDiff && isMeaning) {
        body = el(
          'span',
          { class: 'lt-diff' },
          el('div', { text: seg.ref }),
          el('div', { class: 'lt-mine', text: seg.typed }),
          ...(seg.note ? [el('div', { class: 'lt-note', text: seg.note })] : [])
        );
      } else if (S.showDiff) {
        body = d.box;
      } else {
        body = el('span', { class: 'lt-text', contenteditable: 'plaintext-only', spellcheck: 'false', text: seg.ref });
        body.addEventListener('blur', () => {
          const txt = body.textContent.trim();
          if (txt && txt !== seg.ref) {
            seg.ref = txt;
            save();
          }
        });
      }
      ui.list.append(
        el(
          'div',
          { class: 'lt-line', 'data-i': i },
          el(
            'span',
            { class: 'lt-when' },
            el('button', { class: 'lt-time', text: fmt(seg.start), title: 'Review from here', onclick: () => startReview(i) }),
            ...(perfect ? [el('span', { text: '🎉' })] : [])
          ),
          body,
          el('span', { class: 'lt-pct' + (perfect ? ' lt-perfect' : ''), text: seg.unchecked ? 'unchecked' : pct + '%' }),
          el('button', {
            class: 'lt-del',
            text: '×',
            title: 'Delete line',
            onclick: () => {
              data.segments.splice(i, 1);
              save();
              if (S.mode === 'review') stopReview();
              renderList();
              refreshShare();
            },
          })
        )
      );
    });
    const n = data.segments.length;
    ui.count.textContent = n ? n + (n === 1 ? ' line' : ' lines') + (scored ? ' · ' + Math.round((sum / scored) * 100) + '% accuracy' : '') + (mScored ? ' · ' + Math.round((mSum / mScored) * 100) + '% meaning' : '') : 'Your corrected text will appear here';
    ui.list.scrollTop = toTop ? 0 : ui.list.scrollHeight;
  }

  async function renderOthers() {
    const all = await store.all().catch(() => ({}));
    const rows = Object.entries(all)
      .filter(([k, v]) => k.startsWith('lt:') && k !== 'lt:' + videoId && v.segments?.length)
      .sort((a, b) => (b[1].updated || 0) - (a[1].updated || 0));
    ui.others.replaceChildren();
    if (!rows.length) ui.others.append(el('div', { class: 'lt-muted', text: 'No other videos yet' }));
    for (const [k, v] of rows) {
      const last = v.segments[v.segments.length - 1];
      const id = k.slice(3);
      ui.others.append(
        el(
          'div',
          { class: 'lt-line' },
          el('a', {
            class: 'lt-text',
            href: '/watch?v=' + encodeURIComponent(id) + '&t=' + Math.floor(last.end) + 's',
            text: (v.title || id) + ' · ' + fmt(last.end),
          }),
          el('button', {
            class: 'lt-del',
            text: '×',
            title: 'Delete session',
            onclick: () => store.remove(k).then(renderOthers),
          })
        )
      );
    }
  }

  const kindOf = (seg) => (seg.kind === 'meaning' ? 'meaning' : 'dictation');
  function sessionStats(all, kind) {
    const day = (t) => new Date(t || 0).toDateString();
    const short = (t, year) =>
      new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(year && { year: 'numeric' }) });
    const pool = data.segments.filter((s) => !s.unchecked && (!kind || kindOf(s) === kind));
    const last = Math.max(...pool.map((s) => s.at || 0));
    const mine = pool.filter((s) => all || day(s.at) === day(last));
    if (!mine.length) return null;
    const first = Math.min(...mine.map((s) => s.at || last));
    const date = day(first) === day(last) ? short(last, true) : short(first) + ' to ' + short(last, true);
    const missed = new Map();
    let sum = 0;
    let words = 0;
    let perfect = 0;
    let seconds = 0;
    let mSum = 0;
    let mLines = 0;
    for (const seg of mine) {
      seconds += Math.max(0, seg.end - seg.start);
      if (seg.kind === 'meaning') {
        mSum += seg.score || 0;
        mLines++;
        words += tokenize(seg.ref).length;
        if (Math.round((seg.score || 0) * 100) === 100) perfect++;
        continue;
      }
      const r = align(tokenize(seg.typed), tokenize(seg.ref));
      sum += r.score;
      if (Math.round(r.score * 100) === 100) perfect++;
      for (const o of r.ops) {
        if (o.filler || !o.ref) continue;
        words++;
        const k = norm(o.ref);
        if (o.t !== 'eq' && k.length > 1) missed.set(k, (missed.get(k) || 0) + 1);
      }
    }
    return {
      videoId,
      title: document.title.replace(/^\(\d+\)\s*/, '').replace(/ - YouTube$/, ''),
      channel: document.querySelector('ytd-watch-metadata ytd-channel-name a')?.textContent.trim() || '',
      date,
      accuracy: mine.length > mLines ? Math.round((sum / (mine.length - mLines)) * 100) : null,
      meaning: mLines ? Math.round((mSum / mLines) * 100) : null,
      meaningLines: mLines,
      lines: mine.length,
      words,
      perfect,
      seconds,
      missed: [...missed.entries()]
        .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
        .slice(0, 6)
        .map(([w]) => w),
    };
  }

  let shareUrl = null;
  let shareSeq = 0;
  let shareAll = false;
  let shareKind = '';
  function refreshShare() {
    if (!ui.share.hidden) openShare(true);
  }
  async function openShare(quiet) {
    const seq = ++shareSeq;
    const kinds = new Set(data.segments.filter((s) => !s.unchecked).map(kindOf));
    if (!kinds.has(shareKind)) shareKind = '';
    const stats = sessionStats(shareAll, shareKind);
    if (!stats) {
      ui.share.hidden = true;
      return quiet === true ? undefined : flash('Nothing checked yet to share');
    }
    if (quiet !== true) flash('Building the card…');
    const canvas = await globalThis.LTShare.card(stats);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (seq !== shareSeq) return;
    if (shareUrl) URL.revokeObjectURL(shareUrl);
    shareUrl = URL.createObjectURL(blob);
    const name = 'listening-trainer-' + (shareAll ? 'total-' : '') + (shareKind ? shareKind + '-' : '') + new Date().toISOString().slice(0, 10) + '.png';
    const close = () => (ui.share.hidden = true);
    const scope = (all, text) =>
      el('button', {
        class: 'lt-link' + (shareAll === all ? ' lt-on' : ''),
        text,
        onclick: () => {
          shareAll = all;
          openShare(true);
        },
      });
    const pick = (kind, text) =>
      el('button', {
        class: 'lt-link' + (shareKind === kind ? ' lt-on' : ''),
        text,
        onclick: () => {
          shareKind = kind;
          openShare(true);
        },
      });
    ui.share.replaceChildren(
      el(
        'div',
        { class: 'lt-row' },
        scope(false, 'Last session'),
        scope(true, 'Whole video'),
        ...(kinds.size > 1
          ? [el('span', { class: 'lt-kind' }, pick('', 'Both'), pick('dictation', 'Dictation'), pick('meaning', 'Meaning'))]
          : [])
      ),
      el('img', { class: 'lt-card', src: shareUrl, alt: 'Session summary' }),
      el(
        'div',
        { class: 'lt-row' },
        el('a', { class: 'lt-btn lt-primary', href: shareUrl, download: name, text: 'Download' }),
        el('button', {
          class: 'lt-btn',
          text: 'Copy image',
          onclick: () =>
            navigator.clipboard
              .write([new ClipboardItem({ 'image/png': blob })])
              .then(() => flash('Image copied'))
              .catch(() => flash('Could not copy, use Download')),
        }),
        el('button', { class: 'lt-btn', text: 'Close', onclick: close })
      )
    );
    ui.share.hidden = false;
    renderStatus();
  }

  function renderStep() {
    ui.back.textContent = '−' + cfg.step + ' s';
    ui.back.title = 'Back ' + cfg.step + ' s (Ctrl+J)';
    ui.fwd.textContent = '+' + cfg.step + ' s';
    ui.fwd.title = 'Forward ' + cfg.step + ' s (Ctrl+L)';
  }

  function cfgChanged() {
    applyCfg();
    store.set('settings', cfg).catch(() => {});
    S.shown = cfg.shown;
    renderStep();
    renderMode();
    renderList();
  }

  function openSettings() {
    const num = (key, label, min, max, hint) => {
      const input = el('input', { type: 'number', min, max, step: 1, value: cfg[key] });
      input.addEventListener('change', () => {
        cfg[key] = Math.min(max, Math.max(min, Math.round(Number(input.value)) || DEFAULTS[key]));
        input.value = cfg[key];
        cfgChanged();
      });
      return el('label', { class: 'lt-field' }, el('span', { text: label }), input, el('small', { text: hint }));
    };
    const bool = (key, label, hint) => {
      const input = el('input', { type: 'checkbox' });
      input.checked = cfg[key];
      input.addEventListener('change', () => {
        cfg[key] = input.checked;
        cfgChanged();
      });
      return el('label', { class: 'lt-field lt-toggle' }, input, el('span', { text: label }), el('small', { text: hint }));
    };
    const fillers = el('textarea', { rows: 3, spellcheck: 'false' });
    fillers.value = cfg.fillers;
    fillers.addEventListener('change', () => {
      cfg.fillers = fillers.value.trim();
      cfgChanged();
    });
    const str = (key, label, hint, attrs = {}, after) => {
      const input = el('input', { type: 'text', spellcheck: 'false', autocomplete: 'off', ...attrs });
      input.value = cfg[key];
      input.addEventListener('change', () => {
        cfg[key] = input.value.trim();
        cfgChanged();
        if (after) after();
      });
      return el('label', { class: 'lt-field lt-wide' }, el('span', { text: label }), input, el('small', { text: hint }));
    };
    const reopen = () => {
      const top = ui.settings.scrollTop;
      openSettings();
      ui.settings.scrollTop = top;
    };
    if (!PROVIDERS[cfg.aiProvider]) cfg.aiProvider = 'custom';
    const provider = el('select', {}, ...Object.entries(PROVIDERS).map(([value, [text]]) => el('option', { value, text })));
    provider.value = cfg.aiProvider;
    provider.addEventListener('change', () => {
      cfg.aiProvider = provider.value;
      cfg.aiBase = PROVIDERS[provider.value][1];
      cfg.aiModel = '';
      cfgChanged();
      reopen();
    });
    const keyInput = el('input', { type: 'password', spellcheck: 'false', autocomplete: 'off' });
    keyInput.value = aiKey();
    keyInput.addEventListener('change', () => {
      cfg.aiKeys = { ...cfg.aiKeys, [cfg.aiProvider]: keyInput.value.trim() };
      cfgChanged();
      reopen();
    });
    const custom = cfg.aiProvider === 'custom';
    const local = cfg.aiProvider === 'ollama';
    const modelHint = el('small', { text: 'Loading the models…' });
    const modelBox = el('label', { class: 'lt-field lt-wide' }, el('span', { text: 'Model' }), modelHint);
    const seq = (openSettings.seq = (openSettings.seq || 0) + 1);
    askModels().then((r) => {
      if (seq !== openSettings.seq) return;
      let input;
      if (r.ok) {
        const list = r.models.includes(cfg.aiModel) || !cfg.aiModel ? r.models : [cfg.aiModel, ...r.models];
        input = el('select', {}, el('option', { value: '', text: 'Choose a model…' }), ...list.map((m) => el('option', { value: m, text: m })));
        modelHint.textContent = 'A small, fast one is enough.';
      } else {
        input = el('input', { type: 'text', spellcheck: 'false', autocomplete: 'off', placeholder: 'Model name' });
        modelHint.textContent = r.error + '. You can also type the model name.';
      }
      input.value = cfg.aiModel;
      input.addEventListener('change', () => {
        cfg.aiModel = input.value.trim();
        cfgChanged();
      });
      modelBox.insertBefore(input, modelHint);
    });
    const names = Object.values(LANGS).sort();
    if (!names.includes(cfg.aiLang)) names.unshift(cfg.aiLang);
    const lang = el('select', {}, ...names.map((n) => el('option', { value: n, text: n })));
    lang.value = cfg.aiLang;
    lang.addEventListener('change', () => {
      cfg.aiLang = lang.value;
      cfgChanged();
    });
    const testOut = el('small', {});
    const test = el('button', {
      class: 'lt-btn',
      text: 'Test',
      onclick: async () => {
        testOut.textContent = 'Asking…';
        const r = await askAI({ before: '', excerpt: 'what is happening out there in the world', after: '', answer: 'qué está pasando ahí fuera' });
        testOut.textContent = r.ok ? 'It works: ' + r.score + '%. ' + r.note : r.error;
      },
    });
    ui.settings.replaceChildren(
      el('strong', { text: 'Settings' }),
      num('chunk', 'Chunk length (seconds)', 3, 20, 'The video stops around here, at a gap between two words.'),
      num('step', 'Skip step (seconds)', 1, 15, 'For the back and forward buttons and Ctrl+J / Ctrl+L.'),
      num('shown', 'Chunks shown in the list', 3, 50, 'Older ones stay behind "Show earlier chunks".'),
      bool('autoplay', 'Keep playing after saving', 'Start the next chunk right after you save a line.'),
      bool('repeats', 'Ignore repeated words', '"we we are", "I think I think": shown in blue, not counted.'),
      bool('contractions', 'Accept contractions and informal forms', "we're = we are, wanna = want to, gonna = going to."),
      el(
        'label',
        { class: 'lt-field' },
        el('span', { text: 'Filler words' }),
        fillers,
        el('small', { text: 'Separated by commas. Shown in blue and left out of the score.' })
      ),
      el('strong', { text: 'Meaning mode (AI)' }),
      el('small', {
        class: 'lt-muted',
        text: 'Write what you understood in your own language and an AI checks the meaning. It uses your own API key: the chunk, a bit of the captions around it and your answer are sent to the provider you choose, and you pay for the usage. The key is stored in this browser only.',
      }),
      el('label', { class: 'lt-field' }, el('span', { text: 'Provider' }), provider),
      ...(custom ? [str('aiBase', 'Base URL', 'Without /chat/completions. It must accept requests from browser extensions.', {}, reopen)] : []),
      ...(local ? [] : [el('label', { class: 'lt-field lt-wide' }, el('span', { text: 'API key' }), keyInput, el('small', { text: 'The models are loaded once the key is in.' }))]),
      modelBox,
      el('label', { class: 'lt-field' }, el('span', { text: 'Your language' }), lang, el('small', { text: 'The language you answer in and the AI explains in.' })),
      el('div', { class: 'lt-field' }, test, testOut),
      el(
        'div',
        { class: 'lt-row' },
        el('button', {
          class: 'lt-btn',
          text: 'Reset to defaults',
          onclick: () => {
            for (const k in DEFAULTS) if (!AI_KEYS.includes(k)) cfg[k] = DEFAULTS[k];
            cfgChanged();
            openSettings();
          },
        }),
        el('button', { class: 'lt-btn lt-primary', text: 'Done', onclick: () => (ui.settings.hidden = true) })
      )
    );
    ui.settings.hidden = false;
  }

  let flashTimer = null;
  function flash(msg) {
    ui.status.textContent = msg;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(renderStatus, 2500);
  }

  // ---------- UI ----------
  function buildUI() {
    const u = {};
    u.status = el('span', {
      class: 'lt-muted',
      onclick: () => capState === 'none' && capWhy !== 'no track' && requestCaptions(),
    });
    u.segLabel = el('span', { class: 'lt-seg' });
    const setKind = (kind) => {
      if (S.mode !== 'listen') return flash('Finish this chunk first');
      cfg.kind = kind;
      cfgChanged();
      if (kind === 'meaning' && !aiReady()) {
        openSettings();
        flash('Set up the AI first');
      }
    };
    u.kindD = el('button', { class: 'lt-link', text: 'Dictation', title: 'Type what you hear, word by word', onclick: () => setKind('dictation') });
    u.kindM = el('button', { class: 'lt-link', text: 'Meaning', title: 'Write what it means in your language, checked by AI', onclick: () => setKind('meaning') });
    u.resume = el('button', {
      class: 'lt-link',
      hidden: '',
      onclick: () => {
        const last = data.segments[data.segments.length - 1];
        const v = video();
        if (!last || !v) return;
        Object.assign(S, { segStart: last.end, maxT: last.end, nextIdx: null });
        v.currentTime = last.end;
        v.play();
        u.input.focus();
      },
    });
    u.checkBox = el('div', { class: 'lt-check' });
    u.input = el('textarea', { class: 'lt-input', rows: '4', spellcheck: 'false', placeholder: 'Type what you hear…' });
    u.playBtn = el('button', { class: 'lt-btn', text: '▶', title: 'Play / pause (Tab)', onclick: togglePlay });
    u.mainBtn = el('button', {
      class: 'lt-btn lt-primary',
      onclick: () => (S.mode === 'listen' ? check() : S.mode === 'check' ? accept() : stopReview()),
    });
    u.hint = el('div', { class: 'lt-muted lt-hint' });
    u.count = el('span', { class: 'lt-muted' });
    u.reviewBtn = el('button', {
      class: 'lt-link',
      onclick: () => {
        if (S.mode === 'review') {
          video()?.pause();
          stopReview();
        } else startReview(0);
      },
    });
    u.list = el('div', { class: 'lt-list' });
    u.others = el('div', {});
    const diffToggle = el('button', {
      class: 'lt-link',
      text: 'Show clean',
      title: 'Switch between the corrected text and the clean text',
      onclick: () => {
        S.showDiff = !S.showDiff;
        diffToggle.textContent = S.showDiff ? 'Show clean' : 'Show corrections';
        renderList();
      },
    });
    const copyBtn = el('button', {
      class: 'lt-link',
      text: 'Copy',
      onclick: () =>
        navigator.clipboard.writeText(data.segments.map((s) => s.ref).join('\n')).then(() => flash('Text copied')),
    });
    const shareBtn = el('button', { class: 'lt-link', text: 'Share', title: 'Session summary as an image', onclick: openShare });
    u.share = el('div', { class: 'lt-share', hidden: '' });
    u.settings = el('div', { class: 'lt-share lt-settings', hidden: '' });
    u.back = el('button', { class: 'lt-btn', onclick: () => nudge(-cfg.step) });
    u.fwd = el('button', { class: 'lt-btn', onclick: () => nudge(cfg.step) });
    const details = el('details', { class: 'lt-others' }, el('summary', { text: 'Other videos' }), u.others);
    details.addEventListener('toggle', () => details.open && renderOthers());

    u.root = el(
      'div',
      { id: 'lt-root' },
      el(
        'div',
        { class: 'lt-head' },
        el('strong', { text: 'Listening' }),
        u.status,
        el('button', { class: 'lt-del lt-close lt-gear', text: '⚙', title: 'Settings', onclick: openSettings }),
        el('button', { class: 'lt-del lt-close', text: '×', title: 'Close', onclick: closePanel })
      ),
      el(
        'div',
        { class: 'lt-current' },
        el('div', { class: 'lt-row' }, u.segLabel, u.resume, el('span', { class: 'lt-kind' }, u.kindD, u.kindM)),
        u.checkBox,
        u.input,
        el(
          'div',
          { class: 'lt-row' },
          u.back,
          u.playBtn,
          u.fwd,
          el('button', { class: 'lt-btn', text: '↺ Chunk', title: 'Replay the chunk (Shift+Tab)', onclick: replaySeg }),
          u.mainBtn
        ),
        u.hint
      ),
      el('div', { class: 'lt-row lt-listhead' }, u.count, diffToggle, copyBtn, shareBtn, u.reviewBtn),
      u.list,
      details,
      u.share,
      u.settings
    );

    u.root.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (!u.settings.hidden) {
        if (e.key === 'Escape') u.settings.hidden = true;
        return;
      }
      if (e.key === 'Escape' && !u.share.hidden) {
        e.preventDefault();
        u.share.hidden = true;
        return;
      }
      if (e.target.isContentEditable) {
        if (e.key === 'Enter' || e.key === 'Escape') {
          e.preventDefault();
          e.target.blur();
          u.input.focus();
        }
        return;
      }
      const ctrl = e.ctrlKey && !e.metaKey && !e.altKey;
      let hit = true;
      if (e.key === 'Tab') e.shiftKey ? replaySeg() : togglePlay();
      else if (ctrl && e.code === 'KeyK') togglePlay();
      else if (ctrl && e.code === 'KeyJ') nudge(-cfg.step);
      else if (ctrl && e.code === 'KeyL') nudge(cfg.step);
      else if (e.key === 'Enter' && !e.shiftKey) {
        if (S.mode === 'listen') check();
        else if (S.mode === 'check') accept();
      } else if (e.key === 'Escape') {
        if (S.mode === 'check') backToEdit();
        else if (S.mode === 'review') {
          video()?.pause();
          stopReview();
        }
      } else hit = false;
      if (hit) e.preventDefault();
    });
    for (const type of ['keyup', 'keypress']) u.root.addEventListener(type, (e) => e.stopPropagation());
    u.root.addEventListener('click', (e) => {
      if (e.target.closest('button') && !e.target.closest('.lt-list, .lt-settings') && u.settings.hidden) u.input.focus();
    });
    return u;
  }

  function openPanel() {
    if (open || !videoId) return;
    open = true;
    if (!ui) {
      ui = buildUI();
      renderStep();
      html.append(ui.root);
    }
    ui.root.hidden = false;
    html.classList.add('lt-open');
    window.dispatchEvent(new Event('resize'));
    resetSeg();
    S.shown = cfg.shown;
    setBlind(true);
    requestCaptions();
    renderMode();
    renderList();
    timer = setInterval(tick, 50);
  }

  function closePanel() {
    if (!open) return;
    open = false;
    clearInterval(timer);
    ui.root.hidden = true;
    html.classList.remove('lt-open');
    setBlind(false);
    window.dispatchEvent(new Event('resize'));
    window.postMessage({ source: 'lt-content', cmd: 'release' }, location.origin);
  }

  function onNavigate() {
    const id = location.pathname === '/watch' ? new URLSearchParams(location.search).get('v') : null;
    if (id === videoId) return;
    videoId = id;
    words = [];
    capState = 'idle';
    data = { segments: [] };
    S.shown = cfg.shown;
    resetSeg();
    if (!id) return closePanel();
    store
      .get('lt:' + id)
      .catch(() => null)
      .then((d) => {
        if (videoId !== id) return;
        data = d || { segments: [] };
        if (open) {
          ui.input.value = '';
          requestCaptions();
          renderMode();
          renderList();
          refreshShare();
        }
      });
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.cmd === 'toggle') open ? closePanel() : openPanel();
  });
  store
    .get('settings')
    .catch(() => null)
    .then((d) => {
      for (const k in DEFAULTS) if (d && d[k] != null && typeof d[k] === typeof DEFAULTS[k]) cfg[k] = d[k];
      applyCfg();
      if (!open) return;
      S.shown = cfg.shown;
      renderStep();
      renderMode();
      renderList();
    });
  document.addEventListener('yt-navigate-finish', onNavigate);
  onNavigate();
})();
