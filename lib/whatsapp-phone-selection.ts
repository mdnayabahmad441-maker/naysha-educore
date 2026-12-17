import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto"

export type WhatsAppPhoneChoice = {
  id: string
  display_phone_number?: string
  verified_name?: string
  is_on_biz_app?: boolean
}

export type PendingPhoneSelection = {
  userId: string
  schoolId: string
  wabaId: string
  stateHash: string
  encryptedToken: string
  phones: WhatsAppPhoneChoice[]
  preferredPhoneId?: string
  createdAt: number
}

export interface PhoneSelectionStore {
  set(key: string, value: unknown, ttlSeconds: number, onlyIfAbsent?: boolean): Promise<boolean>
  get<T>(key: string): Promise<T | null>
  consume<T>(key: string): Promise<T | null>
}

const PREFIX = "naysha:whatsapp:phone-selection:"
export const PHONE_SELECTION_TTL_SECONDS = 300

export function phoneSelectionKey(state: string) {
  return `${PREFIX}${createHash("sha256").update(state).digest("hex")}`
}

export function resolveSelectedWaba(suppliedWabaId: string | undefined, grantedWabaIds: string[]) {
  const unique = [...new Set(grantedWabaIds.filter(Boolean))]
  if (suppliedWabaId) {
    if (unique.length > 0 && !unique.includes(suppliedWabaId)) throw new Error("The selected WhatsApp Business Account was not granted to this signup.")
    return suppliedWabaId
  }
  if (unique.length !== 1) throw new Error("Meta did not identify one unambiguous WhatsApp Business Account. Restart signup and select the intended account.")
  return unique[0]
}

export function getPhoneChoices(phones: WhatsAppPhoneChoice[], suppliedPhoneId?: string) {
  if (!suppliedPhoneId) return phones
  const selected = phones.find(phone => phone.id === suppliedPhoneId)
  if (!selected) throw new Error("The phone selected in Meta does not belong to the selected WhatsApp Business Account.")
  return [selected]
}

export type WhatsAppTokenContext = { stateHash: string; userId: string; schoolId: string; wabaId: string }

export function signupStateHash(state: string) { return createHash("sha256").update(state, "utf8").digest("hex") }

function tokenAad(context: WhatsAppTokenContext) {
  if (!context.stateHash || !context.userId || !context.schoolId || !context.wabaId) throw new Error("WhatsApp token context is incomplete.")
  return Buffer.from(JSON.stringify(["naysha-wa-token-v1", context.stateHash, context.userId, context.schoolId, context.wabaId]), "utf8")
}

export function encryptWhatsAppToken(token: string, appSecret: string, appId: string, context: WhatsAppTokenContext) {
  const key = Buffer.from(hkdfSync("sha256", appSecret, appId, "naysha-whatsapp-onboarding-token-v1", 32))
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", key, iv)
  cipher.setAAD(tokenAad(context))
  const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()])
  return [iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ciphertext.toString("base64url")].join(".")
}

export function decryptWhatsAppToken(value: string, appSecret: string, appId: string, context: WhatsAppTokenContext) {
  const [ivText, tagText, ciphertextText, extra] = value.split(".")
  if (!ivText || !tagText || !ciphertextText || extra) throw new Error("Pending WhatsApp selection is invalid.")
  const key = Buffer.from(hkdfSync("sha256", appSecret, appId, "naysha-whatsapp-onboarding-token-v1", 32))
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivText, "base64url"))
  decipher.setAAD(tokenAad(context))
  decipher.setAuthTag(Buffer.from(tagText, "base64url"))
  return Buffer.concat([decipher.update(Buffer.from(ciphertextText, "base64url")), decipher.final()]).toString("utf8")
}

export async function listWhatsAppPhoneNumbers(
  graphBase: string,
  wabaId: string,
  accessToken: string,
  fetchImpl: typeof fetch = fetch,
) {
  const base = new URL(graphBase)
  const expectedPath = `${base.pathname}/${encodeURIComponent(wabaId)}/phone_numbers`
  const first = new URL(`${graphBase}/${encodeURIComponent(wabaId)}/phone_numbers`)
  first.searchParams.set("fields", "id,display_phone_number,verified_name")
  let next: URL | null = first
  const phones: WhatsAppPhoneChoice[] = []
  const seen = new Set<string>()

  while (next) {
    if (next.origin !== base.origin || next.pathname !== expectedPath) throw new Error("Meta returned an unexpected phone-list page URL.")
    if (seen.has(next.href) || seen.size >= 50) throw new Error("Meta phone-number pagination is invalid or exceeds the safety limit.")
    seen.add(next.href)
    const currentUrl: URL = next
    const response: Response = await fetchImpl(currentUrl, { headers: { Authorization: `Bearer ${accessToken}` }, cache: "no-store" })
    const data: any = await response.json().catch(() => null)
    if (!response.ok || !Array.isArray(data?.data)) throw new Error("Meta could not list the WhatsApp phone numbers for this account.")
    for (const item of data.data) {
      if (typeof item?.id !== "string" || !item.id) throw new Error("Meta returned an invalid phone-number entry.")
      if (!phones.some(phone => phone.id === item.id)) phones.push({
        id: item.id,
        display_phone_number: typeof item.display_phone_number === "string" ? item.display_phone_number : undefined,
        verified_name: typeof item.verified_name === "string" ? item.verified_name : undefined,
      })
    }
    if (typeof data?.paging?.next === "string") next = new URL(data.paging.next)
    else next = null
  }
  return phones
}

export async function confirmPhoneSelection(
  store: PhoneSelectionStore,
  state: string,
  expected: { userId: string; schoolId: string },
  phoneId: string,
  now = Date.now(),
) {
  const key = phoneSelectionKey(state)
  const pending = await store.get<PendingPhoneSelection>(key)
  if (!pending || now - pending.createdAt > PHONE_SELECTION_TTL_SECONDS * 1000 || pending.createdAt > now) return { ok: false as const, reason: "expired" as const }
  if (pending.userId !== expected.userId || pending.schoolId !== expected.schoolId) return { ok: false as const, reason: "mismatch" as const }
  const phone = pending.phones.find(item => item.id === phoneId)
  if (!phone || (pending.preferredPhoneId && pending.preferredPhoneId !== phoneId)) return { ok: false as const, reason: "not_available" as const }
  const confirmKey = `${key}:confirmed`
  const created = await store.set(confirmKey, { userId: expected.userId, schoolId: expected.schoolId, phoneId, createdAt: now }, PHONE_SELECTION_TTL_SECONDS, true)
  if (created) return { ok: true as const, phone }
  const existing = await store.get<{ userId: string; schoolId: string; phoneId: string }>(confirmKey)
  if (existing?.userId === expected.userId && existing.schoolId === expected.schoolId && existing.phoneId === phoneId) return { ok: true as const, phone }
  return { ok: false as const, reason: "already_confirmed" as const }
}
