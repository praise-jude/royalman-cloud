import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { resellerClub } from "../src/lib/registrar.js";

// ResellerClub's balance call is replaced by a stand-in answering with the response seen on 2026-11-09.
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const answer = (body) => { globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => JSON.stringify(body) }); };
const seen = { sellingcurrencysymbol: "NGN", sellingcurrencybalance: 13.34, sellingcurrencylockedbalance: 0.0 };

test("balance uses the currency the account really holds when it is configured", async () => {
  answer(seen);
  const b = await resellerClub({ userId: "1", apiKey: "k", balanceCurrency: "USD" }).balance();
  assert.deepEqual(b, { available: 13.34, total: 13.34, locked: 0, currency: "USD" });
});

test("without the setting, the reported currency is kept", async () => {
  answer(seen);
  assert.equal((await resellerClub({ userId: "1", apiKey: "k" }).balance()).currency, "NGN");
});
