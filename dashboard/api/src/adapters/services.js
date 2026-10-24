// Read-mostly adapters for platform services: AI gateway (LiteLLM), Redis queues (BullMQ),
// and the home server apps (Jellyfin, Nextcloud, Discourse). Each returns null when not configured.

const get = async (url, headers = {}) => {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error(`${new URL(url).host} ${res.status}`);
  return res.json();
};

// ---------- LiteLLM ----------
export async function litellmStatus({ url, masterKey }) {
  if (!url || !masterKey) return null;
  const h = { authorization: `Bearer ${masterKey}` };
  const [models, keys] = await Promise.all([
    get(`${url}/model/info`, h).then((j) => j.data ?? []).catch(() => []),
    get(`${url}/key/list?return_full_object=true&size=100`, h).then((j) => j.keys ?? []).catch(() => []),
  ]);
  return {
    models: models.map((m) => ({ alias: m.model_name, provider: m.litellm_params?.model?.split("/")[0] ?? "", model: m.litellm_params?.model ?? "" })),
    spendByAlias: Object.fromEntries(keys.filter((k) => k.key_alias).map((k) => [k.key_alias, { spend: k.spend ?? 0, maxBudget: k.max_budget ?? null }])),
  };
}

// ---------- BullMQ queue depth (keys bull:<queue>:wait / :active) ----------
export async function queueDepths(redis, names) {
  if (!redis) return null;
  const out = {};
  for (const n of names) {
    const [wait, active, failed] = await Promise.all([redis.llen(`bull:${n}:wait`), redis.llen(`bull:${n}:active`), redis.zcard(`bull:${n}:failed`)]);
    out[n] = { wait, active, failed };
  }
  return out;
}

// ---------- Jellyfin ----------
export async function jellyfinStatus({ url, apiKey }) {
  if (!url || !apiKey) return null;
  const h = { authorization: `MediaBrowser Token="${apiKey}"` };
  const [users, sessions, folders] = await Promise.all([
    get(`${url}/Users`, h), get(`${url}/Sessions?activeWithinSeconds=300`, h), get(`${url}/Library/VirtualFolders`, h),
  ]);
  return {
    users: users.length,
    streaming: sessions.filter((s) => s.NowPlayingItem).length,
    libraries: folders.map((f) => ({ name: f.Name, path: f.Locations?.[0] ?? "", kind: f.CollectionType ?? "" })),
  };
}

// ---------- Nextcloud (OCS) ----------
const ocs = ({ user, appPassword }) => ({ "OCS-APIRequest": "true", accept: "application/json", authorization: "Basic " + Buffer.from(`${user}:${appPassword}`).toString("base64") });
export async function nextcloudShares(nc) {
  if (!nc.url || !nc.appPassword) return null;
  const j = await get(`${nc.url}/ocs/v2.php/apps/files_sharing/api/v1/shares`, ocs(nc));
  return (j.ocs?.data ?? []).map((s) => ({
    id: String(s.id), name: s.file_target?.replace(/^\//, "") ?? s.path,
    who: s.share_type === 3 ? "Public link" : s.share_with_displayname || s.share_with || "",
    expires: s.expiration || null, password: !!s.password,
    mode: s.share_type === 3 ? (s.permissions === 4 ? "UPLOAD ONLY" : s.password ? "PASSWORD" : "VIEW ONLY") : "INTERNAL",
  }));
}
export async function nextcloudStopShare(nc, id) {
  const res = await fetch(`${nc.url}/ocs/v2.php/apps/files_sharing/api/v1/shares/${encodeURIComponent(id)}`, { method: "DELETE", headers: ocs(nc) });
  if (!res.ok) throw new Error(`nextcloud ${res.status}`);
}

// ---------- Discourse ----------
export async function discourseLatest({ url, apiKey, apiUser }) {
  if (!url || !apiKey) return null;
  const h = { "Api-Key": apiKey, "Api-Username": apiUser };
  const [latest, cats, about] = await Promise.all([get(`${url}/latest.json`, h), get(`${url}/categories.json`, h), get(`${url}/about.json`, h)]);
  const catName = Object.fromEntries((cats.category_list?.categories ?? []).map((c) => [c.id, c.name]));
  return {
    members: about.about?.stats?.users_count ?? null,
    topicsCount: about.about?.stats?.topics_count ?? null,
    postsToday: about.about?.stats?.posts_last_day ?? null,
    topics: (latest.topic_list?.topics ?? []).slice(0, 8).map((t) => ({ cat: catName[t.category_id] ?? "", title: t.title, replies: String(t.posts_count - 1) })),
  };
}
