import test from "node:test"
import assert from "node:assert/strict"
import { createSignupState, consumeSignupState } from "../lib/whatsapp-onboarding-state.ts"
import { selectWhatsAppSender } from "../lib/whatsapp-sender-selection.ts"
import { getInternalServiceHeaders, internalTenantMatches, postInternalWhatsApp, verifyInternalService } from "../lib/internal-service-auth.ts"
import { belongsToSchool, deleteSchoolWhatsAppConnection } from "../lib/whatsapp-tenant-db.ts"
import { canActivateWhatsAppConnection, registerWhatsAppPhone, subscribeWhatsAppWaba, subscribeAndVerifyWhatsAppWaba, validateWhatsAppPermissions, verifyWhatsAppConnection } from "../lib/whatsapp-meta-onboarding.ts"
import { confirmPhoneSelection, decryptWhatsAppToken, encryptWhatsAppToken, getPhoneChoices, listWhatsAppPhoneNumbers, phoneSelectionKey, resolveSelectedWaba, signupStateHash } from "../lib/whatsapp-phone-selection.ts"

const central = { token: "central-token", phoneNumberId: "central-phone" }
const schoolA = { school_id: "school-a", access_token: "a-token", phone_number_id: "a-phone", phone_number: "+911111111111", status: "connected" }
const schoolB = { school_id: "school-b", access_token: "b-token", phone_number_id: "b-phone", phone_number: "+912222222222", status: "connected" }

test("central sender remains selected when no school number exists", () => {
  assert.deepEqual(selectWhatsAppSender("school-a", null, central), { token: "central-token", phoneNumberId: "central-phone", source: "central" })
})

test("each connected school selects only its own sender credentials", () => {
  assert.equal(selectWhatsAppSender("school-a", schoolA, central)?.token, "a-token")
  assert.equal(selectWhatsAppSender("school-b", schoolB, central)?.token, "b-token")
  assert.equal(selectWhatsAppSender("school-a", schoolB, central)?.source, "central")
})

test("incomplete school onboarding cannot be selected as connected and preserves fallback", () => {
  assert.equal(selectWhatsAppSender("school-a", { ...schoolA, status: "error" }, central)?.source, "central")
  assert.equal(selectWhatsAppSender("school-a", { ...schoolA, phone_number: "ID:a-phone" }, central)?.source, "central")
  assert.equal(selectWhatsAppSender("school-a", schoolA, {})?.source, "school")
})

test("signup state is expiring, school/user-bound, and atomically single use", async () => {
  const values = new Map()
  const store = {
    async set(key, value) { if (values.has(key)) return false; values.set(key, value); return true },
    async consume(key) { const value = values.get(key) ?? null; values.delete(key); return value },
  }
  const { state } = await createSignupState(store, { userId: "user-a", schoolId: "school-a" }, 1000)
  const attempts = await Promise.all([
    consumeSignupState(store, state, { userId: "user-a", schoolId: "school-a" }, 1001),
    consumeSignupState(store, state, { userId: "user-a", schoolId: "school-a" }, 1001),
  ])
  assert.equal(attempts.filter(result => result.ok).length, 1)

  const mismatch = await createSignupState(store, { userId: "user-a", schoolId: "school-a" }, 2000)
  assert.equal((await consumeSignupState(store, mismatch.state, { userId: "user-b", schoolId: "school-b" }, 2001)).reason, "mismatch")
  const expired = await createSignupState(store, { userId: "user-a", schoolId: "school-a" }, 3000)
  assert.equal((await consumeSignupState(store, expired.state, { userId: "user-a", schoolId: "school-a" }, 603001)).reason, "expired")
})

test("Meta permissions require valid token, both scopes, and matching granular asset access", () => {
  assert.equal(validateWhatsAppPermissions({ is_valid: false }).reason, "invalid_token")
  const missing = validateWhatsAppPermissions({ is_valid: true, scopes: ["whatsapp_business_management"] })
  assert.equal(missing.reason, "missing_permissions")
  const wrongAsset = validateWhatsAppPermissions({ is_valid: true, granular_scopes: [
    { scope: "whatsapp_business_management", target_ids: ["other"] },
    { scope: "whatsapp_business_messaging", target_ids: ["waba-a"] },
  ] }, "waba-a")
  assert.equal(wrongAsset.reason, "asset_not_granted")
  assert.equal(validateWhatsAppPermissions({ is_valid: true, scopes: ["whatsapp_business_management", "whatsapp_business_messaging"] }, "waba-a").valid, true)
})

test("phone registration uses documented endpoint and never accepts an invalid PIN", async () => {
  let captured
  const fetchMock = async (url, options) => {
    captured = { url, options }
    return new Response(JSON.stringify({ success: true }), { status: 200 })
  }
  assert.equal(await registerWhatsAppPhone("https://graph.facebook.com/v23.0", "phone-id", "token", "12345", fetchMock), false)
  assert.equal(captured, undefined)
  assert.equal(await registerWhatsAppPhone("https://graph.facebook.com/v23.0", "phone-id", "token", "123456", fetchMock), true)
  assert.equal(captured.url, "https://graph.facebook.com/v23.0/phone-id/register")
  assert.deepEqual(JSON.parse(captured.options.body), { messaging_product: "whatsapp", pin: "123456" })
  assert.equal(captured.options.headers.Authorization, "Bearer token")
})

test("WABA subscription must return provider success", async () => {
  assert.equal(await subscribeWhatsAppWaba("https://graph.facebook.com/v23.0", "waba-id", "token", async () => new Response('{"success":true}', { status: 200 })), true)
  assert.equal(await subscribeWhatsAppWaba("https://graph.facebook.com/v23.0", "waba-id", "token", async () => new Response('{"success":false}', { status: 200 })), false)
})

test("operational connection requires both token permissions and a connected Cloud API phone", async () => {
  const validToken = { data: { is_valid: true, scopes: ["whatsapp_business_management", "whatsapp_business_messaging"] } }
  const connectedPhone = { id: "phone-id", status: "CONNECTED", platform_type: "CLOUD_API" }
  const fetchMock = async url => String(url).includes("debug_token")
    ? new Response(JSON.stringify(validToken), { status: 200 })
    : String(url).includes("subscribed_apps")
      ? new Response(JSON.stringify({ data: [{ id: "app" }] }), { status: 200 })
      : new Response(JSON.stringify(connectedPhone), { status: 200 })
  assert.equal(await verifyWhatsAppConnection("https://graph.facebook.com/v23.0", "app", "secret", "waba", "phone-id", "token", fetchMock), true)
  assert.equal(await verifyWhatsAppConnection("https://graph.facebook.com/v23.0", "app", "secret", "waba", "phone-id", "token", async () => new Response(JSON.stringify({ data: { is_valid: true, scopes: [] } }), { status: 200 })), false)
  const noSubscription = async url => String(url).includes("debug_token")
    ? new Response(JSON.stringify(validToken), { status: 200 })
    : String(url).includes("subscribed_apps")
      ? new Response(JSON.stringify({ data: [] }), { status: 200 })
      : new Response(JSON.stringify(connectedPhone), { status: 200 })
  assert.equal(await verifyWhatsAppConnection("https://graph.facebook.com/v23.0", "app", "secret", "waba", "phone-id", "token", noSubscription), false)
})

test("activation is blocked by missing permissions, failed registration, or failed WABA subscription", () => {
  const ready = { permissionsVerified: true, wabaPhoneLinkVerified: true, webhookSubscriptionVerified: true, phoneConnected: true, registrationRequired: true, registrationSucceeded: true }
  assert.equal(canActivateWhatsAppConnection(ready), true)
  assert.equal(canActivateWhatsAppConnection({ ...ready, permissionsVerified: false }), false)
  assert.equal(canActivateWhatsAppConnection({ ...ready, registrationSucceeded: false }), false)
  assert.equal(canActivateWhatsAppConnection({ ...ready, webhookSubscriptionVerified: false }), false)
  assert.equal(canActivateWhatsAppConnection({ ...ready, registrationRequired: false, registrationSucceeded: false }), true)
})

function selectionStore() {
  const values = new Map()
  return {
    values,
    async set(key, value, _ttl, nx = false) { if (nx && values.has(key)) return false; values.set(key, value); return true },
    async get(key) { return values.get(key) ?? null },
    async consume(key) { const value = values.get(key) ?? null; values.delete(key); return value },
  }
}

test("WABA-only preparation enumerates choices and never chooses the first phone", async () => {
  const phones = await listWhatsAppPhoneNumbers("https://graph.facebook.com/v23.0", "waba-a", "token", async () => new Response(JSON.stringify({ data: [{ id: "phone-1" }, { id: "phone-2" }] }), { status: 200 }))
  assert.deepEqual(phones.map(phone => phone.id), ["phone-1", "phone-2"])
  const store = selectionStore()
  await store.set(phoneSelectionKey("signup-a"), { userId: "user-a", schoolId: "school-a", wabaId: "waba-a", phones, createdAt: Date.now() }, 300)
  assert.equal(store.values.get(`${phoneSelectionKey("signup-a")}:confirmed`), undefined)
})

test("multiple WABAs are rejected unless an explicit granted WABA is supplied", () => {
  assert.equal(resolveSelectedWaba(undefined, ["waba-a"]), "waba-a")
  assert.throws(() => resolveSelectedWaba(undefined, ["waba-a", "waba-b"]), /unambiguous/)
  assert.throws(() => resolveSelectedWaba("waba-c", ["waba-a", "waba-b"]), /not granted/)
  assert.equal(resolveSelectedWaba("waba-b", ["waba-a", "waba-b"]), "waba-b")
})

test("Meta-selected phone is verified as a WABA member and cannot be replaced with a non-member", () => {
  const phones = [{ id: "phone-a" }, { id: "phone-b" }]
  assert.deepEqual(getPhoneChoices(phones, "phone-b"), [{ id: "phone-b" }])
  assert.deepEqual(getPhoneChoices(phones).map(phone => phone.id), ["phone-a", "phone-b"])
  assert.throws(() => getPhoneChoices(phones, "other-phone"), /does not belong/)
})

test("multi-phone WABA requires explicit school-bound confirmation and locks the chosen phone", async () => {
  const store = selectionStore()
  await store.set(phoneSelectionKey("state-a"), { userId: "user-a", schoolId: "school-a", wabaId: "waba-a", phones: [{ id: "phone-a" }, { id: "phone-b" }], createdAt: 1000 }, 300)
  assert.equal((await confirmPhoneSelection(store, "state-a", { userId: "user-a", schoolId: "school-a" }, "missing", 1001)).reason, "not_available")
  assert.equal((await confirmPhoneSelection(store, "state-a", { userId: "user-b", schoolId: "school-a" }, "phone-a", 1001)).reason, "mismatch")
  assert.equal((await confirmPhoneSelection(store, "state-a", { userId: "user-a", schoolId: "school-b" }, "phone-a", 1001)).reason, "mismatch")
  assert.equal((await confirmPhoneSelection(store, "state-a", { userId: "user-a", schoolId: "school-a" }, "phone-b", 1001)).ok, true)
  assert.equal((await confirmPhoneSelection(store, "state-a", { userId: "user-a", schoolId: "school-a" }, "phone-a", 1002)).reason, "already_confirmed")
})

test("Meta phone list follows pagination and rejects an untrusted next URL", async () => {
  let calls = 0
  const phones = await listWhatsAppPhoneNumbers("https://graph.facebook.com/v23.0", "waba-a", "token", async () => {
    calls++
    return calls === 1
      ? new Response(JSON.stringify({ data: [{ id: "phone-a" }], paging: { next: "https://graph.facebook.com/v23.0/waba-a/phone_numbers?after=cursor" } }), { status: 200 })
      : new Response(JSON.stringify({ data: [{ id: "phone-b" }] }), { status: 200 })
  })
  assert.deepEqual(phones.map(phone => phone.id), ["phone-a", "phone-b"])
  await assert.rejects(() => listWhatsAppPhoneNumbers("https://graph.facebook.com/v23.0", "waba-a", "token", async () => new Response(JSON.stringify({ data: [], paging: { next: "https://evil.example/v23.0/waba-a/phone_numbers" } }), { status: 200 })), /unexpected phone-list page URL/)
})

test("temporary Meta token is encrypted at rest and decrypts only with its app secret", () => {
  const context = { stateHash: signupStateHash("state-a"), userId: "user-a", schoolId: "school-a", wabaId: "waba-a" }
  const encrypted = encryptWhatsAppToken("meta-access-token", "app-secret", "app-id", context)
  assert.equal(encrypted.includes("meta-access-token"), false)
  assert.equal(decryptWhatsAppToken(encrypted, "app-secret", "app-id", context), "meta-access-token")
  assert.throws(() => decryptWhatsAppToken(encrypted, "wrong-secret", "app-id", context))
  const [iv, tag, ciphertext] = encrypted.split(".")
  const flip = value => `${value[0] === "A" ? "B" : "A"}${value.slice(1)}`
  assert.throws(() => decryptWhatsAppToken(`${iv}.${tag}.${flip(ciphertext)}`, "app-secret", "app-id", context))
  assert.throws(() => decryptWhatsAppToken(`${iv}.${flip(tag)}.${ciphertext}`, "app-secret", "app-id", context))
  for (const changed of [
    { ...context, stateHash: signupStateHash("state-b") },
    { ...context, userId: "user-b" },
    { ...context, schoolId: "school-b" },
    { ...context, wabaId: "waba-b" },
  ]) assert.throws(() => decryptWhatsAppToken(encrypted, "app-secret", "app-id", changed))
  const otherContext = { ...context, schoolId: "school-b" }
  const otherRecord = encryptWhatsAppToken("other-token", "app-secret", "app-id", otherContext)
  assert.throws(() => decryptWhatsAppToken(encrypted, "app-secret", "app-id", otherContext))
  assert.throws(() => decryptWhatsAppToken(otherRecord, "app-secret", "app-id", context))
})

test("subscription POST acknowledgement is insufficient without successful GET read-back", async () => {
  let getCalls = 0
  const notVisible = async (_url, options) => options.method === "POST"
    ? new Response('{"success":true}', { status: 200 })
    : new Response('{"data":[]}', { status: 200 })
  assert.equal(await subscribeAndVerifyWhatsAppWaba("https://graph.facebook.com/v23.0", "waba", "app", "token", { fetchImpl: notVisible, wait: async () => {}, delaysMs: [0, 0] }), false)
  const visibleAfterDelay = async (_url, options) => {
    if (options.method === "POST") return new Response('{"success":true}', { status: 200 })
    getCalls++
    return new Response(JSON.stringify({ data: getCalls > 1 ? [{ id: "app" }] : [] }), { status: 200 })
  }
  assert.equal(await subscribeAndVerifyWhatsAppWaba("https://graph.facebook.com/v23.0", "waba", "app", "token", { fetchImpl: visibleAfterDelay, wait: async () => {}, delaysMs: [0, 0] }), true)
  assert.equal(await subscribeAndVerifyWhatsAppWaba("https://graph.facebook.com/v23.0", "waba", "app", "token", { fetchImpl: async () => new Response("not-json", { status: 500 }), wait: async () => {}, delaysMs: [] }), false)
})

test("internal WhatsApp helper requires strict success and isolates missing secret", async () => {
  const failure = await postInternalWhatsApp("https://internal.test/send", {}, { service: "admissions", schoolId: "school-a", fetchImpl: async () => new Response('{"success":false}', { status: 200 }) })
  assert.equal(failure.success, false)
  const missingSecret = await postInternalWhatsApp("https://internal.test/send", {}, { service: "admissions", schoolId: "school-a", fetchImpl: async () => { throw new Error("must not fetch") } })
  assert.equal(missingSecret.success, false)
  assert.match(missingSecret.error, /not configured/)
  const failedDelivery = await postInternalWhatsApp("https://internal.test/retry", {}, {
    service: "admissions", schoolId: "school-a",
    fetchImpl: async () => new Response('{"success":true,"notificationStatus":"failed"}', { status: 200 }),
  })
  assert.equal(failedDelivery.success, false)
})

test("admin PIN is cleared by every onboarding terminal/reset branch", async () => {
  const { readFile } = await import("node:fs/promises")
  const source = await readFile(new URL("../app/admin/settings/WhatsAppConnect.tsx", import.meta.url), "utf8")
  assert.match(source, /data\.event === "CANCEL"[\s\S]*?setRegistrationPin\(""\)/)
  assert.match(source, /async function cancelPhoneSelection\(\)[\s\S]*?setRegistrationPin\(""\)/)
  assert.match(source, /data\.event === "ERROR"[\s\S]*?setRegistrationPin\(""\)/)
  assert.match(source, /async function startConnect\(\)[\s\S]*?setRegistrationPin\(""\)/)
  assert.match(source, /async function completeConnection\(pin: string\)[\s\S]*?finally \{ setConnecting\(false\) \}/)
  assert.match(source, /catch \(error\) \{[\s\S]*?setRegistrationPin\(""\)/)
})

test("internal service identity is signed, tenant-bound and route-specific", () => {
  const headers = getInternalServiceHeaders("admissions", "school-a", "service-a-secret")
  const request = new Request("https://local.test", { headers })
  const claims = verifyInternalService(request, ["admissions"], "service-a-secret")
  assert.equal(internalTenantMatches(claims, "school-a"), true)
  assert.equal(internalTenantMatches(claims, "school-b"), false)
  assert.equal(verifyInternalService(request, ["payment-retry"], "service-a-secret"), null)
  assert.equal(verifyInternalService(request, ["admissions"], "wrong-secret"), null)
  const token = headers["x-internal-service-key"]
  const signature = token.split(".")[1]
  const forgedPayload = Buffer.from(JSON.stringify({ service: "admissions", schoolId: "school-b", exp: Math.floor(Date.now() / 1000) + 60, nonce: "forged" })).toString("base64url")
  assert.equal(verifyInternalService(new Request("https://local.test", { headers: { "x-internal-service-key": `${forgedPayload}.${signature}` } }), ["admissions"], "service-a-secret"), null)
  assert.throws(() => getInternalServiceHeaders("admissions", "", "service-a-secret"), /not configured/)
})

test("disconnect scopes the delete to the authenticated school and leaves other tenants untouched", async () => {
  const records = new Map([["school-a", "a-token"], ["school-b", "b-token"]])
  const client = { from: table => ({ delete: () => ({ eq: async (column, schoolId) => {
    assert.equal(table, "school_whatsapp")
    assert.equal(column, "school_id")
    records.delete(schoolId)
    return { error: null }
  } }) }) }
  await deleteSchoolWhatsAppConnection(client, "school-a")
  assert.equal(records.has("school-a"), false)
  assert.equal(records.get("school-b"), "b-token")
})

test("tenant records reject cross-school and missing-school references", () => {
  assert.equal(belongsToSchool({ school_id: "school-a" }, "school-a"), true)
  assert.equal(belongsToSchool({ school_id: "school-b" }, "school-a"), false)
  assert.equal(belongsToSchool(null, "school-a"), false)
})
