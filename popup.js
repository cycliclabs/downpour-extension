const $ = id => document.getElementById(id);

const startOfToday = () => { const date = new Date(); date.setHours(0, 0, 0, 0); return date.getTime(); };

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

async function render() {
  const { hours = {}, paused = false, allowedOrigins = [] } = await chrome.storage.local.get(["hours", "paused", "allowedOrigins"]);

  $("tracking").checked = !paused;
  $("trackingLabel").textContent = paused ? "Paused" : "Tracking";

  const totals = {};
  Object.entries(hours).forEach(([hour, sites]) => {
    if (Number(hour) >= startOfToday()) Object.entries(sites).forEach(([host, [ms]]) => { totals[host] = (totals[host] || 0) + ms; });
  });
  const today = Object.entries(totals).sort((a, b) => b[1] - a[1]);
  const total = today.reduce((sum, [, ms]) => sum + ms, 0);
  $("total").textContent = duration(total);
  const max = today[0]?.[1] || 1;
  $("sites").innerHTML = today.slice(0, 5).map(([host, ms]) =>
    `<div class="row"><span></span><span>${duration(ms)}</span></div><div class="track"><i style="width:${(ms / max) * 100}%"></i></div>`).join("")
    || '<p class="note">Nothing yet. Time is counted while you actively use a site.</p>';
  [...$("sites").querySelectorAll(".row")].forEach((row, index) => { row.firstChild.textContent = today[index][0]; });

  const box = $("connections");
  box.replaceChildren(...allowedOrigins.map(origin => {
    const line = document.createElement("div");
    line.className = "conn";
    const name = document.createElement("span");
    name.textContent = `✓ ${origin.replace(/^https?:\/\//, "")}`;
    const remove = document.createElement("button");
    remove.textContent = "Disconnect";
    remove.onclick = async () => {
      await chrome.storage.local.set({ allowedOrigins: allowedOrigins.filter(item => item !== origin) });
      render();
    };
    line.append(name, remove);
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
