const $ = id => document.getElementById(id);

const dayStartOf = time => { const date = new Date(time); return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime(); };

const duration = ms => {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return `${Math.floor(ms / 1000)}s`;
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours}h ${String(minutes % 60).padStart(2, "0")}m` : `${minutes}m`;
};

async function currentOrigin() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    const url = new URL(tab?.url || "");
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : "";
  } catch { return ""; }
}

const element = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

async function render() {
  const todayKey = `d:${dayStartOf(Date.now())}`;
  const stored = await chrome.storage.local.get([todayKey, "paused", "allowedOrigins"]);
  const paused = stored.paused === true;
  const allowedOrigins = Array.isArray(stored.allowedOrigins) ? stored.allowedOrigins : [];

  $("tracking").checked = !paused;
  $("trackingLabel").textContent = paused ? "Paused" : "Tracking";

  const totals = {};
  Object.values(stored[todayKey] || {}).forEach(sites => {
    Object.entries(sites).forEach(([host, [ms]]) => { totals[host] = (totals[host] || 0) + ms; });
  });
  const today = Object.entries(totals).sort((a, b) => b[1] - a[1]);
  $("total").textContent = duration(today.reduce((sum, [, ms]) => sum + ms, 0));

  const max = today[0]?.[1] || 1;
  const rows = today.slice(0, 5).map(([host, ms]) => {
    const site = element("div", "site");
    const row = element("div", "row");
    row.append(element("span", "", host), element("span", "", duration(ms)));
    const track = element("div", "track");
    const bar = document.createElement("i");
    bar.style.width = `${(ms / max) * 100}%`;
    track.append(bar);
    site.append(row, track);
    return site;
  });
  $("sites").replaceChildren(...(rows.length ? rows : [element("p", "note", "Nothing yet. Time is counted while you actively use a site.")]));

  $("connections").replaceChildren(...allowedOrigins.map(origin => {
    const line = element("div", "conn");
    const remove = element("button", "ui-control", "Disconnect");
    remove.type = "button";
    remove.onclick = async () => {
      await chrome.storage.local.set({ allowedOrigins: allowedOrigins.filter(item => item !== origin) });
      render();
    };
    line.append(element("span", "", `✓ ${origin.replace(/^https?:\/\//, "")}`), remove);
    return line;
  }));

  const origin = await currentOrigin();
  const connect = $("connect");
  const canConnect = origin && !allowedOrigins.includes(origin);
  connect.hidden = !canConnect;
  $("connectNote").textContent = canConnect
    ? `Open this on your Downpour tab (${origin.replace(/^https?:\/\//, "")}) and press the button.`
    : allowedOrigins.length ? "Your Downpour analytics page now shows this data live." : "Open your Downpour page, then click this extension.";
  connect.onclick = async () => {
    await chrome.storage.local.set({ allowedOrigins: [...allowedOrigins, origin] });
    render();
  };
}

$("tracking").onchange = async event => {
  await chrome.storage.local.set({ paused: !event.target.checked });
  render();
};

chrome.storage.onChanged.addListener(render);
render();
