import { test } from "node:test";
import assert from "node:assert/strict";
import { runWebGuard } from "../src/lib/web-doctors.js";
import { scan, certOf } from "../src/lib/doctor/scan.js";

// A busy moment (a deploy on the server, a slow line) must not be reported as a broken website: connection errors
// and slow answers are tried again, while a real fault is still reported. Everything here is a fake network.
const GOOD_CERT = { validTo: new Date(Date.now() + 90 * 86_400_000).toISOString(), issuer: "Google Trust Services", error: null };
const resp = (status, body, headers = {}) => new Response(body, { status, headers });
const timedOut = () => ({ validTo: null, issuer: null, error: "ETIMEDOUT" });
const site = ({ tls, slowFirst = 0, downFirst = 0 } = {}) => {
  let homeCalls = 0;
  return {
    retryMs: 1,
    dns: { resolve4: async () => ["8.8.8.8"], resolve6: async () => [], resolveCname: async () => [] },
    tls,
    fetch: async (url) => {
      const u = new URL(url);
      if (u.protocol === "http:") return resp(301, "", { location: `https://${u.host}${u.pathname}` });
      if (u.pathname === "/") {
        homeCalls++;
        if (homeCalls <= downFirst) throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
        if (homeCalls <= slowFirst) await new Promise((r) => setTimeout(r, 3200));
        return resp(200, "<html><head><title>Shop</title></head><body>Hello</body></html>", { "content-type": "text/html" });
      }
      return resp(404, "no");
    },
  };
};

test("certificate: timeouts are tried again and never called an invalid certificate; a real fault still is", async () => {
  let n = 0;
  const flaky = await certOf({ retryMs: 1, tls: async () => (++n < 3 ? timedOut() : GOOD_CERT) }, "a.ng");
  assert.equal(flaky.error, null);
  assert.equal(n, 3);

  const never = await runWebGuard("busy.ng", { net: site({ tls: async () => timedOut() }) });
  assert.ok(!never.issues.some((i) => i.code === "cert_invalid"), never.issues.map((i) => i.code).join());

  const expired = await runWebGuard("old.ng", { net: site({ tls: async () => ({ validTo: null, issuer: null, error: "CERT_HAS_EXPIRED" }) }) });
  assert.ok(expired.issues.some((i) => i.code === "cert_invalid"));

  const doctor = await scan("busy.ng", { full: false, net: site({ tls: async () => timedOut() }) });
  assert.ok(!doctor.issues.some((i) => i.code === "ssl_invalid"));
  const doctorBad = await scan("old.ng", { full: false, net: site({ tls: async () => ({ error: "ERR_TLS_CERT_ALTNAME_INVALID" }) }) });
  assert.ok(doctorBad.issues.some((i) => i.code === "ssl_invalid"));
});

test("availability and speed: one dropped connection or one slow answer isn't a finding; a steady fault is", async () => {
  const blip = await runWebGuard("blip.ng", { net: site({ tls: async () => GOOD_CERT, downFirst: 1 }) });
  assert.ok(!blip.issues.some((i) => /^https_(down|none)$/.test(i.code)), blip.issues.map((i) => i.code).join());
  const down = await runWebGuard("down.ng", { net: site({ tls: async () => GOOD_CERT, downFirst: 99 }) });
  assert.ok(down.issues.some((i) => /^https_(down|none)$/.test(i.code)));

  const onceSlow = await scan("busy.ng", { full: false, net: site({ tls: async () => GOOD_CERT, slowFirst: 1 }) });
  assert.ok(!onceSlow.issues.some((i) => i.code === "slow_response"), onceSlow.issues.map((i) => i.code).join());
  assert.ok(onceSlow.responseMs < 3000);

  const alwaysSlow = await scan("slow.ng", { full: false, net: site({ tls: async () => GOOD_CERT, slowFirst: 99 }) });
  const slow = alwaysSlow.issues.find((i) => i.code === "slow_response");
  assert.ok(slow);
  assert.match(slow.description, /fastest of 3 tries/);
});
