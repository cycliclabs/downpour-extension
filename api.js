// Downpour account access for the extension popup. Talks to the same Supabase project as the app,
// over plain fetch (extensions can't load the supabase-js CDN script). The session lives in
// chrome.storage.local; only the public anon key is used, and row-level security limits every
// request to the signed-in user's own rows (plus the leaderboard, readable by signed-in users).
const SUPABASE_URL = "https://btpzahserhjlzdmhgjvp.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_gCDBQujMFh7TLaKhtGIyng_MlK-wkXI";
const SESSION_KEY = "dpSession";
const CACHE_KEY = "dpCache";

const DownpourApi = {
  async session() {
    const { [SESSION_KEY]: saved } = await chrome.storage.local.get(SESSION_KEY);
    return saved || null;
  },

  async save(body) {
    const session = {
      access_token: body.access_token,
      refresh_token: body.refresh_token,
      expires_at: Date.now() + (Number(body.expires_in) || 3600) * 1000,
      user: { id: body.user.id, email: body.user.email, username: body.user.user_metadata?.username || "" }
    };
    await chrome.storage.local.set({ [SESSION_KEY]: session });
    return session;
  },

  async auth(path, payload) {
    const response = await fetch(`${SUPABASE_URL}/auth/v1/${path}`, {
      method: "POST",
      headers: { apikey: SUPABASE_ANON_KEY, "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error_description || body.msg || body.message || "Sign in failed.");
    return body;
  },

  async signIn(email, password) {
    return this.save(await this.auth("token?grant_type=password", { email, password }));
  },

  async signOut() {
    await chrome.storage.local.remove([SESSION_KEY, CACHE_KEY]);
  },

  // A token that is about to expire is swapped for a fresh one first; a dead refresh token signs the user out.
  async validSession() {
    let session = await this.session();
    if (!session) return null;
    if (session.expires_at - Date.now() > 60 * 1000) return session;
    try {
      session = await this.save(await this.auth("token?grant_type=refresh_token", { refresh_token: session.refresh_token }));
      return session;
    } catch {
      await this.signOut();
      return null;
    }
  },

  async rest(path) {
    const session = await this.validSession();
    if (!session) throw new Error("Signed out.");
    const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${session.access_token}` }
    });
    if (!response.ok) throw new Error(`Couldn't load data (${response.status}).`);
    return { rows: await response.json(), session };
  },

  // The user's synced Downpour state (tasks, categories, targets, raindrops, streak...).
  async loadState() {
    const { rows } = await this.rest("user_data?select=data,updated_at&limit=1");
    const row = rows[0];
    const result = { state: row?.data?.state || null, updatedAt: row?.updated_at || null, fetchedAt: Date.now() };
    await chrome.storage.local.set({ [CACHE_KEY]: result });
    return result;
  },

  async cached() {
    const { [CACHE_KEY]: cache } = await chrome.storage.local.get(CACHE_KEY);
    return cache || null;
  },

  async leaderboard(kind) {
    const column = kind === "streak" ? "streak" : "raindrops";
    const { rows, session } = await this.rest(`profiles?select=user_id,username,raindrops,streak&order=${column}.desc,username.asc&limit=10`);
    return { rows, me: session.user.id };
  }
};
