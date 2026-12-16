// Runs in the page world: captures the caption files the YouTube player downloads.
(() => {
  if (window.__ltInject) return;
  window.__ltInject = true;

  const cache = [];
  let pending = null;
  let ccWasOn = null;

  const post = (msg) => window.postMessage({ source: 'lt-inject', ...msg }, location.origin);

  function deliver(rec) {
    if (!pending || rec.videoId !== pending.videoId) return;
    if (rec.lang !== pending.track.languageCode || rec.kind !== (pending.track.kind || '')) return;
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
      else post({ type: 'none', videoId });
      return;
    }
    const tracks = pr.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
    const cands = tracks.filter((t) => (t.languageCode || '').startsWith(lang));
    const track = cands.find((t) => t.kind !== 'asr') || cands[0];
    if (!track) {
      post({ type: 'none', videoId });
      return;
    }
    if (pending) clearTimeout(pending.timer);
    pending = { videoId, track, timer: null };

    const hit = cache.find(
      (r) => r.videoId === videoId && r.lang === track.languageCode && r.kind === (track.kind || '')
    );
    if (ccWasOn === null) ccWasOn = ccIsOn();
    try {
      if (!ccIsOn()) ccButton()?.click();
      player.setOption('captions', 'track', { languageCode: track.languageCode, kind: track.kind });
    } catch {}
    if (hit) {
      deliver(hit);
      return;
    }
    setTimeout(() => {
      if (!pending || pending.videoId !== videoId || !ccIsOn()) return;
      ccButton()?.click();
      setTimeout(() => !ccIsOn() && ccButton()?.click(), 300);
    }, 1500);
    pending.timer = setTimeout(async () => {
      if (!pending || pending.videoId !== videoId) return;
      try {
        const r = await origFetch(track.baseUrl + '&fmt=json3', { credentials: 'include' });
        handle(track.baseUrl, await r.text());
      } catch {}
      if (pending && pending.videoId === videoId) {
        pending = null;
        post({ type: 'none', videoId });
      }
    }, 4000);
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
