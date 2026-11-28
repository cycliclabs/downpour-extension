// Runs on every web page (and its frames). Two jobs:
//  1. Measure ACTIVE time on this site and report it to the background worker.
//  2. If this page is one you connected as Downpour, hand it the live data (the bridge).
//
// "Active" means all of these:
//   - the tab is visible (not a background tab, not a minimised/covered window), and
//   - either something is really playing (a video you can see, or audible audio),
//     or you are in the window and touched it (mouse, keys, scroll, touch) in the last IDLE_MS.
// Frames (an embedded YouTube player, say) only count while their media is playing; the page itself counts interaction.
(() => {
  if (!chrome?.runtime?.id) return;

  const IDLE_MS = 30 * 1000;      // no interaction for this long = not active (unless media is playing)
  const TICK_MS = 1000;
  const FLUSH_MS = 5 * 1000;      // how often measured time is sent to the background worker
  const BRIDGE_BEAT_MS = 15 * 1000;
  const HOUR = 60 * 60 * 1000;
  const KEEP_MS = 400 * 24 * HOUR;

  const isTop = window === window.top;
  const host = location.hostname.toLowerCase().replace(/^(www|m)\./, "");
  if (!host) return;
  let allowedOrigins = null;      // null until storage has been read
  let lastInteraction = Date.now();
  let pending = 0;
  let lastTick = Date.now();
  let lastFlush = Date.now();
  let timer = null;
  let beat = null;

  const isDownpour = () => isTop && Array.isArray(allowedOrigins) && allowedOrigins.includes(location.origin);

  // ---- activity detection ---------------------------------------------------------------
  const touch = () => { lastInteraction = Date.now(); };
  ["pointerdown", "pointermove", "keydown", "wheel", "scroll", "touchstart", "click"].forEach(name =>
    window.addEventListener(name, touch, { capture: true, passive: true }));

  // A video counts when it is really playing, big enough and on screen, and not a short muted background loop.
  // Audio elements count only when audible.
  const mediaPlaying = () => {
    for (const media of document.querySelectorAll("video, audio")) {
      if (media.paused || media.ended || media.readyState < 3 || media.playbackRate === 0) continue;
      const audible = !media.muted && media.volume > 0;
      if (media.tagName === "AUDIO") { if (audible) return true; continue; }
      const long = !Number.isFinite(media.duration) || media.duration > 45;
      if (media.loop && !long) continue;
      if (!audible && !long) continue;
      const box = media.getBoundingClientRect();
      if (box.width < 160 || box.height < 90) continue;
      const w = Math.max(0, Math.min(box.right, innerWidth) - Math.max(box.left, 0));
      const h = Math.max(0, Math.min(box.bottom, innerHeight) - Math.max(box.top, 0));
      if (w * h < box.width * box.height * 0.25) continue;
      return true;
    }
    return false;
  };

  const active = () => {
    if (document.visibilityState !== "visible") return false;
    if (mediaPlaying()) return true;
    return isTop && document.hasFocus() && Date.now() - lastInteraction < IDLE_MS;
  };

  // ---- reporting --------------------------------------------------------------------------
  const stop = () => { clearInterval(timer); clearInterval(beat); };

  const flush = () => {
    if (!pending) return;
    const ms = pending;
    pending = 0;
    lastFlush = Date.now();
    try { chrome.runtime.sendMessage({ type: "add", host, ms }, () => void chrome.runtime.lastError); }
    catch { stop(); }    // the extension was reloaded or removed: this old script is done
  };

  timer = setInterval(() => {
    if (!chrome?.runtime?.id) return stop();
    const now = Date.now();
    const elapsed = Math.min(now - lastTick, 2.5 * TICK_MS);   // a sleeping laptop must not count
    lastTick = now;
    if (allowedOrigins && !isDownpour() && active()) pending += elapsed;
    if (pending && now - lastFlush >= FLUSH_MS) flush();
  }, TICK_MS);

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush();
    else { touch(); lastTick = Date.now(); }
  });
  window.addEventListener("pagehide", flush);

  // ---- bridge to the Downpour page (top frame only) ---------------------------------------------
  // Only origins you connected from the popup ever receive data, and only via postMessage to that same origin.
  // The page says how far back it needs ("since"), so each message only carries recent hourly buckets.
  // Storage keeps one key per local day ("d:<day start>"); they are put back together here in the format the page expects.
  const dayStartOf = time => { const date = new Date(time); return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime(); };
  let since = null;
  let postTimer = null;
  const post = async () => {
    if (since === null || !isDownpour() || !chrome?.runtime?.id) return;
    const from = Math.max(since, Date.now() - KEEP_MS);
    const keys = [];
    for (let day = dayStartOf(from); day <= Date.now(); day = dayStartOf(day + 25 * HOUR)) keys.push(`d:${day}`);
    const stored = await chrome.storage.local.get([...keys, "paused"]);
    const recent = {};
    keys.forEach(key => {
      Object.entries(stored[key] || {}).forEach(([hour, sites]) => { if (Number(hour) >= from) recent[hour] = sites; });
    });
    window.postMessage({ source: "downpour-ext", type: "snapshot", data: { version: 2, hours: recent, paused: stored.paused === true, sentAt: Date.now() } }, location.origin);
  };
  const schedulePost = () => { clearTimeout(postTimer); postTimer = setTimeout(post, 800); };

  if (isTop) {
    window.addEventListener("message", event => {
      if (event.source !== window || event.origin !== location.origin || event.data?.source !== "downpour-app") return;
      since = Number.isFinite(event.data.since) ? event.data.since : 0;
      post();
    });
    beat = setInterval(post, BRIDGE_BEAT_MS);
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.allowedOrigins) allowedOrigins = changes.allowedOrigins.newValue || [];
    else if (isDownpour() && Object.keys(changes).some(key => key === "paused" || key.startsWith("d:"))) schedulePost();
  });

  chrome.storage.local.get("allowedOrigins").then(({ allowedOrigins: stored }) => {
    allowedOrigins = Array.isArray(stored) ? stored : [];
    lastTick = Date.now();
  });
})();
