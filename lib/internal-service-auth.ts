import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto"

export const INTERNAL_SERVICE_HEADER = "x-internal-service-key"
const TTL_SECONDS = 60
const serviceSecrets: Record<string, string | undefined> = {
  "admission-enquiry": process.env.INTERNAL_WHATSAPP_SECRET_ADMISSION_ENQUIRY,
  admissions: process.env.INTERNAL_WHATSAPP_SECRET_ADMISSIONS,
  "teacher-creation": process.env.INTERNAL_WHATSAPP_SECRET_TEACHER_CREATION,
  homework: process.env.INTERNAL_WHATSAPP_SECRET_HOMEWORK,
  notifications: process.env.INTERNAL_WHATSAPP_SECRET_NOTIFICATIONS,
  "payment-retry": process.env.INTERNAL_WHATSAPP_SECRET_PAYMENT_RETRY,
}

const ALLOWED_INTERNAL_ROUTES = new Set<string>(["/api/send-whatsapp", "/api/notify"])

export type InternalService = keyof typeof serviceSecrets
export type InternalClaims = { service: InternalService; schoolId: string; route: string; exp: number; nonce: string }
export interface InternalNonceStore {
  consumeOnce(key: string, ttlSeconds: number): Promise<boolean>
}

export type InternalVerifyResult =
  | { ok: true; claims: InternalClaims }
  | { ok: false; status: 401 | 503; reason: "invalid" | "replayed" | "unavailable" }

function defaultRouteForService(service: InternalService) {
  return service === "payment-retry" ? "/api/notify" : "/api/send-whatsapp"
}

function mac(secret: string, payload: string) {
  return createHmac("sha256", secret).update(payload).digest()
}

export function getInternalServiceHeaders(
  service: InternalService,
  schoolId: string,
  secretOverride?: string,
  routeOverride?: string,
) {
  const secret = secretOverride ?? serviceSecrets[service]
  const route = (routeOverride ?? defaultRouteForService(service)).trim()
  if (!secret || !schoolId.trim() || !route) throw new Error("Tenant-scoped internal WhatsApp authentication is not configured.")
  const payload = Buffer.from(
    JSON.stringify({ service, schoolId, route, exp: Math.floor(Date.now() / 1000) + TTL_SECONDS, nonce: randomBytes(16).toString("base64url") }),
  ).toString("base64url")
  const signature = mac(secret, payload).toString("base64url")
  return { "Content-Type": "application/json", [INTERNAL_SERVICE_HEADER]: `${payload}.${signature}` }
}

export function verifyInternalService(
  request: Request,
  allowed: readonly InternalService[],
  secretOverride?: string,
  expectedRoute?: string,
): InternalClaims | null {
  const token = request.headers.get(INTERNAL_SERVICE_HEADER)
  if (!token) return null
  const [payload, signature, extra] = token.split(".")
  if (!payload || !signature || extra) return null
  try {
    const parsed: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"))
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null
    const claims = parsed as Partial<InternalClaims>
    const now = Math.floor(Date.now() / 1000)

    if (
      typeof claims.service !== "string" ||
      !allowed.includes(claims.service as InternalService) ||
      typeof claims.schoolId !== "string" ||
      claims.schoolId.trim().length === 0 ||
      typeof claims.route !== "string" ||
      !ALLOWED_INTERNAL_ROUTES.has(claims.route) ||
      claims.route !== defaultRouteForService(claims.service as InternalService) ||
      typeof claims.exp !== "number" ||
      !Number.isFinite(claims.exp) ||
      claims.exp < now ||
      claims.exp > now + TTL_SECONDS + 5 ||
      typeof claims.nonce !== "string" ||
      claims.nonce.trim().length === 0
    ) {
      return null
    }
    if (expectedRoute) {
      if (!ALLOWED_INTERNAL_ROUTES.has(expectedRoute) || claims.route !== expectedRoute) return null
      try {
        const pathname = new URL(request.url, "http://localhost").pathname
        if (pathname !== expectedRoute) return null
      } catch {
        return null
      }
    }
    const secret = secretOverride ?? serviceSecrets[claims.service]
    if (!secret) return null
    const expected = mac(secret, payload)
    const supplied = Buffer.from(signature, "base64url")
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null
    return claims as InternalClaims
  } catch { return null }
}

export async function verifyAndConsumeInternalService(
  request: Request,
  allowed: readonly InternalService[],
  options: {
    store: InternalNonceStore
    secretOverride?: string
    expectedRoute?: string
    nowSeconds?: number
  },
): Promise<InternalVerifyResult> {
  const claims = verifyInternalService(request, allowed, options.secretOverride, options.expectedRoute)
  if (!claims) {
    return { ok: false, status: 401, reason: "invalid" }
  }

  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000)
  const ttlSeconds = Math.max(1, Math.min(TTL_SECONDS + 5, claims.exp - now + 5))
  const digest = createHash("sha256")
    .update(JSON.stringify([claims.service, claims.schoolId, claims.route, claims.nonce]))
    .digest("hex")
  const key = `naysha:whatsapp:internal-nonce:${claims.service}:${claims.schoolId}:${digest}`

  try {
    const firstUse = await options.store.consumeOnce(key, ttlSeconds)
    if (!firstUse) {
      return { ok: false, status: 401, reason: "replayed" }
    }
    return { ok: true, claims }
  } catch {
    // Fail closed if atomic nonce replay protection is unavailable
    return { ok: false, status: 503, reason: "unavailable" }
  }
}

export function internalTenantMatches(claims: InternalClaims | null, schoolId: string | null | undefined) {
  return !!claims && !!schoolId && claims.schoolId === schoolId
}

export async function postInternalWhatsApp(
  url: string,
  payload: Record<string, unknown>,
  options: { service: InternalService; schoolId: string; fetchImpl?: typeof fetch; secretOverride?: string },
) {
  try {
    let route = defaultRouteForService(options.service)
    try {
      route = new URL(url, "http://localhost").pathname
    } catch {
      route = defaultRouteForService(options.service)
    }
    const response = await (options.fetchImpl || fetch)(url, {
      method: "POST",
      headers: getInternalServiceHeaders(options.service, options.schoolId, options.secretOverride, route),
      body: JSON.stringify(payload),
    })
    const json = await response.json().catch(() => null)
    const success = response.ok && json?.success === true && (json?.notificationStatus === undefined || json?.notificationStatus === "sent")
    return { success, status: response.status, json, error: success ? null : json?.error || json?.whatsappError || `WhatsApp notification failed (HTTP ${response.status}).` }
  } catch (error) {
    return { success: false, status: null, json: null, error: error instanceof Error ? error.message : "WhatsApp notification failed." }
  }
}
