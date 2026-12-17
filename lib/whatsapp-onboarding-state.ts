import { createHash, randomBytes } from "node:crypto"

export type SignupStateRecord = {
  userId: string
  schoolId: string
  createdAt: number
}

export interface SingleUseStateStore {
  set(key: string, value: SignupStateRecord, ttlSeconds: number): Promise<boolean>
  consume(key: string): Promise<SignupStateRecord | null>
}

const STATE_TTL_SECONDS = 600
const STATE_PREFIX = "naysha:whatsapp:signup-state:"

function stateKey(state: string) {
  return `${STATE_PREFIX}${createHash("sha256").update(state).digest("hex")}`
}

export async function createSignupState(
  store: SingleUseStateStore,
  record: Omit<SignupStateRecord, "createdAt">,
  now = Date.now(),
) {
  const state = randomBytes(32).toString("base64url")
  const created = await store.set(stateKey(state), { ...record, createdAt: now }, STATE_TTL_SECONDS)
  if (!created) throw new Error("Could not start WhatsApp onboarding. Please try again.")
  return { state, maxAge: STATE_TTL_SECONDS }
}

export async function consumeSignupState(
  store: SingleUseStateStore,
  state: string,
  expected: { userId: string; schoolId: string },
  now = Date.now(),
) {
  if (!state || state.length > 128) return { ok: false as const, reason: "missing" as const }
  const record = await store.consume(stateKey(state))
  if (!record) return { ok: false as const, reason: "missing_or_replayed" as const }
  if (now - record.createdAt > STATE_TTL_SECONDS * 1000 || record.createdAt > now) {
    return { ok: false as const, reason: "expired" as const }
  }
  if (record.userId !== expected.userId || record.schoolId !== expected.schoolId) {
    return { ok: false as const, reason: "mismatch" as const }
  }
  return { ok: true as const }
}

