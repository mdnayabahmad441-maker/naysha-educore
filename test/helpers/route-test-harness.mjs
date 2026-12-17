import { registerHooks } from "node:module"
import { existsSync } from "node:fs"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const REPO_ROOT = path.resolve(__dirname, "../..")

/**
 * Shared mutable state used by mocked @/lib/supabase-admin and @/lib/internal-nonce-store
 * inside the Node module loader hooks.
 */
export const testState = {
  db: {},
  tokens: new Map(),
  nextUserId: 1,
  consumedNonces: new Set(),
  failNonceStore: false,
  signupStateMap: new Map(),
  phoneSelectionMap: new Map(),
  metaMessages: [],
  metaSendFailure: null,
  metaOnboarding: {
    oauthToken: "meta-short-lived-token-a",
    grantedWabas: ["waba-a"],
    phones: [
      { id: "phone-a1", display_phone_number: "+91 11111 11111", verified_name: "Alpha Primary", is_on_biz_app: false },
      { id: "phone-a2", display_phone_number: "+91 11111 22222", verified_name: "Alpha Secondary", is_on_biz_app: false },
    ],
    phoneStatus: "CONNECTED",
    platformType: "CLOUD_API",
    failOAuth: false,
    failPhoneLookup: false,
    failSubscribePost: false,
    failSubscribeReadback: false,
    failRegister: false,
    registeredPhones: [],
  },
  originalFetch: globalThis.fetch,
}

export function resetTestState(overrides = {}) {
  testState.db = {
    schools: [
      { id: "school-a", name: "Alpha Public School", status: "active", fee_notifications_enabled: true, other_notifications_enabled: true },
      { id: "school-b", name: "Beta Convent School", status: "active", fee_notifications_enabled: true, other_notifications_enabled: true },
    ],
    profiles: [
      { id: "user-admin-a", school_id: "school-a", role: "admin", name: "Admin Alpha" },
      { id: "user-teacher-a", school_id: "school-a", role: "teacher", name: "Teacher Alpha" },
      { id: "user-admin-b", school_id: "school-b", role: "admin", name: "Admin Beta" },
    ],
    students: [
      { id: "student-a1", school_id: "school-a", name: "Aarav Sharma" },
      { id: "student-b1", school_id: "school-b", name: "Bhavna Verma" },
    ],
    parents: [
      { id: "parent-a1", school_id: "school-a", student_id: "student-a1", name: "Rajesh Sharma", email: "rajesh@alpha.test", phone: "+919876543210" },
      { id: "parent-b1", school_id: "school-b", student_id: "student-b1", name: "Suresh Verma", email: "suresh@beta.test", phone: "+919123456789" },
    ],
    classes: [
      { id: "class-a1", school_id: "school-a", name: "Class 5-A" },
      { id: "class-b1", school_id: "school-b", name: "Class 6-B" },
    ],
    student_enrollments: [
      { id: "enroll-a1", school_id: "school-a", student_id: "student-a1", class_id: "class-a1", roll_number: "12" },
      { id: "enroll-b1", school_id: "school-b", student_id: "student-b1", class_id: "class-b1", roll_number: "24" },
    ],
    payments: [
      { id: "pay-a1", school_id: "school-a", student_id: "student-a1", amount: 2500 },
      { id: "pay-b1", school_id: "school-b", student_id: "student-b1", amount: 3500 },
    ],
    notifications_log: [
      { id: "log-a1", school_id: "school-a", type: "payment", ref_id: "pay-a1", student_id: "student-a1", phone: "+919876543210", whatsapp_status: "failed" },
      { id: "log-b1", school_id: "school-b", type: "payment", ref_id: "pay-b1", student_id: "student-b1", phone: "+919123456789", whatsapp_status: "failed" },
    ],
    notifications: [],
    admissions: [],
    admission_enquiries: [],
    school_whatsapp: [
      {
        id: "wa-a",
        school_id: "school-a",
        access_token: "school-a-token",
        phone_number_id: "school-a-phone-id",
        phone_number: "+911111111111",
        display_name: "Alpha School WA",
        business_account_id: "waba-a",
        status: "connected",
        created_at: "2026-10-01T00:00:00.000Z",
      },
      {
        id: "wa-b",
        school_id: "school-b",
        access_token: "school-b-token",
        phone_number_id: "school-b-phone-id",
        phone_number: "+912222222222",
        display_name: "Beta School WA",
        business_account_id: "waba-b",
        status: "connected",
        created_at: "2026-10-01T00:00:00.000Z",
      },
    ],
    settings: [],
    teachers: [],
    teacher_classes: [],
    teacher_subjects: [],
    ...overrides,
  }

  testState.tokens = new Map([
    ["token-admin-a", { id: "user-admin-a", email: "admin@alpha.test" }],
    ["token-teacher-a", { id: "user-teacher-a", email: "teacher@alpha.test" }],
    ["token-admin-b", { id: "user-admin-b", email: "admin@beta.test" }],
  ])
  testState.nextUserId = 100
  testState.consumedNonces = new Set()
  testState.failNonceStore = false
  testState.signupStateMap = new Map()
  testState.phoneSelectionMap = new Map()
  testState.metaMessages = []
  testState.metaSendFailure = null
  testState.metaOnboarding = {
    oauthToken: "meta-short-lived-token-a",
    grantedWabas: ["waba-a"],
    phones: [
      { id: "phone-a1", display_phone_number: "+91 11111 11111", verified_name: "Alpha Primary", is_on_biz_app: false },
      { id: "phone-a2", display_phone_number: "+91 11111 22222", verified_name: "Alpha Secondary", is_on_biz_app: false },
    ],
    phoneStatus: "CONNECTED",
    platformType: "CLOUD_API",
    failOAuth: false,
    failPhoneLookup: false,
    failSubscribePost: false,
    failSubscribeReadback: false,
    failRegister: false,
    registeredPhones: [],
  }
}

function getTable(name) {
  if (!Array.isArray(testState.db[name])) {
    testState.db[name] = []
  }
  return testState.db[name]
}

function cloneRow(row) {
  return row ? structuredClone(row) : row
}

function createQueryBuilder(tableName) {
  const filters = []
  let mode = "select"
  let insertPayload = null
  let updatePayload = null
  let countOnly = false
  let orderSpec = null
  let limitCount = null

  const execute = () => {
    const table = getTable(tableName)
    const matches = (row) => filters.every((fn) => fn(row))

    if (mode === "insert") {
      const items = Array.isArray(insertPayload) ? insertPayload : [insertPayload]
      const inserted = items.map((item) => {
        const record = { id: item.id || `${tableName}-${testState.nextUserId++}`, ...structuredClone(item) }
        table.push(record)
        return cloneRow(record)
      })
      return { data: inserted, error: null }
    }

    if (mode === "upsert") {
      const items = Array.isArray(insertPayload) ? insertPayload : [insertPayload]
      const upserted = items.map((item) => {
        const idx = item.id ? table.findIndex((r) => r.id === item.id) : -1
        const record = { id: item.id || `${tableName}-${testState.nextUserId++}`, ...structuredClone(item) }
        if (idx >= 0) table[idx] = { ...table[idx], ...record }
        else table.push(record)
        return cloneRow(record)
      })
      return { data: upserted, error: null }
    }

    if (mode === "update") {
      const updated = []
      for (let i = 0; i < table.length; i++) {
        if (matches(table[i])) {
          table[i] = { ...table[i], ...structuredClone(updatePayload) }
          updated.push(cloneRow(table[i]))
        }
      }
      return { data: updated, error: null }
    }

    if (mode === "delete") {
      const remaining = []
      const deleted = []
      for (const row of table) {
        if (matches(row)) deleted.push(cloneRow(row))
        else remaining.push(row)
      }
      testState.db[tableName] = remaining
      return { data: deleted, error: null }
    }

    let rows = table.filter(matches).map(cloneRow)
    if (orderSpec) {
      const { col, ascending } = orderSpec
      rows.sort((a, b) => {
        if (a[col] === b[col]) return 0
        return (a[col] > b[col] ? 1 : -1) * (ascending ? 1 : -1)
      })
    }
    if (typeof limitCount === "number") {
      rows = rows.slice(0, limitCount)
    }
    if (countOnly) {
      return { data: null, count: rows.length, error: null }
    }
    return { data: rows, count: rows.length, error: null }
  }

  const builder = {
    select(_cols, options) {
      if (options?.head) countOnly = true
      return builder
    },
    insert(rows) {
      mode = "insert"
      insertPayload = rows
      return builder
    },
    upsert(rows) {
      mode = "upsert"
      insertPayload = rows
      return builder
    },
    update(patch) {
      mode = "update"
      updatePayload = patch
      return builder
    },
    delete() {
      mode = "delete"
      return builder
    },
    eq(col, val) {
      filters.push((row) => row?.[col] === val)
      return builder
    },
    in(col, vals) {
      const set = new Set(vals || [])
      filters.push((row) => set.has(row?.[col]))
      return builder
    },
    gt(col, val) {
      filters.push((row) => row?.[col] > val)
      return builder
    },
    gte(col, val) {
      filters.push((row) => row?.[col] >= val)
      return builder
    },
    ilike(col, pattern) {
      const needle = String(pattern || "").replace(/%/g, "").toLowerCase()
      filters.push((row) => String(row?.[col] || "").toLowerCase().includes(needle))
      return builder
    },
    order(col, opts) {
      orderSpec = { col, ascending: opts?.ascending !== false }
      return builder
    },
    limit(n) {
      limitCount = n
      return builder
    },
    async single() {
      const res = execute()
      const first = res.data?.[0] ?? null
      return { data: first, error: first ? null : { code: "PGRST116", message: "Row not found" } }
    },
    async maybeSingle() {
      const res = execute()
      return { data: res.data?.[0] ?? null, error: null }
    },
    then(onFulfilled, onRejected) {
      return Promise.resolve(execute()).then(onFulfilled, onRejected)
    },
  }

  return builder
}

export const mockSupabaseAdmin = {
  from(tableName) {
    return createQueryBuilder(tableName)
  },
  auth: {
    async getUser(token) {
      const user = testState.tokens.get(token) || null
      if (!user) return { data: { user: null }, error: { message: "Invalid JWT" } }
      return { data: { user }, error: null }
    },
    admin: {
      async createUser({ email }) {
        const user = { id: `auth-${testState.nextUserId++}`, email }
        return { data: { user }, error: null }
      },
      async updateUserById() {
        return { data: { user: {} }, error: null }
      },
    },
  },
}

export const mockNonceStore = {
  async consumeOnce(key) {
    if (testState.failNonceStore) {
      throw new Error("Simulated Redis outage")
    }
    if (testState.consumedNonces.has(key)) {
      return false
    }
    testState.consumedNonces.add(key)
    return true
  },
}

export const mockSignupStateStore = {
  async set(key, value) {
    if (testState.signupStateMap.has(key)) return false
    testState.signupStateMap.set(key, structuredClone(value))
    return true
  },
  async consume(key) {
    const val = testState.signupStateMap.get(key) ?? null
    testState.signupStateMap.delete(key)
    return val ? structuredClone(val) : null
  },
}

export const mockPhoneSelectionStore = {
  async set(key, value, _ttl, onlyIfAbsent = false) {
    if (onlyIfAbsent && testState.phoneSelectionMap.has(key)) return false
    testState.phoneSelectionMap.set(key, structuredClone(value))
    return true
  },
  async get(key) {
    const val = testState.phoneSelectionMap.get(key) ?? null
    return val ? structuredClone(val) : null
  },
  async consume(key) {
    const val = testState.phoneSelectionMap.get(key) ?? null
    testState.phoneSelectionMap.delete(key)
    return val ? structuredClone(val) : null
  },
}

globalThis.__NAYSHA_ROUTE_TEST_STATE__ = {
  mockSupabaseAdmin,
  mockNonceStore,
  mockSignupStateStore,
  mockPhoneSelectionStore,
}

let hooksInstalled = false

function resolveLocalPath(basePath) {
  const candidates = [basePath, `${basePath}.ts`, `${basePath}.tsx`, `${basePath}.js`, `${basePath}.mjs`, path.join(basePath, "index.ts")]
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate
    }
  }
  return null
}

function resolveRelativeTarget(specifier, parentURL) {
  if (!parentURL || !parentURL.startsWith("file:")) return null
  const parentPath = fileURLToPath(parentURL)
  const resolved = resolveLocalPath(path.resolve(path.dirname(parentPath), specifier))
  return resolved ? pathToFileURL(resolved).href : null
}

function resolveAliasTarget(specifier) {
  const rel = specifier.slice(2)
  const resolved = resolveLocalPath(path.join(REPO_ROOT, rel))
  return resolved ? pathToFileURL(resolved).href : null
}

export function configureTestEnvironmentAndHooks() {
  process.env.INTERNAL_WHATSAPP_SECRET_ADMISSION_ENQUIRY = "test-secret-admission-enquiry-0123456789abcdef"
  process.env.INTERNAL_WHATSAPP_SECRET_ADMISSIONS = "test-secret-admissions-0123456789abcdef"
  process.env.INTERNAL_WHATSAPP_SECRET_TEACHER_CREATION = "test-secret-teacher-creation-0123456789abcdef"
  process.env.INTERNAL_WHATSAPP_SECRET_HOMEWORK = "test-secret-homework-0123456789abcdef"
  process.env.INTERNAL_WHATSAPP_SECRET_NOTIFICATIONS = "test-secret-notifications-0123456789abcdef"
  process.env.INTERNAL_WHATSAPP_SECRET_PAYMENT_RETRY = "test-secret-payment-retry-0123456789abcdef"
  process.env.META_APP_ID = "test-meta-app-id"
  process.env.META_APP_SECRET = "test-meta-app-secret"
  process.env.META_WHATSAPP_TOKEN = "central-fallback-token"
  process.env.META_PHONE_NUMBER_ID = "central-fallback-phone-id"
  process.env.WHATSAPP_TEMPLATE_NAME = "school_notice"

  if (hooksInstalled) return
  hooksInstalled = true

  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "@/lib/supabase-admin") {
        return { shortCircuit: true, url: "mock://supabase-admin" }
      }
      if (specifier === "@/lib/internal-nonce-store") {
        return { shortCircuit: true, url: "mock://internal-nonce-store" }
      }
      if (specifier === "@/lib/whatsapp-state-store") {
        return { shortCircuit: true, url: "mock://whatsapp-state-store" }
      }
      if (specifier === "@/lib/whatsapp-phone-selection-store") {
        return { shortCircuit: true, url: "mock://whatsapp-phone-selection-store" }
      }
      if (specifier === "next/server") {
        return nextResolve("next/server.js", context)
      }
      if (specifier.startsWith("./") || specifier.startsWith("../")) {
        const resolved = resolveRelativeTarget(specifier, context.parentURL)
        if (resolved === pathToFileURL(path.join(REPO_ROOT, "lib/supabase-admin.ts")).href) {
          return { shortCircuit: true, url: "mock://supabase-admin" }
        }
        if (resolved) {
          return nextResolve(resolved, context)
        }
      }
      if (specifier.startsWith("@/")) {
        const resolved = resolveAliasTarget(specifier)
        if (resolved) {
          return nextResolve(resolved, context)
        }
      }
      return nextResolve(specifier, context)
    },
    load(url, context, nextLoad) {
      if (url === "mock://supabase-admin") {
        return {
          shortCircuit: true,
          format: "module",
          source: "export const supabaseAdmin = globalThis.__NAYSHA_ROUTE_TEST_STATE__.mockSupabaseAdmin;",
        }
      }
      if (url === "mock://internal-nonce-store") {
        return {
          shortCircuit: true,
          format: "module",
          source: "export const internalNonceStore = globalThis.__NAYSHA_ROUTE_TEST_STATE__.mockNonceStore;",
        }
      }
      if (url === "mock://whatsapp-state-store") {
        return {
          shortCircuit: true,
          format: "module",
          source: "export const whatsappStateStore = globalThis.__NAYSHA_ROUTE_TEST_STATE__.mockSignupStateStore;",
        }
      }
      if (url === "mock://whatsapp-phone-selection-store") {
        return {
          shortCircuit: true,
          format: "module",
          source: "export const whatsappPhoneSelectionStore = globalThis.__NAYSHA_ROUTE_TEST_STATE__.mockPhoneSelectionStore;",
        }
      }
      return nextLoad(url, context)
    },
  })
}

export function installFetchMock(handlers) {
  globalThis.fetch = async (input, init) => {
    const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url
    const url = new URL(rawUrl, "http://localhost:3000")

    // Route internal Next.js API calls directly to the real route handlers
    if (url.origin === "http://localhost:3000") {
      const request = input instanceof Request
        ? input
        : new Request(url.toString(), init)

      if (url.pathname === "/api/send-whatsapp" && handlers.sendWhatsAppPOST) {
        return handlers.sendWhatsAppPOST(request)
      }
      if (url.pathname === "/api/notify" && handlers.notifyPOST) {
        return handlers.notifyPOST(request)
      }
      throw new Error(`Unexpected internal API fetch in test: ${url.pathname}`)
    }

    // Simulate Meta Graph API without touching network
    if (url.origin === "https://graph.facebook.com") {
      const onboarding = testState.metaOnboarding

      if (url.pathname.endsWith("/oauth/access_token")) {
        if (onboarding.failOAuth) {
          return new Response(JSON.stringify({ error: { message: "Invalid code" } }), { status: 400 })
        }
        return new Response(
          JSON.stringify({ access_token: onboarding.oauthToken }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        )
      }

      if (url.pathname.endsWith("/debug_token")) {
        return new Response(
          JSON.stringify({
            data: {
              is_valid: true,
              scopes: ["whatsapp_business_management", "whatsapp_business_messaging"],
              granular_scopes: [
                { scope: "whatsapp_business_management", target_ids: onboarding.grantedWabas },
                { scope: "whatsapp_business_messaging", target_ids: onboarding.grantedWabas },
              ],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        )
      }

      if (url.pathname.endsWith("/phone_numbers")) {
        return new Response(
          JSON.stringify({ data: onboarding.phones }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        )
      }

      if (url.pathname.endsWith("/subscribed_apps")) {
        if (init?.method === "POST") {
          return new Response(
            JSON.stringify({ success: !onboarding.failSubscribePost }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          )
        }
        return new Response(
          JSON.stringify({ data: onboarding.failSubscribeReadback ? [] : [{ id: process.env.META_APP_ID }] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        )
      }

      if (url.pathname.endsWith("/register")) {
        const parts = url.pathname.split("/").filter(Boolean)
        const phoneId = parts[parts.length - 2]
        onboarding.registeredPhones.push({ phoneId, body: init?.body ? JSON.parse(String(init.body)) : null })
        return new Response(
          JSON.stringify({ success: !onboarding.failRegister }),
          { status: onboarding.failRegister ? 400 : 200, headers: { "Content-Type": "application/json" } },
        )
      }

      if (url.pathname.endsWith("/messages")) {
        const authHeader = init?.headers instanceof Headers
          ? init.headers.get("Authorization")
          : (init?.headers?.Authorization || init?.headers?.authorization || "")
        const parts = url.pathname.split("/").filter(Boolean)
        const phoneNumberId = parts[parts.length - 2]
        const parsedBody = init?.body ? JSON.parse(String(init.body)) : null

        testState.metaMessages.push({
          url: url.toString(),
          phoneNumberId,
          authHeader,
          body: parsedBody,
        })

        if (testState.metaSendFailure) {
          return new Response(
            JSON.stringify({
              error: {
                code: testState.metaSendFailure.code || 131000,
                message: testState.metaSendFailure.message || "Simulated Meta send failure",
              },
            }),
            { status: testState.metaSendFailure.status || 500, headers: { "Content-Type": "application/json" } },
          )
        }

        return new Response(
          JSON.stringify({ messages: [{ id: `wamid.mock-${testState.metaMessages.length}` }] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        )
      }

      // Phone metadata operational check: GET /v23.0/<phoneNumberId>?fields=...
      if (onboarding.failPhoneLookup) {
        return new Response(JSON.stringify({ error: { message: "Phone lookup failed" } }), { status: 500 })
      }
      const phoneId = url.pathname.split("/").filter(Boolean).pop()
      const listed = onboarding.phones.find((p) => p.id === phoneId)
      return new Response(
        JSON.stringify({
          id: phoneId,
          status: onboarding.phoneStatus,
          platform_type: onboarding.platformType,
          is_on_biz_app: listed?.is_on_biz_app ?? false,
          display_phone_number: listed?.display_phone_number ?? "+911111111111",
          verified_name: listed?.verified_name ?? "Alpha Verified",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )
    }

    throw new Error(`Blocked unexpected outbound fetch in offline test: ${url.toString()}`)
  }
}

export function restoreFetchMock() {
  globalThis.fetch = testState.originalFetch
}
