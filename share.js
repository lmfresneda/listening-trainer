// Draws the shareable session card on a canvas.
(() => {
  const W = 1080;
  const H = 1080;
  const P = 64;
  const FONT = 'Roboto, "Helvetica Neue", Arial, sans-serif';
  const MUTED = 'rgba(255,255,255,0.62)';

  const loadImage = (src) =>
    new Promise((resolve) => {
      const im = new Image();
      im.crossOrigin = 'anonymous';
      im.onload = () => resolve(im.naturalWidth > 200 ? im : null);
      im.onerror = () => resolve(null);
      im.src = src;
    });

  async function thumbnail(videoId) {
    for (const name of ['hq720', 'mqdefault']) {
      const im = await loadImage('https://i.ytimg.com/vi/' + videoId + '/' + name + '.jpg');
      if (im) return im;
    }
    return null;
  }

  function lines(ctx, text, maxW, maxLines) {
    const out = [];
    let cur = '';
    for (const word of text.split(/\s+/).filter(Boolean)) {
      const next = cur ? cur + ' ' + word : word;
      if (ctx.measureText(next).width <= maxW || !cur) {
        cur = next;
        continue;
      }
      out.push(cur);
      cur = word;
      if (out.length === maxLines) break;
    }
    if (out.length < maxLines && cur) out.push(cur);
    else if (cur) {
      let last = out[maxLines - 1] + '…';
      while (ctx.measureText(last).width > maxW && last.length > 2) last = last.slice(0, -2) + '…';
      out[maxLines - 1] = last;
    }
    return out;
  }

  const fmtTime = (secs) => {
    const s = Math.round(secs);
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  };

  function background(ctx) {
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#0b1026');
    g.addColorStop(0.55, '#1a1145');
    g.addColorStop(1, '#3b0f4f');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    for (const [x, y, r, color] of [
      [W - 80, 60, 520, 'rgba(255,70,140,0.28)'],
      [40, H - 120, 560, 'rgba(40,150,255,0.26)'],
    ]) {
      const glow = ctx.createRadialGradient(x, y, 0, x, y, r);
      glow.addColorStop(0, color);
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, W, H);
    }
  }

  function videoBlock(ctx, s, thumb) {
    const x = P;
    const y = 150;
    const w = W - P * 2;
    const h = 420;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 28);
    ctx.clip();
    if (thumb) {
      const scale = Math.max(w / thumb.naturalWidth, h / thumb.naturalHeight);
      const tw = thumb.naturalWidth * scale;
      const th = thumb.naturalHeight * scale;
      ctx.drawImage(thumb, x + (w - tw) / 2, y + (h - th) / 2, tw, th);
    } else {
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fillRect(x, y, w, h);
    }
    const shade = ctx.createLinearGradient(0, y + h * 0.3, 0, y + h);
    shade.addColorStop(0, 'rgba(0,0,0,0)');
    shade.addColorStop(1, 'rgba(0,0,0,0.88)');
    ctx.fillStyle = shade;
    ctx.fillRect(x, y, w, h);
    ctx.restore();

    ctx.fillStyle = '#fff';
    ctx.font = '700 40px ' + FONT;
    const title = lines(ctx, s.title || 'YouTube video', w - 72, 2);
    let ty = y + h - 36 - (title.length - 1) * 50;
    if (s.channel) {
      ctx.font = '500 24px ' + FONT;
      ctx.fillStyle = MUTED;
      ctx.fillText(s.channel.toUpperCase(), x + 36, ty - 52);
    }
    ctx.fillStyle = '#fff';
    ctx.font = '700 40px ' + FONT;
    for (const line of title) {
      ctx.fillText(line, x + 36, ty);
      ty += 50;
    }
  }

  function accuracy(ctx, s) {
    const g = ctx.createLinearGradient(P, 640, P + 420, 800);
    g.addColorStop(0, '#5dffb0');
    g.addColorStop(1, '#3ec8ff');
    ctx.fillStyle = g;
    ctx.font = '800 190px ' + FONT;
    const dictation = s.accuracy != null;
    ctx.fillText((dictation ? s.accuracy : s.meaning) + '%', P - 6, 790);
    ctx.fillStyle = MUTED;
    ctx.font = '500 30px ' + FONT;
    ctx.fillText(dictation ? 'accuracy typing what I heard' : 'of the meaning understood', P, 838);
    if (dictation && s.meaning != null) {
      ctx.fillStyle = '#fff';
      ctx.font = '600 26px ' + FONT;
      ctx.fillText('+ ' + s.meaning + '% of the meaning in ' + s.meaningLines + (s.meaningLines === 1 ? ' chunk' : ' chunks'), P, 874);
    }

    const tiles = [
      [String(s.lines), s.lines === 1 ? 'chunk' : 'chunks'],
      [String(s.words), 'words'],
      [fmtTime(s.seconds), 'of audio'],
      [String(s.perfect), 'perfect 🎉'],
    ];
    const tw = 216;
    const th = 104;
    const gap = 20;
    const x0 = W - P - tw * 2 - gap;
    tiles.forEach(([value, label], i) => {
      const x = x0 + (i % 2) * (tw + gap);
      const y = 618 + Math.floor(i / 2) * (th + gap);
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.beginPath();
      ctx.roundRect(x, y, tw, th, 20);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = '700 44px ' + FONT;
      ctx.fillText(value, x + 22, y + 54);
      ctx.fillStyle = MUTED;
      ctx.font = '500 22px ' + FONT;
      ctx.fillText(label, x + 22, y + 86);
    });
  }

  function missed(ctx, s) {
    ctx.fillStyle = MUTED;
    ctx.font = '500 24px ' + FONT;
    if (!s.missed.length) {
      ctx.fillStyle = '#fff';
      ctx.font = '600 30px ' + FONT;
      ctx.fillText('Not a single word missed 🎉', P, 935);
      return;
    }
    ctx.fillText('Words that tripped me up', P, 900);
    ctx.font = '600 28px ' + FONT;
    let x = P;
    for (const word of s.missed) {
      const w = ctx.measureText(word).width + 44;
      if (x + w > W - P) break;
      ctx.fillStyle = 'rgba(255,70,140,0.3)';
      ctx.beginPath();
      ctx.roundRect(x, 920, w, 54, 27);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.fillText(word, x + 22, 957);
      x += w + 14;
    }
  }

  async function card(s) {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    const thumb = await thumbnail(s.videoId);
    await document.fonts.load('700 40px Roboto').catch(() => {});
    background(ctx);

    ctx.fillStyle = '#fff';
    ctx.font = '700 36px ' + FONT;
    ctx.fillText('🎧  Listening Trainer', P, 104);
    ctx.fillStyle = MUTED;
    ctx.font = '500 26px ' + FONT;
    ctx.textAlign = 'right';
    ctx.fillText(s.date, W - P, 102);
    ctx.textAlign = 'left';

    videoBlock(ctx, s, thumb);
    accuracy(ctx, s);
    missed(ctx, s);

    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.font = '500 22px ' + FONT;
    ctx.fillText('English listening practice on YouTube', P, 1036);
    ctx.textAlign = 'right';
    ctx.fillText('github.com/lmfresneda/listening-trainer', W - P, 1036);
    ctx.textAlign = 'left';
    return canvas;
  }

  globalThis.LTShare = { card };
})();
