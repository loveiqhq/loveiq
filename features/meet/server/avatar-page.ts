/**
 * Jarvis's face on her camera (Eman, 18 Dec: "make faces when she listens, smiles, talks ... like a
 * human"). Runs in the Meet tab beside PAGE_SCRIPT, whose drawing loop hands each frame to
 * `__jmAvatar.draw` once the face has loaded (the orb tile stays as the fallback).
 *
 * Everything she shows was drawn ahead of time on the Mac Studio (scripts/jarvis-avatar/avatar.py)
 * and pushed into the page by the bot (meet-page.ts), never over the network. While she speaks, the bot sends one library frame per 40 ms of speech
 * (lipsync.ts) and her face is laid over the base picture on the audio's own clock. While she
 * listens, short clips play, each from and back to her rest pose: idle drift and blinks, a nod now
 * and then while someone talks, a smile at laughter, a look away while she thinks. Every switch
 * crossfades over 200 ms.
 *
 * She is labelled as AI the whole call: an "AI" badge top right and "AI assistant" with her name
 * along the bottom (EU AI Act Art. 50, applying since 2 Aug 2026, and Google's terms).
 *
 * Plain ES5-style text, like PAGE_SCRIPT.
 */
export const AVATAR_SCRIPT = `(function avatarMain() {
  if (window.__jmAvatar || window.top !== window || location.hostname !== 'meet.google.com') return;
  var A = { ok: false };
  window.__jmAvatar = A;
  var man = null, baseImg = null, maskImg = null, off = null, offg = null, fade = null, fadeg = null;
  var stored = {}, cache = {}, order = [], lastFace = null, speech = [];
  var clips = {}, clip = null, want = null, thought = false, shown = null, fadeAt = 0;
  var heardAt = 0, nextNod = 0;

  var bytes = function (b64) {
    var s = atob(b64), u = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    return u;
  };
  var url = function (b64, type) { return URL.createObjectURL(new Blob([bytes(b64)], { type: type })); };
  var img = function (u) {
    return new Promise(function (ok, no) { var i = new Image(); i.onload = function () { ok(i); }; i.onerror = no; i.src = u; });
  };
  // The bot pushes her files in once the page has loaded (meet-page.ts): nothing goes over the
  // network, and blob URLs are this page's own, so the canvas stays clean for captureStream.
  A.init = function (m, base, mask) {
    man = m; stored = {}; cache = {}; order = []; clips = {}; clip = null;
    return Promise.all([img(url(base, 'image/jpeg')), img(url(mask, 'image/png'))]).then(function (x) {
      baseImg = x[0]; maskImg = x[1];
      off = document.createElement('canvas'); off.width = man.region[2]; off.height = man.region[3]; offg = off.getContext('2d');
      fade = document.createElement('canvas'); fade.width = 1280; fade.height = 720; fadeg = fade.getContext('2d');
      A.ok = true;
    });
  };
  // a listening clip, whole in memory, so rewinding to her rest pose never waits
  A.clip = function (kind, b64) {
    var v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url(b64, 'video/mp4');
    (clips[kind] = clips[kind] || []).push(v);
  };
  // library frames' faces, sent with the speech that needs them, each once
  A.faces = function (map) {
    Object.keys(map).forEach(function (k) { stored[k] = new Blob([bytes(map[k])], { type: 'image/jpeg' }); });
  };

  // One library frame's face, decoded on demand and kept for a while (null until decoded).
  var faceAt = function (i) {
    var c = cache[i];
    if (c) return c === 1 ? null : c;
    if (!stored[i]) return null;
    cache[i] = 1;
    createImageBitmap(stored[i]).then(function (b) {
      cache[i] = b; order.push(i);
      // forget the oldest; never close() them: the last face shown may still be one of them
      while (order.length > 120) delete cache[order.shift()];
    }, function () { delete cache[i]; });
    return null;
  };

  // Speech: frames for audio that starts at \`at\` on the AudioContext \`ctx\`, one per 40 ms.
  A.speak = function (at, frames, ctx) {
    if (!A.ok || !frames || !frames.length) return;
    speech.push({ at: at, frames: frames, ctx: ctx });
    frames.forEach(faceAt);
  };
  A.hush = function () { speech = []; };
  var speaking = function () {
    for (var k = 0; k < speech.length; k++) {
      var s = speech[k], i = Math.floor((s.ctx.currentTime - s.at) * man.fps);
      if (i >= 0 && i < s.frames.length) return s.frames[i];
    }
    speech = speech.filter(function (s) { return s.ctx.currentTime < s.at + s.frames.length / man.fps; });
    return -1;
  };

  // Someone else is talking (live captions; Meet captions her own speech as "You"): a nod every
  // 6 to 12 seconds of their talk, now and then a smile instead, and a smile when they laugh.
  A.heard = function (blocks) {
    var last = blocks[blocks.length - 1];
    if (!last || /^you$/i.test(last.speaker)) return;
    var t = Date.now();
    if (t - heardAt > 4000) nextNod = t + 2500 + Math.random() * 3000;
    heardAt = t;
    if (/\\b(haha|hahaha|ha ha|lol)\\b/i.test(last.text)) want = 'smile';
    else if (t >= nextNod) { want = Math.random() < 0.2 ? 'smile' : 'nod'; nextNod = t + 6000 + Math.random() * 6000; }
  };

  var pick = function (kind) {
    var list = clips[kind] && clips[kind].length ? clips[kind] : clips.idle;
    if (!list || !list.length) return null;
    var v = list[Math.floor(Math.random() * list.length)];
    if (list.length > 1 && v === clip) v = list[(list.indexOf(v) + 1) % list.length];
    return v;
  };
  // A clip plays to its end, her rest pose, before the next one starts; thinking starts at once.
  var listening = function (state) {
    if (state !== 'thinking') thought = false;
    var think = state === 'thinking' && !thought;
    var done = !clip || clip.ended || (clip.duration > 0 && clip.currentTime >= clip.duration - 0.03);
    if (done || think) {
      if (clip) clip.pause();
      var kind = think ? 'think' : want || 'idle';
      if (think) thought = true;
      if (kind === want) want = null;
      clip = pick(kind);
      if (clip) { clip.currentTime = 0; var p = clip.play(); if (p && p.catch) p.catch(function () {}); }
    }
    return clip;
  };

  var masked = function (g, b) {
    var r = man.region;
    offg.globalCompositeOperation = 'copy'; offg.drawImage(b, 0, 0);
    offg.globalCompositeOperation = 'destination-in'; offg.drawImage(maskImg, 0, 0);
    offg.globalCompositeOperation = 'source-over';
    g.drawImage(off, r[0], r[1]);
  };
  var box = function (g, x, y, w, h, r, fill) { g.beginPath(); g.roundRect(x, y, w, h, r); g.fillStyle = fill; g.fill(); };
  var wrap = function (g, text, width) {
    var out = [], line = '';
    String(text).split(/\\s+/).forEach(function (w) {
      var t = line ? line + ' ' + w : w;
      if (g.measureText(t).width > width && line) { out.push(line); line = w; } else line = t;
    });
    if (line) out.push(line);
    return out;
  };
  // One label, top left: Meet covers the top right with its tile menu and crops the bottom when
  // captions are on, so this is the corner that stays in view.
  var labels = function (g, state) {
    var name = String(window.__jmName || 'Jarvis').replace(/\\s*\\(ai\\)\\s*$/i, '');
    var text = name + ' \\u00b7 AI assistant' + (state === 'paused' ? ' \\u00b7 paused' : '');
    g.textBaseline = 'middle'; g.textAlign = 'left';
    g.font = '600 26px Helvetica, Arial, sans-serif';
    var w = g.measureText(text).width;
    box(g, 24, 22, w + 96, 50, 12, 'rgba(15,12,28,0.74)');
    box(g, 32, 30, 50, 34, 8, '#ffffff');
    g.fillStyle = '#15111f'; g.font = '800 22px Helvetica, Arial, sans-serif'; g.fillText('AI', 41, 48);
    g.fillStyle = '#ffffff'; g.font = '600 26px Helvetica, Arial, sans-serif'; g.fillText(text, 94, 48);
    g.textBaseline = 'alphabetic';
  };
  var panel = function (g, card) {
    var x = 1280 - 500, y = 80, w = 470, lines = [];
    g.font = '400 22px Helvetica, Arial, sans-serif';
    card.lines.forEach(function (l) { wrap(g, l, w - 40).slice(0, 3).forEach(function (s) { lines.push(s); }); });
    box(g, x, y, w, 74 + lines.length * 32, 14, 'rgba(15,12,28,0.8)');
    g.textAlign = 'left'; g.fillStyle = '#ffffff'; g.font = '600 26px Helvetica, Arial, sans-serif';
    g.fillText(card.title, x + 20, y + 42);
    g.font = '400 22px Helvetica, Arial, sans-serif'; g.fillStyle = '#e6e2f0';
    lines.forEach(function (s, i) { g.fillText(s, x + 20, y + 80 + i * 32); });
  };

  // Called by PAGE_SCRIPT's drawing loop; true when she drew the whole frame.
  A.draw = function (g, state, card) {
    if (!A.ok) return false;
    var f = speaking(), now = Date.now();
    var src = f >= 0 ? 'speech' : listening(state);
    if (src !== shown) { fadeg.drawImage(g.canvas, 0, 0); fadeAt = now; shown = src; }
    if (f >= 0) {
      if (clip) { clip.pause(); clip = null; }
      g.drawImage(baseImg, 0, 0, 1280, 720);
      var b = faceAt(f) || lastFace;
      if (b) { try { masked(g, b); lastFace = b; } catch (e) { lastFace = null; } }
    } else if (src && src.readyState >= 2) g.drawImage(src, 0, 0, 1280, 720);
    else g.drawImage(baseImg, 0, 0, 1280, 720);
    if (now - fadeAt < 200) { g.globalAlpha = 1 - (now - fadeAt) / 200; g.drawImage(fade, 0, 0); g.globalAlpha = 1; }
    if (state === 'paused') { g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(0, 0, 1280, 720); }
    labels(g, state);
    if (card) panel(g, card);
    return true;
  };
})();`;
