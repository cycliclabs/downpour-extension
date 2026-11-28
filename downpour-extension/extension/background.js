// Collects the time reported by pages into chrome.storage.local, one key per local day:
//   "d:<epoch ms of the local day start>": { "<epoch ms of the hour start>": { "youtube.com": [activeMs, firstActiveEpochMs], ... } }
// Hourly buckets let Downpour place the time on its timeline and hourly charts; one key per day keeps every write small
// (rewriting a year of history every few seconds would not scale).
// Only hostnames and durations are stored, never URLs or page content.

const HOUR = 60 * 60 * 1000;
const DAY_KEY = "d:";
const KEEP_MS = 400 * 24 * HOUR;
const MAX_REPORT_MS = 30 * 1000;       // one report covers ~5s; anything much bigger is not trusted
const CREDIT_WINDOW_MS = 2 * 60 * 1000;

let locked = false;                    // screen locked: nothing counts, even if a video is "playing"
chrome.idle.setDetectionInterval(60);
chrome.idle.onStateChanged.addListener(state => { locked = state === "locked"; });
chrome.idle.queryState(60, state => { locked = state === "locked"; });

let queue = Promise.resolve();         // reads and writes happen one at a time so tabs never overwrite each other
const enqueue = job => (queue = queue.then(job, job));

const hourStartOf = time => {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours()).getTime();
};
const dayStartOf = time => {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
};

// ---- housekeeping ----------------------------------------------------------------------------
// Older versions kept everything in a single "hours" object: move it into day keys once.
async function migrate() {
  const { hours } = await chrome.storage.local.get("hours");
  if (!hours || typeof hours !== "object") return;
  const byDay = {};
  Object.entries(hours).forEach(([hour, sites]) => { (byDay[DAY_KEY + dayStartOf(Number(hour))] ||= {})[hour] = sites; });
  const existing = await chrome.storage.local.get(Object.keys(byDay));
  Object.entries(byDay).forEach(([key, day]) => {
    const current = existing[key] || {};
    Object.entries(day).forEach(([hour, sites]) => {
      const bucket = (current[hour] ||= {});
      Object.entries(sites).forEach(([host, [ms, first]]) => {
        const old = bucket[host];
        bucket[host] = old ? [Math.min(HOUR, Math.max(old[0], ms)), Math.min(old[1], first)] : [ms, first];
      });
    });
    existing[key] = current;
  });
  await chrome.storage.local.set(existing);
  await chrome.storage.local.remove("hours");
}

let prunedOn = 0;
async function prune() {
  const today = dayStartOf(Date.now());
  if (prunedOn === today) return;
  prunedOn = today;
  const all = await chrome.storage.local.get(null);
  const stale = Object.keys(all).filter(key => key.startsWith(DAY_KEY) && Number(key.slice(DAY_KEY.length)) < Date.now() - KEEP_MS);
  if (stale.length) await chrome.storage.local.remove(stale);
}

enqueue(async () => { await migrate(); await prune(); });

// ---- never count the same moment twice -------------------------------------------------------
// If a video plays in one window while you work in another, both tabs report the same seconds. The time a tab reports is
// only credited for the parts of that span nobody has claimed yet, so a day can never add up to more than a day.
// The claimed spans live in session storage so they survive the worker being put to sleep.
async function claim(start, end) {
  const { credited = [] } = await chrome.storage.session.get("credited");
  const free = [];
  let cursor = start;
  for (const [from, to] of credited) {
    if (to <= cursor) continue;
    if (from >= end) break;
    if (from > cursor) free.push([cursor, from]);
    cursor = Math.max(cursor, to);
    if (cursor >= end) break;
  }
  if (cursor < end) free.push([cursor, end]);
  const merged = [];
  [...credited, ...free].sort((a, b) => a[0] - b[0]).forEach(([from, to]) => {
    const last = merged[merged.length - 1];
    if (last && from <= last[1]) last[1] = Math.max(last[1], to); else merged.push([from, to]);
  });
  await chrome.storage.session.set({ credited: merged.filter(([, to]) => to > end - CREDIT_WINDOW_MS) });
  return free;
}

async function add(host, ms) {
  const { paused = false } = await chrome.storage.local.get("paused");
  if (paused || locked) return;
  const end = Date.now();
  const spans = await claim(end - ms, end);
  if (!spans.length) return;

  // a span can straddle the turn of an hour (or a day): split it
  const pieces = [];
  spans.forEach(([start, stop]) => {
    for (let hour = hourStartOf(start); hour < stop; hour = hourStartOf(hour + HOUR + 1)) {
      const from = Math.max(start, hour);
      const to = Math.min(stop, hour + HOUR);
      if (to > from) pieces.push({ hour, from, to });
    }
  });
  const keys = [...new Set(pieces.map(piece => DAY_KEY + dayStartOf(piece.hour)))];
  const days = await chrome.storage.local.get(keys);
  pieces.forEach(({ hour, from, to }) => {
    const day = (days[DAY_KEY + dayStartOf(hour)] ||= {});
    const bucket = (day[hour] ||= {});
    const old = bucket[host];
    bucket[host] = [Math.min(HOUR, Math.round((old ? old[0] : 0) + (to - from))), old ? Math.min(old[1], from) : from];
  });
  await chrome.storage.local.set(days);
  prune();
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "add" && sender.tab) {
    const { host, ms } = message;
    if (typeof host === "string" && host && host.length < 254 && Number.isFinite(ms) && ms > 0) {
      enqueue(() => add(host, Math.min(ms, MAX_REPORT_MS)));
    }
  }
  sendResponse();
});
