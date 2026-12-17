import { Redis } from "@upstash/redis"
import type { SingleUseStateStore, SignupStateRecord } from "@/lib/whatsapp-onboarding-state"

const url = process.env.UPSTASH_REDIS_REST_URL
const token = process.env.UPSTASH_REDIS_REST_TOKEN
const redis = url && token ? new Redis({ url, token, retry: { retries: 1 }, signal: () => AbortSignal.timeout(1500) }) : null

export const whatsappStateStore: SingleUseStateStore = {
  async set(key, value, ttlSeconds) {
    if (!redis) throw new Error("Secure WhatsApp onboarding state storage is unavailable.")
    return (await redis.set(key, value, { ex: ttlSeconds, nx: true })) === "OK"
  },
  async consume(key) {
    if (!redis) throw new Error("Secure WhatsApp onboarding state storage is unavailable.")
    return await redis.getdel<SignupStateRecord>(key)
  },
}

