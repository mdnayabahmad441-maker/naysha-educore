import { Redis } from "@upstash/redis"
import type { PhoneSelectionStore } from "@/lib/whatsapp-phone-selection"

const url = process.env.UPSTASH_REDIS_REST_URL
const token = process.env.UPSTASH_REDIS_REST_TOKEN
const redis = url && token ? new Redis({ url, token, retry: { retries: 1 }, signal: () => AbortSignal.timeout(1500) }) : null

export const whatsappPhoneSelectionStore: PhoneSelectionStore = {
  async set(key, value, ttlSeconds, onlyIfAbsent = false) {
    if (!redis) throw new Error("Secure WhatsApp onboarding state storage is unavailable.")
    const result = onlyIfAbsent
      ? await redis.set(key, value, { ex: ttlSeconds, nx: true })
      : await redis.set(key, value, { ex: ttlSeconds })
    return result === "OK"
  },
  async get<T>(key: string) {
    if (!redis) throw new Error("Secure WhatsApp onboarding state storage is unavailable.")
    return redis.get<T>(key)
  },
  async consume<T>(key: string) {
    if (!redis) throw new Error("Secure WhatsApp onboarding state storage is unavailable.")
    return redis.getdel<T>(key)
  },
}
