// Collects the time reported by pages into chrome.storage.local:
//   hours: { "<epoch ms of the local hour start>": { "youtube.com": [activeMs, firstActiveEpochMs], ... } }
// Hourly buckets keep it tiny while still letting Downpour place the time on its timeline and hourly charts.
// Only hostnames and durations are stored, never URLs or page content.

const HOUR = 60 * 60 * 1000;
const KEEP_MS = 400 * 24 * HOUR;
const MAX_REPORT_MS = 30 * 1000;       // one report covers ~5s; anything much bigger is not trusted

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

async function add(host, ms) {
  const { hours = {}, paused = false } = await chrome.storage.local.get(["hours", "paused"]);
  if (paused || locked) return;
  const end = Date.now();
  const start = end - ms;
  // a report can straddle the turn of an hour: split it
  for (let hour = hourStartOf(start); hour <= end; hour = hourStartOf(hour + HOUR + 1)) {
    const from = Math.max(start, hour);
    const to = Math.min(end, hour + HOUR);
    if (to <= from) continue;
    const bucket = (hours[hour] ||= {});
    const old = bucket[host];
    bucket[host] = [Math.min(HOUR, Math.round((old ? old[0] : 0) + (to - from))), old ? Math.min(old[1], from) : from];
  }
  const cutoff = end - KEEP_MS;
  Object.keys(hours).forEach(key => { if (Number(key) < cutoff) delete hours[key]; });
  await chrome.storage.local.set({ hours });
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
