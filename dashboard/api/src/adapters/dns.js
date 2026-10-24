// Read-only DNS + TLS diagnosis. This module only ever *reads* DNS; the dashboard never edits records.
import { Resolver } from "node:dns/promises";
import tls from "node:tls";

async function withResolver(server, fn) {
  const r = new Resolver({ timeout: 3000, tries: 1 });
  r.setServers([server]);
  try { return await fn(r); } catch (e) { return e.code === "ENODATA" || e.code === "ENOTFOUND" ? [] : null; }
}

async function findCaa(r, host) {
  const labels = host.split(".");
  for (let i = 0; i < labels.length - 1; i++) {
    const name = labels.slice(i).join(".");
    const recs = await r.resolveCaa(name).catch(() => []);
    if (recs.length) return { name, recs };
  }
  return { name: host, recs: [] };
}

export function tlsInfo(host, port = 443) {
  return new Promise((resolve) => {
    const sock = tls.connect({ host, port, servername: host, timeout: 5000, rejectUnauthorized: false }, () => {
      const c = sock.getPeerCertificate();
      sock.end();
      if (!c?.valid_to) return resolve(null);
      const validTo = new Date(c.valid_to);
      resolve({ validTo: validTo.toISOString(), daysLeft: Math.floor((validTo - Date.now()) / 86400000), issuer: c.issuer?.O || c.issuer?.CN || "", authorized: sock.authorized, error: sock.authorizationError || null });
    });
    sock.on("error", (e) => resolve({ error: e.code || e.message }));
    sock.on("timeout", () => { sock.destroy(); resolve({ error: "timeout" }); });
  });
}

export async function diagnose(host, { resolvers, expectV4, expectV6, acmeDns01 = false, isPrivate = false }) {
  const per = await Promise.all(resolvers.map(async (s) => ({
    server: s,
    a: await withResolver(s, (r) => r.resolve4(host)),
    aaaa: await withResolver(s, (r) => r.resolve6(host)),
  })));
  const primary = new Resolver({ timeout: 3000, tries: 1 });
  primary.setServers([resolvers[0]]);
  const caa = await findCaa(primary, host).catch(() => ({ name: host, recs: [] }));
  const acme = acmeDns01 ? await withResolver(resolvers[0], (r) => r.resolveTxt(`_acme-challenge.${host}`)) : null;
  const ssl = isPrivate ? null : await tlsInfo(host);

  const a = per.find((p) => p.a?.length)?.a || [];
  const aaaa = per.find((p) => p.aaaa?.length)?.aaaa || [];
  const agree = per.filter((p) => p.a && expectV4 && p.a.includes(expectV4)).length;
  const records = [];
  const rec = (type, name, value, ok, label) => records.push({ type, name, value, status: ok === true ? "ok" : ok === false ? "bad" : "warn", ok: label });

  if (isPrivate) {
    rec("A", host, a.join(", ") || "(no public record)", a.length === 0 ? true : null, a.length === 0 ? "✓ private (split DNS / VPN only)" : "! has a public record");
  } else {
    rec("A", host, a.join(", ") || "(not found)", a.length ? (expectV4 ? a.includes(expectV4) : null) : false,
      !a.length ? "✕ missing" : !expectV4 ? "? set SERVER_IPV4 to compare" : a.includes(expectV4) ? "✓ matches" : `✕ expected ${expectV4}`);
    if (expectV6 || aaaa.length) rec("AAAA", host, aaaa.join(", ") || "(not found)", expectV6 ? aaaa.includes(expectV6) : null,
      expectV6 ? (aaaa.includes(expectV6) ? "✓ matches" : `✕ expected ${expectV6}`) : "? set SERVER_IPV6 to compare");
  }
  if (acmeDns01) rec("TXT", `_acme-challenge.${host}`, acme?.length ? acme.flat().join(" ") : "(not found)", !!acme?.length, acme?.length ? "✓ present" : "✕ missing");
  const le = caa.recs.some((r) => (r.issue || "").includes("letsencrypt.org"));
  rec("CAA", caa.name, caa.recs.map((r) => `0 issue "${r.issue ?? r.issuewild ?? ""}"`).join(", ") || "(none)", caa.recs.length ? le : null,
    !caa.recs.length ? "! none (any CA may issue)" : le ? "✓ present" : "✕ Let's Encrypt not allowed");

  const bad = records.filter((r) => r.status === "bad");
  let dns = "OK";
  if (isPrivate) dns = "Private";
  else if (!a.length) dns = "No record";
  else if (bad.some((r) => r.type === "TXT")) dns = "TXT missing";
  else if (bad.length) dns = "Mismatch";
  else if (expectV4 && agree < resolvers.length) dns = "Propagating";

  let summary;
  if (isPrivate) summary = "Private name: reachable only over WireGuard (split DNS). No public record is expected.";
  else if (dns === "OK") summary = `Records resolve to ${expectV4 || a[0]} from ${agree || per.filter((p) => p.a?.length).length} of ${resolvers.length} public resolvers.`;
  else if (dns === "TXT missing") summary = "The A record is correct, but the _acme-challenge TXT record for DNS-01 is missing, so renewal fails. Add it at your registrar — this dashboard won't change DNS for you.";
  else if (dns === "Propagating") summary = `Only ${agree} of ${resolvers.length} resolvers return ${expectV4} so far. Wait for the TTL to expire.`;
  else summary = `${bad.map((r) => `${r.type} ${r.ok}`).join("; ")}. Fix it at your registrar — this dashboard won't change DNS for you.`;

  let sslLabel = "Pending";
  if (isPrivate) sslLabel = "Internal CA";
  else if (ssl?.daysLeft !== undefined) sslLabel = ssl.daysLeft < 0 ? "Expired" : ssl.daysLeft <= 14 ? `Renews ${ssl.daysLeft}d` : `Valid · ${ssl.daysLeft}d`;
  else if (ssl?.error) sslLabel = "No TLS";

  return { host, dns, summary, records, ssl, sslLabel, resolvers: per.map((p) => ({ server: p.server, a: p.a })) };
}
