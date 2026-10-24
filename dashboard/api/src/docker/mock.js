// In-memory stand-in for the Docker API, used in demo mode and tests.
// `fail` injects failures: { build: "test" | "deps" | "runtime", probe: true }.
import crypto from "node:crypto";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function createMockDocker({ delayMs = 0 } = {}) {
  const containers = new Map(); // name → container
  const images = new Set();
  const logs = new Map(); // name → [{at, text, stream}]

  const find = (idOrName) => containers.get(idOrName) || [...containers.values()].find((c) => c.Id === idOrName);
  const need = (id) => {
    const c = find(id);
    if (!c) { const e = new Error(`no such container ${id}`); e.status = 404; throw e; }
    return c;
  };
  const log = (name, text, stream = "stdout") => {
    const arr = logs.get(name) || [];
    arr.push({ at: new Date().toISOString(), text, stream });
    logs.set(name, arr.slice(-500));
  };

  const d = {
    kind: "mock",
    delayMs,
    fail: {},
    containers,
    images,
    async info() { return { ServerVersion: "mock", NCPU: 8, MemTotal: 32 * 2 ** 30, Containers: containers.size }; },
    async listContainers(labels = {}) {
      return [...containers.values()].filter((c) => Object.entries(labels).every(([k, v]) => (v === true ? k in c.Labels : c.Labels[k] === v)));
    },
    async inspect(id) {
      const c = find(id);
      if (!c) return null;
      return { Id: c.Id, Name: "/" + c.name, Config: { Image: c.Image, Labels: c.Labels }, State: { Status: c.State, Running: c.State === "running" }, NetworkSettings: { Networks: Object.fromEntries(Object.entries(c.networks).map(([n, a]) => [n, { Aliases: a }])) } };
    },
    async start(id) { const c = need(id); c.State = "running"; log(c.name, "[platform] started"); },
    async stop(id) { const c = need(id); c.State = "exited"; log(c.name, "[platform] stopped"); },
    async restart(id) { const c = need(id); c.State = "running"; log(c.name, "[platform] restarted"); },
    async remove(id) { const c = find(id); if (c) containers.delete(c.name); },
    async logs(id, tail = 200) { const c = need(id); return (logs.get(c.name) || []).slice(-tail); },
    async stats(id) { const c = need(id); return c.stats || { cpuPct: 1, memBytes: 64 * 2 ** 20, memLimit: 2 ** 30 }; },
    async build(_tar, { tag, target, onLine }) {
      await sleep(d.delayMs);
      onLine?.(`Step 1/4 : FROM base (${target || "runtime"})`);
      if (d.fail.build && d.fail.build === (target || "runtime")) throw new Error(`build target ${target || "runtime"} failed: exit code 1`);
      onLine?.(`Successfully built ${target || "runtime"}`);
      const id = "sha256:" + crypto.randomBytes(16).toString("hex");
      if (tag) images.add(tag);
      return id;
    },
    async tag(image, repo, tag) {
      if (!images.has(image)) { const e = new Error(`no such image ${image}`); e.status = 404; throw e; }
      images.add(`${repo}:${tag}`);
    },
    async imageExists(image) { return images.has(image); },
    async removeImage(image) { images.delete(image); },
    async create(name, spec) {
      if (containers.has(name)) { const e = new Error(`name ${name} in use`); e.status = 409; throw e; }
      const nets = Object.fromEntries(Object.entries(spec.NetworkingConfig?.EndpointsConfig || {}).map(([n, v]) => [n, v.Aliases || []]));
      const c = { Id: crypto.randomBytes(12).toString("hex"), name, Names: ["/" + name], Image: spec.Image, Labels: spec.Labels || {}, State: "created", networks: nets };
      containers.set(name, c);
      return { Id: c.Id };
    },
    async connect(network, id, aliases = []) { const c = need(id); c.networks[network] = aliases; },
    async disconnect(network, id) { const c = find(id); if (c) delete c.networks[network]; },
    async probe(host) {
      await sleep(d.delayMs);
      if (d.fail.probe) return false;
      const c = find(host) || [...containers.values()].find((x) => Object.values(x.networks).some((a) => a.includes(host)));
      return !!c && c.State === "running";
    },
    // Demo helper: register an already-running app container (as if deployed before).
    seedContainer(name, labels, { image, aliases = [], stats, lines = [] } = {}) {
      const c = { Id: crypto.randomBytes(12).toString("hex"), name, Names: ["/" + name], Image: image, Labels: labels, State: "running", networks: { edge: aliases }, stats };
      containers.set(name, c);
      if (image) images.add(image);
      for (const l of lines) log(name, l.text, l.stream);
      return c;
    },
  };
  return d;
}
