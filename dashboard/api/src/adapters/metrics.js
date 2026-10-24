// Host metrics from Prometheus (node-exporter + cAdvisor). Returns null when Prometheus isn't configured.
async function q(url, query) {
  const res = await fetch(`${url}/api/v1/query?query=${encodeURIComponent(query)}`, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`prometheus ${res.status}`);
  const j = await res.json();
  return j.data.result;
}
const one = (r) => (r[0] ? Number(r[0].value[1]) : null);

export async function hostMetrics(prometheusUrl) {
  if (!prometheusUrl) return null;
  const [cpu, cores, load, memUsed, memTotal, swap, diskUsed, diskTotal, netOut, diskGrowth] = await Promise.all([
    q(prometheusUrl, '100 * (1 - avg(rate(node_cpu_seconds_total{mode="idle"}[5m])))'),
    q(prometheusUrl, 'count(count by (cpu) (node_cpu_seconds_total{mode="idle"}))'),
    q(prometheusUrl, "node_load1 or node_load5 or node_load15"),
    q(prometheusUrl, "node_memory_MemTotal_bytes - node_memory_MemAvailable_bytes"),
    q(prometheusUrl, "node_memory_MemTotal_bytes"),
    q(prometheusUrl, "node_memory_SwapTotal_bytes - node_memory_SwapFree_bytes"),
    q(prometheusUrl, 'node_filesystem_size_bytes{mountpoint="/"} - node_filesystem_avail_bytes{mountpoint="/"}'),
    q(prometheusUrl, 'node_filesystem_size_bytes{mountpoint="/"}'),
    q(prometheusUrl, 'sum(rate(node_network_transmit_bytes_total{device!~"lo|veth.*|docker.*|br-.*"}[5m])) * 8'),
    q(prometheusUrl, 'deriv(node_filesystem_avail_bytes{mountpoint="/"}[1d]) * -86400'),
  ]);
  const loads = ["node_load1", "node_load5", "node_load15"].map((n) => Number(load.find((r) => r.metric.__name__ === n)?.value[1] ?? 0).toFixed(1));
  const cpuSeries = await fetch(`${prometheusUrl}/api/v1/query_range?query=${encodeURIComponent('100 * (1 - avg(rate(node_cpu_seconds_total{mode="idle"}[5m])))')}&start=${Math.floor(Date.now() / 1000) - 86400}&end=${Math.floor(Date.now() / 1000)}&step=1800`)
    .then((r) => r.json()).then((j) => j.data.result[0]?.values.map(([t, v]) => ({ t: t * 1000, v: Number(v) })) ?? []).catch(() => []);
  return {
    cpuPct: one(cpu), cores: one(cores), load: loads,
    memUsed: one(memUsed), memTotal: one(memTotal), swapUsed: one(swap),
    diskUsed: one(diskUsed), diskTotal: one(diskTotal), diskGrowthPerDay: one(diskGrowth),
    netOutBps: one(netOut), cpuSeries,
  };
}
