// VPS capacity sources behind one Provider interface:
//   create(spec) → { providerId, ipv4 }, resize(id, plan), reboot(id), powerOff(id), powerOn(id), reinstall(id, os), snapshot(id, name) → ref,
//   remove(id), console(id) → { kind, url?, ticket? }
// Tokens are server-side only. The Proxmox UI is never exposed; consoles are proxied by the dashboard.
import fs from "node:fs";
import crypto from "node:crypto";
import { Agent } from "undici";

const OS_IMAGES = {
  hetzner: { "Ubuntu 24.04": "ubuntu-24.04", "Debian 12": "debian-12", "Rocky 9": "rocky-9" },
  digitalocean: { "Ubuntu 24.04": "ubuntu-24-04-x64", "Debian 12": "debian-12-x64", "Rocky 9": "rockylinux-9-x64" },
};

async function jfetch(url, { method = "GET", headers = {}, body, dispatcher } = {}) {
  const res = await fetch(url, { method, headers: { "content-type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined, dispatcher, signal: AbortSignal.timeout(30000) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${new URL(url).pathname} → ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}
const unsupported = (what) => { throw Object.assign(new Error(`${what} is not available on this provider`), { statusCode: 400 }); };

export function hetzner({ token }) {
  const api = (p, o = {}) => jfetch(`https://api.hetzner.cloud/v1${p}`, { ...o, headers: { authorization: `Bearer ${token}` } });
  const act = (id, a, body) => api(`/servers/${id}/actions/${a}`, { method: "POST", body });
  return {
    name: "hetzner",
    async create({ name, plan, os, location, userData }) {
      const image = OS_IMAGES.hetzner[os] || unsupported(`${os}`);
      const r = await api("/servers", { method: "POST", body: { name, server_type: plan.provider_types.hetzner, image, location: location || "fsn1", user_data: userData, labels: { managed_by: "royalman" } } });
      return { providerId: String(r.server.id), ipv4: r.server.public_net?.ipv4?.ip ?? null, rootPassword: r.root_password ?? null };
    },
    resize: (id, plan) => act(id, "change_type", { server_type: plan.provider_types.hetzner, upgrade_disk: true }),
    reboot: (id) => act(id, "reboot"),
    powerOff: (id) => act(id, "poweroff"),
    powerOn: (id) => act(id, "poweron"),
    reinstall: (id, os) => act(id, "rebuild", { image: OS_IMAGES.hetzner[os] || unsupported(os) }),
    snapshot: async (id, description) => String((await act(id, "create_image", { type: "snapshot", description })).image.id),
    remove: (id) => api(`/servers/${id}`, { method: "DELETE" }),
    async console(id) { const r = await act(id, "request_console"); return { kind: "vnc-ws", url: r.wss_url, ticket: r.password }; },
  };
}

export function digitalocean({ token }) {
  const api = (p, o = {}) => jfetch(`https://api.digitalocean.com/v2${p}`, { ...o, headers: { authorization: `Bearer ${token}` } });
  const act = (id, body) => api(`/droplets/${id}/actions`, { method: "POST", body });
  return {
    name: "digitalocean",
    async create({ name, plan, os, location, userData }) {
      const image = OS_IMAGES.digitalocean[os] || unsupported(`${os}`);
      const r = await api("/droplets", { method: "POST", body: { name, region: location || "lon1", size: plan.provider_types.digitalocean, image, user_data: userData, tags: ["royalman"] } });
      return { providerId: String(r.droplet.id), ipv4: null };
    },
    resize: (id, plan) => act(id, { type: "resize", size: plan.provider_types.digitalocean, disk: true }),
    reboot: (id) => act(id, { type: "reboot" }),
    powerOff: (id) => act(id, { type: "power_off" }),
    powerOn: (id) => act(id, { type: "power_on" }),
    reinstall: (id, os) => act(id, { type: "rebuild", image: OS_IMAGES.digitalocean[os] || unsupported(os) }),
    snapshot: async (id, name) => { await act(id, { type: "snapshot", name }); return name; },
    remove: (id) => api(`/droplets/${id}`, { method: "DELETE" }),
    console: () => unsupported("API console (use the DigitalOcean recovery console)"),
  };
}

export function proxmox({ url, tokenId, tokenSecret, node, pool, caFile, templates }) {
  const dispatcher = caFile ? new Agent({ connect: { ca: fs.readFileSync(caFile) } }) : undefined;
  const api = async (p, o = {}) => (await jfetch(`${url}${p}`, { ...o, dispatcher, headers: { authorization: `PVEAPIToken=${tokenId}=${tokenSecret}` } }))?.data;
  const vm = (id) => `/nodes/${node}/qemu/${id}`;
  const spec = (plan) => plan.provider_types.proxmox || { cores: plan.vcpu, memory: plan.ram_gb * 1024 };
  const template = (os) => templates[os] || unsupported(`${os} (no Proxmox template configured)`);
  return {
    name: "proxmox",
    async create({ name, plan, os }) {
      const newid = await api("/cluster/nextid");
      await api(`${vm(template(os))}/clone`, { method: "POST", body: { newid: Number(newid), name, pool, full: 1 } });
      const s = spec(plan);
      await api(`${vm(newid)}/config`, { method: "PUT", body: { cores: s.cores, memory: s.memory, ipconfig0: "ip=dhcp", firewall: 1 } });
      await api(`${vm(newid)}/resize`, { method: "PUT", body: { disk: "scsi0", size: `${plan.disk_gb}G` } });
      await api(`${vm(newid)}/status/start`, { method: "POST" });
      return { providerId: String(newid), ipv4: null };
    },
    async resize(id, plan) {
      const s = spec(plan);
      await api(`${vm(id)}/config`, { method: "PUT", body: { cores: s.cores, memory: s.memory } });
      await api(`${vm(id)}/resize`, { method: "PUT", body: { disk: "scsi0", size: `${plan.disk_gb}G` } }); // absolute size: disks only grow
    },
    reboot: (id) => api(`${vm(id)}/status/reboot`, { method: "POST" }),
    powerOff: (id) => api(`${vm(id)}/status/stop`, { method: "POST" }),
    powerOn: (id) => api(`${vm(id)}/status/start`, { method: "POST" }),
    async reinstall(id, os) {
      // Re-clone the template into the same VM id.
      const cfg = await api(`${vm(id)}/config`);
      await api(`${vm(id)}/status/stop`, { method: "POST" });
      await api(`${vm(id)}?purge=1&destroy-unreferenced-disks=1`, { method: "DELETE" });
      await api(`${vm(template(os))}/clone`, { method: "POST", body: { newid: Number(id), name: cfg.name, pool, full: 1 } });
      await api(`${vm(id)}/config`, { method: "PUT", body: { cores: cfg.cores, memory: cfg.memory, ipconfig0: "ip=dhcp", firewall: 1 } });
      await api(`${vm(id)}/status/start`, { method: "POST" });
    },
    snapshot: async (id, name) => { const snap = name.replace(/[^\w-]/g, "_").slice(0, 40); await api(`${vm(id)}/snapshot`, { method: "POST", body: { snapname: snap } }); return snap; },
    remove: async (id) => { await api(`${vm(id)}/status/stop`, { method: "POST" }).catch(() => {}); await api(`${vm(id)}?purge=1`, { method: "DELETE" }); },
    async console(id) { const r = await api(`${vm(id)}/vncproxy`, { method: "POST", body: { websocket: 1 } }); return { kind: "proxmox-vnc", port: r.port, ticket: r.ticket }; },
  };
}

export function mockProvider(name) {
  return {
    name,
    async create() { return { providerId: crypto.randomUUID().slice(0, 8), ipv4: `203.0.113.${10 + Math.floor(Math.random() * 200)}`, rootPassword: "mock-root-password" }; },
    async resize() {}, async reboot() {}, async reinstall() {}, async powerOff() {}, async powerOn() {},
    async snapshot(_id, n) { return n; }, async remove() {},
    async console() { return { kind: "mock" }; },
  };
}

export function createProviders(cfg) {
  const p = cfg.providers;
  return {
    proxmox: p.proxmox.url && p.proxmox.tokenId ? proxmox(p.proxmox) : cfg.demo ? mockProvider("proxmox") : null,
    hetzner: p.hetzner.token ? hetzner(p.hetzner) : cfg.demo ? mockProvider("hetzner") : null,
    digitalocean: p.digitalocean.token ? digitalocean(p.digitalocean) : cfg.demo ? mockProvider("digitalocean") : null,
  };
}

// Pools shown in the UI → provider + location.
export const POOLS = {
  "Proxmox · Lagos": { provider: "proxmox", location: null },
  "Hetzner · Frankfurt": { provider: "hetzner", location: "fsn1" },
  "Hetzner · Helsinki": { provider: "hetzner", location: "hel1" },
  "Hetzner · Nuremberg": { provider: "hetzner", location: "nbg1" },
  "Hetzner · Falkenstein": { provider: "hetzner", location: "fsn1" },
  "DigitalOcean · London": { provider: "digitalocean", location: "lon1" },
};
