// Docker Engine API client. Talks only to tecnativa/docker-socket-proxy (DOCKER_HOST=tcp://docker-proxy:2375),
// which allows just the endpoint groups enabled in infra/docker-compose.yml.
const API = "/v1.43";

export function createRealDocker(dockerHost) {
  const base = dockerHost.replace(/^tcp:\/\//, "http://").replace(/\/$/, "") + API;

  async function call(method, p, { body, headers, raw, ok = [200, 201, 204, 304] } = {}) {
    const res = await fetch(base + p, {
      method,
      headers: body && !Buffer.isBuffer(body) ? { "content-type": "application/json", ...headers } : headers,
      body: body && !Buffer.isBuffer(body) ? JSON.stringify(body) : body,
      duplex: body ? "half" : undefined,
    });
    if (!ok.includes(res.status)) {
      const text = await res.text().catch(() => "");
      const err = new Error(`docker ${method} ${p} → ${res.status} ${text.slice(0, 300)}`);
      err.status = res.status;
      throw err;
    }
    if (raw) return res;
    if (res.status === 204 || res.status === 304) return null;
    const ct = res.headers.get("content-type") || "";
    return ct.includes("json") ? res.json() : res.text();
  }

  // Non-TTY logs are multiplexed: 8-byte header [stream, 0, 0, 0, size(4 BE)] + payload.
  function demux(buf) {
    const out = [];
    let i = 0;
    while (i + 8 <= buf.length) {
      const size = buf.readUInt32BE(i + 4);
      out.push({ stream: buf[i] === 2 ? "stderr" : "stdout", text: buf.subarray(i + 8, i + 8 + size).toString("utf8") });
      i += 8 + size;
    }
    if (!out.length && buf.length) out.push({ stream: "stdout", text: buf.toString("utf8") });
    return out;
  }

  return {
    kind: "docker",
    info: () => call("GET", "/info"),
    listContainers: (labels = {}) => {
      const label = Object.entries(labels).map(([k, v]) => (v === true ? k : `${k}=${v}`));
      const q = encodeURIComponent(JSON.stringify(label.length ? { label } : {}));
      return call("GET", `/containers/json?all=1&filters=${q}`);
    },
    inspect: (id) => call("GET", `/containers/${encodeURIComponent(id)}/json`).catch((e) => (e.status === 404 ? null : Promise.reject(e))),
    start: (id) => call("POST", `/containers/${encodeURIComponent(id)}/start`),
    stop: (id, t = 20) => call("POST", `/containers/${encodeURIComponent(id)}/stop?t=${t}`),
    restart: (id, t = 20) => call("POST", `/containers/${encodeURIComponent(id)}/restart?t=${t}`),
    remove: (id) => call("DELETE", `/containers/${encodeURIComponent(id)}?force=1`, { ok: [204, 404] }),
    async logs(id, tail = 200) {
      const res = await call("GET", `/containers/${encodeURIComponent(id)}/logs?stdout=1&stderr=1&timestamps=1&tail=${tail}`, { raw: true });
      const buf = Buffer.from(await res.arrayBuffer());
      return demux(buf).flatMap((f) => f.text.split("\n").filter(Boolean).map((line) => {
        const sp = line.indexOf(" ");
        return { at: line.slice(0, sp), text: line.slice(sp + 1), stream: f.stream };
      }));
    },
    async stats(id) {
      const s = await call("GET", `/containers/${encodeURIComponent(id)}/stats?stream=false`);
      const cpuDelta = s.cpu_stats.cpu_usage.total_usage - s.precpu_stats.cpu_usage.total_usage;
      const sysDelta = s.cpu_stats.system_cpu_usage - s.precpu_stats.system_cpu_usage;
      const cpus = s.cpu_stats.online_cpus || 1;
      const cache = s.memory_stats.stats?.inactive_file ?? 0;
      return {
        cpuPct: sysDelta > 0 ? (cpuDelta / sysDelta) * cpus * 100 : 0,
        memBytes: (s.memory_stats.usage ?? 0) - cache,
        memLimit: s.memory_stats.limit ?? 0,
      };
    },
    // Streams a build; resolves with the image id, rejects on the first errorDetail.
    async build(tar, { tag, target, buildargs, onLine }) {
      const q = new URLSearchParams({ rm: "1", forcerm: "1" });
      if (tag) q.set("t", tag);
      if (target) q.set("target", target);
      if (buildargs) q.set("buildargs", JSON.stringify(buildargs));
      const res = await call("POST", `/build?${q}`, { body: tar, headers: { "content-type": "application/x-tar" }, raw: true });
      const dec = new TextDecoder();
      let pending = "", imageId = null, error = null;
      for await (const chunk of res.body) {
        pending += dec.decode(chunk, { stream: true });
        const lines = pending.split("\n");
        pending = lines.pop();
        for (const l of lines) {
          if (!l.trim()) continue;
          let j; try { j = JSON.parse(l); } catch { continue; }
          if (j.stream) onLine?.(j.stream.replace(/\n$/, ""));
          if (j.aux?.ID) imageId = j.aux.ID;
          if (j.errorDetail || j.error) error = j.errorDetail?.message || j.error;
        }
      }
      if (error) throw new Error(error);
      return imageId;
    },
    tag: (image, repo, tag) => call("POST", `/images/${encodeURIComponent(image)}/tag?repo=${encodeURIComponent(repo)}&tag=${encodeURIComponent(tag)}`),
    imageExists: (image) => call("GET", `/images/${encodeURIComponent(image)}/json`).then(() => true, (e) => (e.status === 404 ? false : Promise.reject(e))),
    removeImage: (image) => call("DELETE", `/images/${encodeURIComponent(image)}`, { ok: [200, 404, 409] }),
    create: (name, spec) => call("POST", `/containers/create?name=${encodeURIComponent(name)}`, { body: spec }),
    connect: (network, id, aliases = []) => call("POST", `/networks/${encodeURIComponent(network)}/connect`, { body: { Container: id, EndpointConfig: { Aliases: aliases } } }),
    disconnect: (network, id) => call("POST", `/networks/${encodeURIComponent(network)}/disconnect`, { body: { Container: id, Force: true }, ok: [200, 404] }),
    // Health probe from the API container, which shares the edge network with app web containers.
    async probe(host, port, p) {
      try {
        const res = await fetch(`http://${host}:${port}${p}`, { signal: AbortSignal.timeout(4000) });
        return res.status >= 200 && res.status < 400;
      } catch { return false; }
    },
  };
}
