const $ = id => document.getElementById(id);
const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));

// Same domains/colours as Downpour's FocusApp.DOMAINS
const DOMAINS = [
  { id: "work", name: "Work", color: "#6c8cff", goal: "target" },
  { id: "entertainment", name: "Entertainment", color: "#f472b6", goal: "limit" },
  { id: "hobbies", name: "Hobbies", color: "#fbbf24", goal: "target" }
];

const startOfToday = () => { const date = new Date(); date.setHours(0, 0, 0, 0); return date.getTime(); };
const dateKey = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const duration = ms => {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return `${Math.floor(ms / 1000)}s`;
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours}h ${String(minutes % 60).padStart(2, "0")}m` : `${minutes}m`;
};

/* ---------- Tracker page (unchanged behaviour) ---------- */
async function currentOrigin() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    const url = new URL(tab?.url || "");
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : "";
  } catch { return ""; }
}

async function renderTracker() {
  const { hours = {}, paused = false, allowedOrigins = [] } = await chrome.storage.local.get(["hours", "paused", "allowedOrigins"]);
  $("tracking").checked = !paused;
  $("trackingLabel").textContent = paused ? "Paused" : "Tracking";

  const totals = {};
  Object.entries(hours).forEach(([hour, sites]) => {
    if (Number(hour) >= startOfToday()) Object.entries(sites).forEach(([host, [ms]]) => { totals[host] = (totals[host] || 0) + ms; });
  });
  const today = Object.entries(totals).sort((a, b) => b[1] - a[1]);
  $("total").textContent = duration(today.reduce((sum, [, ms]) => sum + ms, 0));
  const max = today[0]?.[1] || 1;
  $("sites").innerHTML = today.slice(0, 5).map(([host, ms]) =>
    `<div class="row"><span>${esc(host)}</span><span>${duration(ms)}</span></div><div class="track"><i style="width:${(ms / max) * 100}%"></i></div>`).join("")
    || '<p class="note">Nothing yet. Time is counted while you actively use a site.</p>';

  $("connections").replaceChildren(...allowedOrigins.map(origin => {
    const line = document.createElement("div");
    line.className = "conn";
    const name = document.createElement("span");
    name.textContent = `✓ ${origin.replace(/^https?:\/\//, "")}`;
    const remove = document.createElement("button");
    remove.className = "ui-control";
    remove.textContent = "Disconnect";
    remove.onclick = async () => {
      await chrome.storage.local.set({ allowedOrigins: allowedOrigins.filter(item => item !== origin) });
      renderTracker();
    };
    line.append(name, remove);
    return line;
  }));

  const origin = await currentOrigin();
  const canConnect = origin && !allowedOrigins.includes(origin);
  $("connect").hidden = !canConnect;
  $("connectNote").textContent = canConnect
    ? `Open this on your Downpour tab (${origin.replace(/^https?:\/\//, "")}) and press the button.`
    : allowedOrigins.length ? "Your Downpour analytics page now shows this data live." : "Open your Downpour page, then click this extension.";
  $("connect").onclick = async () => {
    await chrome.storage.local.set({ allowedOrigins: [...allowedOrigins, origin] });
    renderTracker();
  };
}

$("tracking").onchange = async event => {
  await chrome.storage.local.set({ paused: !event.target.checked });
  renderTracker();
};

/* ---------- Page switch ---------- */
document.querySelectorAll(".page-nav-button").forEach(button => button.onclick = () => {
  document.querySelectorAll(".page-nav-button").forEach(other => {
    const active = other === button;
    other.classList.toggle("is-active", active);
    active ? other.setAttribute("aria-current", "page") : other.removeAttribute("aria-current");
  });
  document.querySelectorAll("[data-page-view]").forEach(view => { view.hidden = view.dataset.pageView !== button.dataset.page; });
  try { localStorage.setItem("dp-page", button.dataset.page); } catch {}
});

/* ---------- Overview cards ---------- */
let cards = [];
let cardIndex = 0;
let board = "raindrops";
let lastState = null;

function todaySummary(state) {
  const categories = new Map((state.categories || []).map(category => [category.id, category]));
  const dayStart = startOfToday();
  const dayEnd = dayStart + 86400000;
  const now = Date.now();
  const perDomain = {};
  const add = (start, end, categoryId) => {
    start = Math.max(start, dayStart); end = Math.min(end, dayEnd, now);
    if (!(end > start)) return;
    const domain = categories.get(categoryId)?.domain;
    if (domain) perDomain[domain] = (perDomain[domain] || 0) + end - start;
  };
  (state.tasks || []).forEach(task => (Array.isArray(task.sessions) ? task.sessions : []).forEach(session =>
    add(new Date(session.start).getTime(), new Date(session.end).getTime(), task.category)));
  (state.trackedEntries || []).forEach(entry => add(new Date(entry.start).getTime(), new Date(entry.end).getTime(), entry.category));
  return { perDomain, categories };
}

function buildCards(state, leaders) {
  const result = [];
  const { perDomain, categories } = todaySummary(state);
  const targets = state.dailyTargets?.[dateKey()] || {};

  result.push({ title: "Today", html: `
    <div class="label">Focused today</div>
    <div class="big">${duration(Object.values(perDomain).reduce((sum, ms) => sum + ms, 0))}</div>
    ${DOMAINS.map(domain => {
      const spent = perDomain[domain.id] || 0;
      const target = Number(targets[domain.id]) || 0;
      const width = target ? Math.min(100, (spent / target) * 100) : spent ? 100 : 0;
      const over = domain.goal === "limit" && target && spent > target;
      return `<div class="domain" style="--c:${over ? "#d65353" : domain.color}"><div class="row"><span><i class="dot"></i>${domain.name}</span><span>${duration(spent)}${target ? ` / ${duration(target)}` : ""}</span></div><div class="track"><i style="width:${width}%"></i></div></div>`;
    }).join("")}
    ${Object.keys(targets).length ? "" : '<p class="note">No targets set for today.</p>'}` });

  const today = dateKey();
  const tasks = (state.tasks || []).filter(task => task.date === today);
  const doneCount = tasks.filter(task => task.done).length;
  result.push({ title: "Tasks", html: `
    <div class="label">${tasks.length ? `${doneCount} of ${tasks.length} done today` : "Today's tasks"}</div>
    ${tasks.slice(0, 6).map(task => {
      const category = categories.get(task.category);
      return `<div class="task${task.done ? " is-done" : ""}" style="--c:${esc(category?.color || "#999")}"><span>${esc(task.name)}</span><small>${esc(category?.name || "")}</small></div>`;
    }).join("") || '<p class="note">Nothing planned for today.</p>'}
    ${tasks.length > 6 ? `<p class="note">+${tasks.length - 6} more in Downpour</p>` : ""}` });

  const streak = state.streak || {};
  const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1);
  const streakNow = streak.lastDate && (streak.lastDate === today || streak.lastDate === dateKey(yesterday)) ? streak.count : 0;
  const completed = (state.tasks || []).filter(task => task.done).length;
  result.push({ title: "Rewards", html: `
    <div class="chips">
      <div class="chip"><b>${Number(state.raindrops) || 0}</b><span>Raindrops</span></div>
      <div class="chip"><b>${streakNow || 0}</b><span>Day streak</span></div>
      <div class="chip"><b>${completed}</b><span>Tasks done</span></div>
      <div class="chip"><b>${tasks.length - doneCount}</b><span>Left today</span></div>
    </div>` });

  result.push({ title: "Leaderboard", html: leaderboardHtml(leaders) });
  return result;
}

function leaderboardHtml(leaders) {
  const key = board;
  const rows = leaders?.rows || [];
  return `<div class="seg">
      <button class="ui-control${key === "raindrops" ? " is-active" : ""}" data-board="raindrops" type="button">Raindrops</button>
      <button class="ui-control${key === "streak" ? " is-active" : ""}" data-board="streak" type="button">Streak</button>
    </div>
    ${rows.map((row, index) => `<div class="rank${row.user_id === leaders.me ? " is-me" : ""}"><i>${index + 1}</i><span>${esc(row.username)}</span><b>${row[key] || 0}</b></div>`).join("")
      || `<p class="note">${leaders ? "No one on the board yet." : "Leaderboard unavailable."}</p>`}`;
}

function showCards() {
  $("cardsTrack").innerHTML = cards.map(card => `<article class="panel card">${card.html}</article>`).join("");
  $("cardDots").innerHTML = cards.map((card, index) => `<button type="button" role="tab" aria-label="${esc(card.title)}" data-i="${index}"></button>`).join("");
  $("cardDots").querySelectorAll("button").forEach(dot => dot.onclick = () => go(Number(dot.dataset.i)));
  bindBoard();
  go(Math.min(cardIndex, cards.length - 1));
}

function bindBoard() {
  $("cardsTrack").querySelectorAll("[data-board]").forEach(button => button.onclick = async () => {
    board = button.dataset.board;
    await refreshLeaders();
  });
}

function go(index) {
  cardIndex = (index + cards.length) % cards.length;
  $("cardsTrack").style.transform = `translateX(-${cardIndex * 100}%)`;
  $("cardTitle").textContent = cards[cardIndex].title;
  $("cardDots").querySelectorAll("button").forEach((dot, i) => dot.classList.toggle("is-active", i === cardIndex));
}

async function refreshLeaders() {
  let leaders = null;
  try { leaders = await DownpourApi.leaderboard(board); } catch {}
  if (lastState) {
    cards[cards.length - 1] = { title: "Leaderboard", html: leaderboardHtml(leaders) };
    const index = cardIndex;
    showCards(); go(index);
  }
}

async function loadOverview(forceFetch) {
  const session = await DownpourApi.validSession();
  $("loginView").hidden = !!session;
  $("cardsView").hidden = !session;
  if (!session) return;
  $("accountWho").textContent = session.user.username || session.user.email;

  const cache = await DownpourApi.cached();
  if (cache?.state) { lastState = cache.state; cards = buildCards(lastState, null); showCards(); $("syncNote").textContent = "Showing saved data…"; }
  try {
    const fresh = await DownpourApi.loadState();
    if (!fresh.state) { $("syncNote").textContent = "No Downpour data synced for this account yet."; cards = []; return; }
    lastState = fresh.state;
    let leaders = null;
    try { leaders = await DownpourApi.leaderboard(board); } catch {}
    cards = buildCards(lastState, leaders);
    showCards();
    $("syncNote").textContent = `Updated ${new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
  } catch (error) {
    $("syncNote").textContent = cache?.state ? "Offline — showing saved data." : error.message;
  }
}

$("prevCard").onclick = () => go(cardIndex - 1);
$("nextCard").onclick = () => go(cardIndex + 1);
$("carousel").onkeydown = event => {
  if (event.key === "ArrowLeft") go(cardIndex - 1);
  if (event.key === "ArrowRight") go(cardIndex + 1);
};
$("refreshData").onclick = () => loadOverview(true);
$("signOut").onclick = async () => { await DownpourApi.signOut(); lastState = null; cards = []; loadOverview(); };

$("loginForm").onsubmit = async event => {
  event.preventDefault();
  const status = $("loginStatus");
  status.className = "settings-note";
  status.textContent = "Signing in…";
  $("loginSubmit").disabled = true;
  try {
    await DownpourApi.signIn($("loginEmail").value.trim(), $("loginPassword").value);
    $("loginPassword").value = "";
    status.textContent = "";
    await loadOverview();
  } catch (error) {
    status.className = "settings-note error";
    status.textContent = error.message;
  } finally { $("loginSubmit").disabled = false; }
};

chrome.storage.onChanged.addListener(changes => { if (changes.hours || changes.paused || changes.allowedOrigins) renderTracker(); });
renderTracker();
loadOverview();
try { if (localStorage.getItem("dp-page") === "tracker") document.querySelector('[data-page="tracker"]').click(); } catch {}
