import { Redis } from "@upstash/redis"
import type { InternalNonceStore } from "@/lib/internal-service-auth"

const url = process.env.UPSTASH_REDIS_REST_URL
const token = process.env.UPSTASH_REDIS_REST_TOKEN
const redis = url && token ? new Redis({ url, token, retry: { retries: 1 }, signal: () => AbortSignal.timeout(1500) }) : null

/** Single-use atomic Redis store for internal service claim nonces. */
export const internalNonceStore: InternalNonceStore = {
  async consumeOnce(key: string, ttlSeconds: number) {
    if (!redis) {
      throw new Error("Internal service replay-protection storage is unavailable.")
    }
    const result = await redis.set(key, "1", { ex: ttlSeconds, nx: true })
    return result === "OK"
  },
}
