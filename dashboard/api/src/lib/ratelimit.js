// Token bucket: `ratePerMin` tokens refill per minute, burst = ratePerMin.
// Redis-backed (shared, atomic Lua) when REDIS_URL is set; in-memory otherwise.
const LUA = `
local key, rate, now = KEYS[1], tonumber(ARGV[1]), tonumber(ARGV[2])
local b = redis.call('HMGET', key, 't', 'ts')
local tokens, ts = tonumber(b[1]) or rate, tonumber(b[2]) or now
tokens = math.min(rate, tokens + (now - ts) * rate / 60000)
local ok = 0
if tokens >= 1 then tokens = tokens - 1; ok = 1 end
redis.call('HSET', key, 't', tokens, 'ts', now)
redis.call('PEXPIRE', key, 120000)
return {ok, math.ceil((1 - tokens) * 60000 / rate)}
`;

export function createLimiter(redis) {
  const mem = new Map();
  return {
    // → { ok, retryAfterSec }
    async take(id, ratePerMin, now = Date.now()) {
      if (redis) {
        const [ok, waitMs] = await redis.eval(LUA, 1, `rl:${id}`, ratePerMin, now);
        return { ok: ok === 1, retryAfterSec: Math.max(1, Math.ceil(waitMs / 1000)) };
      }
      const b = mem.get(id) || { tokens: ratePerMin, ts: now };
      b.tokens = Math.min(ratePerMin, b.tokens + ((now - b.ts) * ratePerMin) / 60000);
      b.ts = now;
      const ok = b.tokens >= 1;
      if (ok) b.tokens -= 1;
      mem.set(id, b);
      return { ok, retryAfterSec: Math.max(1, Math.ceil(((1 - b.tokens) * 60000) / ratePerMin / 1000)) };
    },
  };
}
