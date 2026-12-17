// Runs in the page world: captures the caption files the YouTube player downloads.
(() => {
  if (window.__ltInject) return;
  window.__ltInject = true;

  const cache = [];
  let pending = null;
  let ccWasOn = null;

  const post = (msg) => window.postMessage({ source: 'lt-inject', ...msg }, location.origin);

  function deliver(rec, loose) {
    if (!pending || rec.videoId !== pending.videoId) return;
    const exact = rec.lang === pending.track.languageCode && rec.kind === (pending.track.kind || '');
    if (!exact && !(loose && rec.lang.startsWith(pending.lang))) return;
    clearTimeout(pending.timer);
    pending = null;
    post({ type: 'captions', videoId: rec.videoId, lang: rec.lang, kind: rec.kind, events: rec.events });
  }

  function handle(url, body) {
    try {
      const u = new URL(url, location.origin);
      if (u.searchParams.get('tlang')) return;
      const json = typeof body === 'string' ? JSON.parse(body) : body;
      if (!json || !Array.isArray(json.events)) return;
      const rec = {
        videoId: u.searchParams.get('v'),
        lang: u.searchParams.get('lang') || '',
        kind: u.searchParams.get('kind') || '',
        events: json.events,
      };
      cache.push(rec);
      if (cache.length > 12) cache.shift();
      deliver(rec);
    } catch {}
  }

  const isTimedText = (url) => typeof url === 'string' && url.includes('/api/timedtext');

  const xhrOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__ltUrl = String(url);
    return xhrOpen.apply(this, arguments);
  };
  const xhrSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function () {
    if (isTimedText(this.__ltUrl)) {
      this.addEventListener('load', () => {
        let body = null;
        try {
          body = this.responseType === '' || this.responseType === 'text' ? this.responseText : this.response;
        } catch {}
        handle(this.__ltUrl, body);
      });
    }
    return xhrSend.apply(this, arguments);
  };

  const origFetch = window.fetch;
  window.fetch = function (input) {
    const url = typeof input === 'string' ? input : input && input.url;
    const res = origFetch.apply(this, arguments);
    if (isTimedText(url)) {
      res.then((r) => r.clone().text()).then((t) => handle(url, t)).catch(() => {});
    }
    return res;
  };

  const ccButton = () => document.querySelector('.ytp-subtitles-button');
  const ccIsOn = () => ccButton()?.getAttribute('aria-pressed') === 'true';

  function want(videoId, lang, attempt = 0) {
    const player = document.getElementById('movie_player');
    const pr = player?.getPlayerResponse?.();
    if (!pr || pr.videoDetails?.videoId !== videoId) {
      if (attempt < 40) setTimeout(() => want(videoId, lang, attempt + 1), 250);
      else post({ type: 'none', videoId, why: 'player not ready' });
      return;
    }
    const tracks = pr.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
    const cands = tracks.filter((t) => (t.languageCode || '').startsWith(lang));
    const track = cands.find((t) => t.kind !== 'asr') || cands[0];
    if (!track) {
      post({ type: 'none', videoId, why: 'no track' });
      return;
    }
    if (pending) clearTimeout(pending.timer);
    pending = { videoId, lang, track, timer: null };
    const mine = () => pending && pending.videoId === videoId && pending.track === track;
    const pick = () => {
      try {
        player.setOption('captions', 'track', { languageCode: track.languageCode, kind: track.kind });
      } catch {}
    };

    const hit = cache.find(
      (r) => r.videoId === videoId && r.lang === track.languageCode && r.kind === (track.kind || '')
    );
    if (ccWasOn === null) ccWasOn = ccIsOn();
    if (!ccIsOn()) ccButton()?.click();
    pick();
    if (hit) {
      deliver(hit);
      return;
    }
    setTimeout(() => mine() && pick(), 700);
    setTimeout(() => {
      if (!mine()) return;
      if (ccIsOn()) ccButton()?.click();
      setTimeout(() => {
        if (!mine()) return;
        if (!ccIsOn()) ccButton()?.click();
        pick();
        setTimeout(() => mine() && pick(), 700);
      }, 300);
    }, 1800);
    pending.timer = setTimeout(async () => {
      if (!mine()) return;
      const near = cache.filter((r) => r.videoId === videoId && r.lang.startsWith(lang));
      const alt = near.find((r) => r.kind !== 'asr') || near[0];
      if (alt) return deliver(alt, true);
      try {
        const r = await origFetch(track.baseUrl + '&fmt=json3', { credentials: 'include' });
        handle(track.baseUrl, await r.text());
      } catch {}
      if (mine()) {
        pending = null;
        const cc = ccButton() ? (ccIsOn() ? 'on' : 'off') : 'missing';
        const seen = cache.filter((r) => r.videoId === videoId).map((r) => r.lang + (r.kind ? '.' + r.kind : ''));
        post({ type: 'none', videoId, why: 'not captured, cc ' + cc + ', seen ' + (seen.join(' ') || 'nothing') });
      }
    }, 5000);
  }

  function release() {
    if (pending) clearTimeout(pending.timer);
    pending = null;
    if (ccWasOn === false && ccIsOn()) ccButton()?.click();
    ccWasOn = null;
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.source !== 'lt-content') return;
    if (e.data.cmd === 'captions') want(e.data.videoId, e.data.lang);
    if (e.data.cmd === 'release') release();
  });
})();
