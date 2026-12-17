import test, { after, beforeEach } from "node:test"
import assert from "node:assert/strict"
import { NextRequest } from "next/server.js"
import {
  configureTestEnvironmentAndHooks,
  installFetchMock,
  mockNonceStore,
  resetTestState,
  restoreFetchMock,
  testState,
} from "./helpers/route-test-harness.mjs"

configureTestEnvironmentAndHooks()

const { GET: sendWhatsAppGET, POST: sendWhatsAppPOST } = await import("../app/api/send-whatsapp/route.ts")
const { GET: whatsappStatusGET } = await import("../app/api/whatsapp/status/route.ts")
const { POST: notifyPOST } = await import("../app/api/notify/route.ts")
const { POST: notificationsPOST } = await import("../app/api/notifications/route.ts")
const { POST: retryNotificationPOST } = await import("../app/api/retry-notification/route.ts")
const { POST: admissionsPOST } = await import("../app/api/admissions/route.ts")
const { POST: createTeacherPOST } = await import("../app/api/create-teacher/route.ts")
const { GET: homeworkGET, POST: homeworkPOST } = await import("../app/api/homework/route.ts")
const {
  POST: admissionEnquiryPOST,
  GET: admissionEnquiryGET,
  PATCH: admissionEnquiryPATCH,
} = await import("../app/api/admission-enquiry/route.ts")
const { POST: phoneSelectionPOST } = await import("../app/api/whatsapp/phone-selection/route.ts")
const { POST: whatsappCallbackPOST } = await import("../app/api/whatsapp/callback/route.ts")
const { POST: whatsappConnectPOST } = await import("../app/api/whatsapp/connect/route.ts")
const {
  getInternalServiceHeaders,
  verifyAndConsumeInternalService,
} = await import("../lib/internal-service-auth.ts")

installFetchMock({ sendWhatsAppPOST, notifyPOST })

beforeEach(() => {
  resetTestState()
})

after(() => {
  restoreFetchMock()
})

function bearerHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  }
}

function makeRequest(url, { method = "GET", headers = {}, body } = {}) {
  return new Request(url, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
}

// ---------------------------------------------------------------------------
// PHASE B — CROSS-TENANT NEGATIVE & POSITIVE ROUTE INTEGRATION TESTS
// ---------------------------------------------------------------------------

test("Case 1: School A internal identity attempting to send through School B is rejected", async () => {
  const headers = getInternalServiceHeaders("admissions", "school-a")
  const res = await sendWhatsAppPOST(
    makeRequest("http://localhost:3000/api/send-whatsapp", {
      method: "POST",
      headers,
      body: { phone: "+919876543210", message: "Cross tenant attempt", schoolId: "school-b" },
    }),
  )
  assert.equal(res.status, 403)
  assert.equal(testState.metaMessages.length, 0)

  // Also test omitted body schoolId with internal claim
  const headers2 = getInternalServiceHeaders("admissions", "school-a")
  const resMissingBodyTenant = await sendWhatsAppPOST(
    makeRequest("http://localhost:3000/api/send-whatsapp", {
      method: "POST",
      headers: headers2,
      body: { phone: "+919876543210", message: "Missing tenant claim match" },
    }),
  )
  assert.equal(resMissingBodyTenant.status, 403)
  assert.equal(testState.metaMessages.length, 0)
})

test("Case 2: School A attempting to read School B WhatsApp status is rejected", async () => {
  const resSendRoute = await sendWhatsAppGET(
    makeRequest("http://localhost:3000/api/send-whatsapp?schoolId=school-b", {
      method: "GET",
      headers: { Authorization: "Bearer token-admin-a" },
    }),
  )
  assert.equal(resSendRoute.status, 403)

  const resStatusRoute = await whatsappStatusGET(
    new NextRequest("http://localhost:3000/api/whatsapp/status?schoolId=school-b", {
      method: "GET",
      headers: { Authorization: "Bearer token-admin-a" },
    }),
  )
  assert.equal(resStatusRoute.status, 403)
})

test("Case 3: School A attempting to trigger a payment notification for School B is rejected", async () => {
  // Via internal payment-retry claim on /api/notify
  const resInternalNotify = await notifyPOST(
    makeRequest("http://localhost:3000/api/notify", {
      method: "POST",
      headers: getInternalServiceHeaders("payment-retry", "school-a"),
      body: { type: "payment", refId: "pay-b1" },
    }),
  )
  assert.equal(resInternalNotify.status, 403)
  assert.equal(testState.metaMessages.length, 0)

  // Via /api/retry-notification with School B logId
  const resRetry = await retryNotificationPOST(
    makeRequest("http://localhost:3000/api/retry-notification", {
      method: "POST",
      headers: bearerHeaders("token-admin-a"),
      body: { logId: "log-b1" },
    }),
  )
  assert.equal(resRetry.status, 403)
  assert.equal(testState.metaMessages.length, 0)
})

test("Case 4: School A supplying a forged School B body ID is rejected across routes", async () => {
  // Internal identity + forged body schoolId
  const resSendInternal = await sendWhatsAppPOST(
    makeRequest("http://localhost:3000/api/send-whatsapp", {
      method: "POST",
      headers: getInternalServiceHeaders("homework", "school-a"),
      body: { phone: "+919876543210", message: "Homework", schoolId: "school-b" },
    }),
  )
  assert.equal(resSendInternal.status, 403)

  // Admin + forged body schoolId on /api/notify
  const resNotify = await notifyPOST(
    makeRequest("http://localhost:3000/api/notify", {
      method: "POST",
      headers: bearerHeaders("token-admin-a"),
      body: { type: "payment", refId: "pay-a1", schoolId: "school-b" },
    }),
  )
  assert.equal(resNotify.status, 403)

  // Internal + forged body school_id on /api/notify
  const resNotifyInternal = await notifyPOST(
    makeRequest("http://localhost:3000/api/notify", {
      method: "POST",
      headers: getInternalServiceHeaders("payment-retry", "school-a"),
      body: { type: "payment", refId: "pay-a1", school_id: "school-b" },
    }),
  )
  assert.equal(resNotifyInternal.status, 403)
  assert.equal(testState.metaMessages.length, 0)
})

test("Case 5: School A supplying a payment reference belonging to School B is rejected", async () => {
  const initialLogsCount = testState.db.notifications_log.length

  const res = await notifyPOST(
    makeRequest("http://localhost:3000/api/notify", {
      method: "POST",
      headers: bearerHeaders("token-admin-a"),
      body: { type: "payment", refId: "pay-b1" },
    }),
  )
  assert.equal(res.status, 403)
  assert.equal(testState.metaMessages.length, 0)
  assert.equal(testState.db.notifications_log.length, initialLogsCount)
})

test("Case 6: Payment belongs to School A but student belongs to School B is rejected", async () => {
  testState.db.payments.push({
    id: "pay-mismatch-student",
    school_id: "school-a",
    student_id: "student-b1", // belongs to school-b!
    amount: 5000,
  })
  const initialLogsCount = testState.db.notifications_log.length

  const res = await notifyPOST(
    makeRequest("http://localhost:3000/api/notify", {
      method: "POST",
      headers: bearerHeaders("token-admin-a"),
      body: { type: "payment", refId: "pay-mismatch-student" },
    }),
  )
  assert.equal(res.status, 404)
  assert.equal(testState.metaMessages.length, 0)
  assert.equal(testState.db.notifications_log.length, initialLogsCount)
})

test("Case 7: Student belongs to School A but parent relationship belongs to School B is rejected", async () => {
  testState.db.students.push({ id: "student-a-cross-parent", school_id: "school-a", name: "Riya" })
  testState.db.parents.push({
    id: "parent-cross",
    school_id: "school-b",
    student_id: "student-a-cross-parent",
    name: "Cross Parent",
    phone: "+919999888877",
  })
  testState.db.payments.push({
    id: "pay-cross-parent",
    school_id: "school-a",
    student_id: "student-a-cross-parent",
    amount: 1800,
  })
  const initialLogsCount = testState.db.notifications_log.length

  const resNotify = await notifyPOST(
    makeRequest("http://localhost:3000/api/notify", {
      method: "POST",
      headers: bearerHeaders("token-admin-a"),
      body: { type: "payment", refId: "pay-cross-parent" },
    }),
  )
  assert.equal(resNotify.status, 403)
  assert.equal(testState.metaMessages.length, 0)
  assert.equal(testState.db.notifications_log.length, initialLogsCount)

  // Also test /api/notifications directly
  const initialNotifCount = testState.db.notifications.length
  const resNotifications = await notificationsPOST(
    makeRequest("http://localhost:3000/api/notifications", {
      method: "POST",
      headers: bearerHeaders("token-admin-a"),
      body: {
        school_id: "school-a",
        student_id: "student-a-cross-parent",
        title: "Notice",
        message: "Parent relationship mismatch",
        type: "general",
      },
    }),
  )
  assert.equal(resNotifications.status, 403)
  assert.equal(testState.db.notifications.length, initialNotifCount)
  assert.equal(testState.metaMessages.length, 0)
})

test("Case 8: Enrollment belonging to a different school is rejected", async () => {
  testState.db.students.push({ id: "student-a-cross-enroll", school_id: "school-a", name: "Kabir" })
  testState.db.parents.push({
    id: "parent-a-cross-enroll",
    school_id: "school-a",
    student_id: "student-a-cross-enroll",
    name: "Aman",
    phone: "+919876500001",
  })
  testState.db.student_enrollments.push({
    id: "enroll-cross",
    school_id: "school-b",
    student_id: "student-a-cross-enroll",
    class_id: "class-b1",
    roll_number: "99",
  })
  testState.db.payments.push({
    id: "pay-cross-enroll",
    school_id: "school-a",
    student_id: "student-a-cross-enroll",
    amount: 2200,
  })
  const initialLogsCount = testState.db.notifications_log.length

  const res = await notifyPOST(
    makeRequest("http://localhost:3000/api/notify", {
      method: "POST",
      headers: bearerHeaders("token-admin-a"),
      body: { type: "payment", refId: "pay-cross-enroll" },
    }),
  )
  assert.equal(res.status, 403)
  assert.equal(testState.metaMessages.length, 0)
  assert.equal(testState.db.notifications_log.length, initialLogsCount)
})

test("Case 9: Unauthorized internal service identity is rejected per route allowlist & route binding", async () => {
  // 'payment-retry' cannot invoke /api/send-whatsapp (even if route override attempted)
  const retryToken = getInternalServiceHeaders("payment-retry", "school-a", undefined, "/api/send-whatsapp")
  const resSendWithRetry = await sendWhatsAppPOST(
    makeRequest("http://localhost:3000/api/send-whatsapp", {
      method: "POST",
      headers: retryToken,
      body: { phone: "+919876543210", message: "Wrong service", schoolId: "school-a" },
    }),
  )
  assert.equal(resSendWithRetry.status, 401)

  // 'admissions' cannot invoke /api/notify
  const admissionsToken = getInternalServiceHeaders("admissions", "school-a", undefined, "/api/notify")
  const resNotifyWithAdmissions = await notifyPOST(
    makeRequest("http://localhost:3000/api/notify", {
      method: "POST",
      headers: admissionsToken,
      body: { type: "payment", refId: "pay-a1" },
    }),
  )
  assert.equal(resNotifyWithAdmissions.status, 401)

  // Valid 'admissions' claim minted for /api/send-whatsapp cannot cross-invoke another route
  const sendToken = getInternalServiceHeaders("admissions", "school-a", undefined, "/api/send-whatsapp")
  const reqWrongRoute = new Request("http://localhost:3000/api/notify", { method: "POST", headers: sendToken })
  const verifyCross = await verifyAndConsumeInternalService(reqWrongRoute, ["admissions"], {
    store: mockNonceStore,
    expectedRoute: "/api/notify",
  })
  assert.equal(verifyCross.ok, false)
  assert.equal(verifyCross.status, 401)

  // Bearer fallback must NOT bypass invalid internal header
  const resMixedHeader = await sendWhatsAppPOST(
    makeRequest("http://localhost:3000/api/send-whatsapp", {
      method: "POST",
      headers: {
        ...retryToken,
        Authorization: "Bearer token-admin-a",
      },
      body: { phone: "+919876543210", message: "Should fail", schoolId: "school-a" },
    }),
  )
  assert.equal(resMixedHeader.status, 401)
  assert.equal(testState.metaMessages.length, 0)
})

test("Case 10: Malformed, tampered, or expired signed claims are rejected", async () => {
  const { createHmac } = await import("node:crypto")

  // Malformed header
  const resMalformed = await sendWhatsAppPOST(
    makeRequest("http://localhost:3000/api/send-whatsapp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-internal-service-key": "not.a.valid.token",
      },
      body: { phone: "+919876543210", message: "Bad", schoolId: "school-a" },
    }),
  )
  assert.equal(resMalformed.status, 401)

  // Tampered payload with valid signature bytes from another token
  const legitimate = getInternalServiceHeaders("admissions", "school-a")
  const [, sig] = legitimate["x-internal-service-key"].split(".")
  const tamperedPayload = Buffer.from(
    JSON.stringify({
      service: "admissions",
      schoolId: "school-b",
      route: "/api/send-whatsapp",
      exp: Math.floor(Date.now() / 1000) + 50,
      nonce: "tampered",
    }),
  ).toString("base64url")

  const resTampered = await sendWhatsAppPOST(
    makeRequest("http://localhost:3000/api/send-whatsapp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-internal-service-key": `${tamperedPayload}.${sig}`,
      },
      body: { phone: "+919876543210", message: "Tampered", schoolId: "school-b" },
    }),
  )
  assert.equal(resTampered.status, 401)

  // Missing nonce in payload (even with valid HMAC signature)
  const missingNoncePayload = Buffer.from(
    JSON.stringify({
      service: "admissions",
      schoolId: "school-a",
      route: "/api/send-whatsapp",
      exp: Math.floor(Date.now() / 1000) + 50,
      nonce: "",
    }),
  ).toString("base64url")
  const missingNonceSig = createHmac("sha256", process.env.INTERNAL_WHATSAPP_SECRET_ADMISSIONS)
    .update(missingNoncePayload)
    .digest()
    .toString("base64url")

  const resMissingNonce = await sendWhatsAppPOST(
    makeRequest("http://localhost:3000/api/send-whatsapp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-internal-service-key": `${missingNoncePayload}.${missingNonceSig}`,
      },
      body: { phone: "+919876543210", message: "No nonce", schoolId: "school-a" },
    }),
  )
  assert.equal(resMissingNonce.status, 401)

  // Future-skewed exp beyond allowed 60s window (+ 5s tolerance)
  const farFuturePayload = Buffer.from(
    JSON.stringify({
      service: "admissions",
      schoolId: "school-a",
      route: "/api/send-whatsapp",
      exp: Math.floor(Date.now() / 1000) + 3600,
      nonce: "far-future-nonce",
    }),
  ).toString("base64url")
  const farFutureSig = createHmac("sha256", process.env.INTERNAL_WHATSAPP_SECRET_ADMISSIONS)
    .update(farFuturePayload)
    .digest()
    .toString("base64url")

  const resFarFuture = await sendWhatsAppPOST(
    makeRequest("http://localhost:3000/api/send-whatsapp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-internal-service-key": `${farFuturePayload}.${farFutureSig}`,
      },
      body: { phone: "+919876543210", message: "Too far exp", schoolId: "school-a" },
    }),
  )
  assert.equal(resFarFuture.status, 401)

  // Expired claim signed with the real secret
  const expiredPayload = Buffer.from(
    JSON.stringify({
      service: "payment-retry",
      schoolId: "school-a",
      route: "/api/notify",
      exp: Math.floor(Date.now() / 1000) - 5,
      nonce: "expired-nonce-1",
    }),
  ).toString("base64url")
  const expiredSig = createHmac("sha256", process.env.INTERNAL_WHATSAPP_SECRET_PAYMENT_RETRY)
    .update(expiredPayload)
    .digest()
    .toString("base64url")

  const resExpired = await notifyPOST(
    makeRequest("http://localhost:3000/api/notify", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-internal-service-key": `${expiredPayload}.${expiredSig}`,
      },
      body: { type: "payment", refId: "pay-a1" },
    }),
  )
  assert.equal(resExpired.status, 401)
  assert.equal(testState.metaMessages.length, 0)
})

test("Case 11: Normal authenticated School A admin supplying a forged School B ID is rejected", async () => {
  // POST /api/send-whatsapp
  const resSend = await sendWhatsAppPOST(
    makeRequest("http://localhost:3000/api/send-whatsapp", {
      method: "POST",
      headers: bearerHeaders("token-admin-a"),
      body: { phone: "+919876543210", message: "Forged body", schoolId: "school-b" },
    }),
  )
  assert.equal(resSend.status, 403)

  // POST /api/notifications
  const resNotifications = await notificationsPOST(
    makeRequest("http://localhost:3000/api/notifications", {
      method: "POST",
      headers: bearerHeaders("token-admin-a"),
      body: {
        school_id: "school-b",
        student_id: "student-a1",
        title: "Notice",
        message: "Forged school_id",
        type: "general",
      },
    }),
  )
  assert.equal(resNotifications.status, 403)

  // POST /api/retry-notification with forged school_id
  const resRetry = await retryNotificationPOST(
    makeRequest("http://localhost:3000/api/retry-notification", {
      method: "POST",
      headers: bearerHeaders("token-admin-a"),
      body: { logId: "log-a1", schoolId: "school-b" },
    }),
  )
  assert.equal(resRetry.status, 403)

  assert.equal(testState.metaMessages.length, 0)
  assert.equal(testState.db.notifications.length, 0)
})

test("Case 12: Valid School A requests perform their intended operations cleanly", async () => {
  // 1. Read own status (/api/send-whatsapp GET & /api/whatsapp/status GET)
  const resStatus1 = await sendWhatsAppGET(
    makeRequest("http://localhost:3000/api/send-whatsapp", {
      method: "GET",
      headers: { Authorization: "Bearer token-admin-a" },
    }),
  )
  assert.equal(resStatus1.status, 200)
  const jsonStatus1 = await resStatus1.json()
  assert.equal(jsonStatus1.source, "school")
  assert.equal(jsonStatus1.configured, true)

  const resStatus2 = await whatsappStatusGET(
    new NextRequest("http://localhost:3000/api/whatsapp/status", {
      method: "GET",
      headers: { Authorization: "Bearer token-admin-a" },
    }),
  )
  assert.equal(resStatus2.status, 200)
  const jsonStatus2 = await resStatus2.json()
  assert.equal(jsonStatus2.connected, true)
  assert.equal(jsonStatus2.businessAccountId, "waba-a")

  // 2. General notification (/api/notifications POST -> /api/send-whatsapp POST)
  const resNotif = await notificationsPOST(
    makeRequest("http://localhost:3000/api/notifications", {
      method: "POST",
      headers: bearerHeaders("token-admin-a"),
      body: {
        school_id: "school-a",
        student_id: "student-a1",
        title: "Holiday",
        message: "School closed tomorrow",
        type: "general",
      },
    }),
  )
  assert.equal(resNotif.status, 200)
  const jsonNotif = await resNotif.json()
  assert.equal(jsonNotif.success, true)
  assert.equal(jsonNotif.whatsappStatus, "sent")
  assert.equal(testState.db.notifications.length, 1)
  assert.equal(testState.db.notifications[0].school_id, "school-a")

  // 3. Payment retry (/api/retry-notification POST -> /api/notify POST -> /api/send-whatsapp POST)
  const resRetry = await retryNotificationPOST(
    makeRequest("http://localhost:3000/api/retry-notification", {
      method: "POST",
      headers: bearerHeaders("token-admin-a"),
      body: { logId: "log-a1" },
    }),
  )
  assert.equal(resRetry.status, 200)
  const jsonRetry = await resRetry.json()
  assert.equal(jsonRetry.success, true)
  assert.equal(jsonRetry.paymentOperationStatus, "completed")
  assert.equal(jsonRetry.notificationStatus, "sent")
  assert.equal(testState.metaMessages.length, 2)
})

test("Case 13: Valid School A operation never selects School B's sender credentials (own or central fallback)", async () => {
  // Part A: School A connected -> uses ONLY school-a-token / school-a-phone-id
  const resOwn = await sendWhatsAppPOST(
    makeRequest("http://localhost:3000/api/send-whatsapp", {
      method: "POST",
      headers: bearerHeaders("token-admin-a"),
      body: { phone: "+919876543210", message: "Own sender test" },
    }),
  )
  assert.equal(resOwn.status, 200)
  assert.equal(testState.metaMessages.length, 1)
  assert.equal(testState.metaMessages[0].phoneNumberId, "school-a-phone-id")
  assert.equal(testState.metaMessages[0].authHeader, "Bearer school-a-token")

  // Part B: Remove School A's own connection while School B stays connected -> must fall back ONLY to central
  testState.db.school_whatsapp = testState.db.school_whatsapp.filter((row) => row.school_id !== "school-a")
  const resFallback = await sendWhatsAppPOST(
    makeRequest("http://localhost:3000/api/send-whatsapp", {
      method: "POST",
      headers: bearerHeaders("token-admin-a"),
      body: { phone: "+919876543210", message: "Fallback sender test" },
    }),
  )
  assert.equal(resFallback.status, 200)
  const jsonFallback = await resFallback.json()
  assert.equal(jsonFallback.source, "central")
  assert.equal(testState.metaMessages.length, 2)
  assert.equal(testState.metaMessages[1].phoneNumberId, "central-fallback-phone-id")
  assert.equal(testState.metaMessages[1].authHeader, "Bearer central-fallback-token")
  assert.equal(testState.metaMessages.some((m) => m.authHeader.includes("school-b-token") || m.phoneNumberId === "school-b-phone-id"), false)
})

test("Case 14: Failed notification does not undo a completed primary ERP operation and reports failure", async () => {
  testState.metaSendFailure = { status: 500, code: 131000, message: "Meta downstream failure" }

  // 1. /api/notify preserves completed payment operation and explicitly reports notificationStatus: "failed"
  const resNotify = await notifyPOST(
    makeRequest("http://localhost:3000/api/notify", {
      method: "POST",
      headers: bearerHeaders("token-admin-a"),
      body: { type: "payment", refId: "pay-a1" },
    }),
  )
  assert.equal(resNotify.status, 200)
  const jsonNotify = await resNotify.json()
  assert.equal(jsonNotify.paymentOperationStatus, "completed")
  assert.equal(jsonNotify.notificationStatus, "failed")
  assert.equal(jsonNotify.whatsappStatus, "failed")
  assert.match(jsonNotify.whatsappError || "", /Meta rejected/)

  // 2. /api/notifications persists the notification DB record even if WhatsApp fails
  const resNotif = await notificationsPOST(
    makeRequest("http://localhost:3000/api/notifications", {
      method: "POST",
      headers: bearerHeaders("token-admin-a"),
      body: {
        school_id: "school-a",
        student_id: "student-a1",
        title: "Exam Update",
        message: "Exams start Monday",
        type: "general",
      },
    }),
  )
  assert.equal(resNotif.status, 200)
  const jsonNotif = await resNotif.json()
  assert.equal(jsonNotif.success, true)
  assert.equal(jsonNotif.whatsappStatus, "failed")
  assert.equal(testState.db.notifications.length, 1)

  // 3. /api/admissions persists admission (201 Created) without setting confirmation_sent_at
  const resAdmission = await admissionsPOST(
    makeRequest("http://localhost:3000/api/admissions", {
      method: "POST",
      headers: bearerHeaders("token-admin-a"),
      body: {
        student_name: "Diya Patel",
        father_name: "Ramesh Patel",
        phone: "+919876543211",
        class_applied: "Class 1",
        auto_confirmed: true,
      },
    }),
  )
  assert.equal(resAdmission.status, 201)
  const jsonAdmission = await resAdmission.json()
  assert.equal(jsonAdmission.admission.student_name, "Diya Patel")
  assert.equal(testState.db.admissions.length, 1)
  assert.equal(testState.db.admissions[0].confirmation_sent_at, undefined)

  // 4. /api/create-teacher persists teacher record even when welcome WhatsApp fails
  const resTeacher = await createTeacherPOST(
    makeRequest("http://localhost:3000/api/create-teacher", {
      method: "POST",
      headers: bearerHeaders("token-admin-a"),
      body: {
        name: "Meera Nair",
        email: "meera@alpha.test",
        phone: "+919876543212",
      },
    }),
  )
  assert.equal(resTeacher.status, 200)
  const jsonTeacher = await resTeacher.json()
  assert.equal(jsonTeacher.success, true)
  assert.equal(testState.db.teachers.length, 1)
  assert.equal(testState.db.teachers[0].school_id, "school-a")

  // 5. /api/retry-notification reports failed delivery cleanly without claiming sent
  const resRetryFail = await retryNotificationPOST(
    makeRequest("http://localhost:3000/api/retry-notification", {
      method: "POST",
      headers: bearerHeaders("token-admin-a"),
      body: { logId: "log-a1" },
    }),
  )
  assert.equal(resRetryFail.status, 200)
  const jsonRetryFail = await resRetryFail.json()
  assert.equal(jsonRetryFail.paymentOperationStatus, "completed")
  assert.equal(jsonRetryFail.notificationStatus, "failed")
  assert.equal(jsonRetryFail.whatsappStatus, "failed")
})

// ---------------------------------------------------------------------------
// PHASE C — SIGNED CLAIM REPLAY PROTECTION & CONCURRENCY TESTS
// ---------------------------------------------------------------------------

test("Phase C: Signed internal claim nonce is single-use across concurrent requests and sequential replay", async () => {
  // Concurrent replay against POST /api/send-whatsapp with the exact same signed header
  const sendHeaders = getInternalServiceHeaders("homework", "school-a")
  const [r1, r2, r3] = await Promise.all([
    sendWhatsAppPOST(
      makeRequest("http://localhost:3000/api/send-whatsapp", {
        method: "POST",
        headers: sendHeaders,
        body: { phone: "+919876543210", message: "Attempt 1", schoolId: "school-a" },
      }),
    ),
    sendWhatsAppPOST(
      makeRequest("http://localhost:3000/api/send-whatsapp", {
        method: "POST",
        headers: sendHeaders,
        body: { phone: "+919876543210", message: "Attempt 2", schoolId: "school-a" },
      }),
    ),
    sendWhatsAppPOST(
      makeRequest("http://localhost:3000/api/send-whatsapp", {
        method: "POST",
        headers: sendHeaders,
        body: { phone: "+919876543210", message: "Attempt 3", schoolId: "school-a" },
      }),
    ),
  ])

  const sendStatuses = [r1.status, r2.status, r3.status].sort()
  assert.deepEqual(sendStatuses, [200, 401, 401])
  assert.equal(testState.metaMessages.length, 1)

  // Sequential replay of the already-consumed send header is still rejected
  const rSequential = await sendWhatsAppPOST(
    makeRequest("http://localhost:3000/api/send-whatsapp", {
      method: "POST",
      headers: sendHeaders,
      body: { phone: "+919876543210", message: "Sequential replay", schoolId: "school-a" },
    }),
  )
  assert.equal(rSequential.status, 401)
  assert.equal(testState.metaMessages.length, 1)

  // Concurrent replay against POST /api/notify with the exact same payment-retry header
  const initialLogs = testState.db.notifications_log.length
  const notifyHeaders = getInternalServiceHeaders("payment-retry", "school-a")
  const [n1, n2] = await Promise.all([
    notifyPOST(
      makeRequest("http://localhost:3000/api/notify", {
        method: "POST",
        headers: notifyHeaders,
        body: { type: "payment", refId: "pay-a1" },
      }),
    ),
    notifyPOST(
      makeRequest("http://localhost:3000/api/notify", {
        method: "POST",
        headers: notifyHeaders,
        body: { type: "payment", refId: "pay-a1" },
      }),
    ),
  ])

  const notifyStatuses = [n1.status, n2.status].sort()
  assert.deepEqual(notifyStatuses, [200, 401])
  assert.equal(testState.db.notifications_log.length, initialLogs + 1)
  assert.equal(testState.metaMessages.length, 2)
})

test("Phase C: Internal routes fail closed when atomic nonce store is unavailable", async () => {
  testState.failNonceStore = true

  const resSend = await sendWhatsAppPOST(
    makeRequest("http://localhost:3000/api/send-whatsapp", {
      method: "POST",
      headers: getInternalServiceHeaders("admissions", "school-a"),
      body: { phone: "+919876543210", message: "Outage test", schoolId: "school-a" },
    }),
  )
  assert.equal(resSend.status, 503)

  const resNotify = await notifyPOST(
    makeRequest("http://localhost:3000/api/notify", {
      method: "POST",
      headers: getInternalServiceHeaders("payment-retry", "school-a"),
      body: { type: "payment", refId: "pay-a1" },
    }),
  )
  assert.equal(resNotify.status, 503)
  assert.equal(testState.metaMessages.length, 0)
})

// ---------------------------------------------------------------------------
// PHASE 1.3 — TASK 1: C-02 MALFORMED CLAIM TYPE HARDENING TESTS
// ---------------------------------------------------------------------------

test("Phase 1.3 Task 1: Malformed claim types and invalid route claims are rejected before nonce consumption", async () => {
  const { createHmac } = await import("node:crypto")
  const secret = process.env.INTERNAL_WHATSAPP_SECRET_ADMISSIONS

  let storeCalls = 0
  const spyStore = {
    async consumeOnce() {
      storeCalls++
      return true
    },
  }

  const malformedPayloads = [
    // Non-numeric exp (string)
    { service: "admissions", schoolId: "school-a", route: "/api/send-whatsapp", exp: "9999999999", nonce: "n1" },
    // Null exp (omitted / Infinity serializes as null)
    { service: "admissions", schoolId: "school-a", route: "/api/send-whatsapp", exp: null, nonce: "n2" },
    // Numeric schoolId instead of non-empty string
    { service: "admissions", schoolId: 12345, route: "/api/send-whatsapp", exp: Math.floor(Date.now() / 1000) + 50, nonce: "n3" },
    // Whitespace-only schoolId
    { service: "admissions", schoolId: "   ", route: "/api/send-whatsapp", exp: Math.floor(Date.now() / 1000) + 50, nonce: "n4" },
    // Object nonce instead of non-empty string
    { service: "admissions", schoolId: "school-a", route: "/api/send-whatsapp", exp: Math.floor(Date.now() / 1000) + 50, nonce: { id: "n5" } },
    // Disallowed route outside internal route allowlist
    { service: "admissions", schoolId: "school-a", route: "/api/admin/schools", exp: Math.floor(Date.now() / 1000) + 50, nonce: "n6" },
    // Route mismatched to default service route even if in allowlist
    { service: "admissions", schoolId: "school-a", route: "/api/notify", exp: Math.floor(Date.now() / 1000) + 50, nonce: "n7" },
    // Array JSON payload instead of claims object
    ["admissions", "school-a", "/api/send-whatsapp", Math.floor(Date.now() / 1000) + 50, "n8"],
  ]

  for (const claimsObj of malformedPayloads) {
    const encoded = Buffer.from(JSON.stringify(claimsObj), "utf8").toString("base64url")
    const sig = createHmac("sha256", secret).update(encoded).digest().toString("base64url")
    const req = makeRequest("http://localhost:3000/api/send-whatsapp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-internal-service-key": `${encoded}.${sig}`,
      },
      body: { phone: "+919876543210", message: "Malformed claim", schoolId: "school-a" },
    })

    const verifyRes = await verifyAndConsumeInternalService(req, ["admissions"], {
      store: spyStore,
      expectedRoute: "/api/send-whatsapp",
    })
    assert.equal(verifyRes.ok, false)
    assert.equal(verifyRes.status, 401)

    const routeRes = await sendWhatsAppPOST(req)
    assert.equal(routeRes.status, 401)
  }

  assert.equal(storeCalls, 0)
  assert.equal(testState.metaMessages.length, 0)
})

// ---------------------------------------------------------------------------
// PHASE 1.3 — TASK 2: EXPANDED ROUTE-LEVEL INTEGRATION TESTS
// ---------------------------------------------------------------------------

test("Phase 1.3 Task 2 (/api/homework): auth, tenant isolation, school-scoped WhatsApp fanout, and failure safety", async () => {
  testState.db.homework = [
    { id: "hw-a1", school_id: "school-a", class_id: "class-a1", subject: "Math", title: "Algebra", due_date: "2026-12-20" },
    { id: "hw-b1", school_id: "school-b", class_id: "class-b1", subject: "Science", title: "Optics", due_date: "2026-12-20" },
  ]

  // Unauthenticated GET rejected 401
  const unauthGet = await homeworkGET(makeRequest("http://localhost:3000/api/homework"))
  assert.equal(unauthGet.status, 401)

  // School A GET returns ONLY School A homework
  const resGet = await homeworkGET(
    makeRequest("http://localhost:3000/api/homework", {
      headers: { Authorization: "Bearer token-teacher-a" },
    }),
  )
  assert.equal(resGet.status, 200)
  const jsonGet = await resGet.json()
  assert.equal(jsonGet.homework.length, 1)
  assert.equal(jsonGet.homework[0].school_id, "school-a")

  // Cross-school enrollment injection attempt (enrollment in class-a1 belonging to school-b) must not fan out to school-b parents
  testState.db.student_enrollments.push({
    id: "enroll-cross-hw",
    school_id: "school-b",
    student_id: "student-b1",
    class_id: "class-a1",
    roll_number: "88",
  })

  // Teacher A creates homework -> 201 + fanout uses ONLY school-a sender and sends ONLY to parent-a1
  const resPost = await homeworkPOST(
    makeRequest("http://localhost:3000/api/homework", {
      method: "POST",
      headers: bearerHeaders("token-teacher-a"),
      body: {
        class_id: "class-a1",
        subject: "English",
        title: "Essay Practice",
        due_date: "2026-12-25",
      },
    }),
  )
  assert.equal(resPost.status, 201)
  // Wait briefly for fire-and-forget notifyClassParents async dispatch
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.equal(testState.metaMessages.length, 1)
  assert.equal(testState.metaMessages[0].phoneNumberId, "school-a-phone-id")
  assert.equal(testState.metaMessages[0].authHeader, "Bearer school-a-token")
  assert.equal(testState.metaMessages[0].body.to, "919876543210")

  // Meta failure during homework notification still persists homework (201 Created)
  testState.metaSendFailure = { status: 500, code: 131000, message: "Meta down" }
  const resPostFail = await homeworkPOST(
    makeRequest("http://localhost:3000/api/homework", {
      method: "POST",
      headers: bearerHeaders("token-admin-a"),
      body: {
        class_id: "class-a1",
        subject: "Physics",
        title: "Motion Sheet",
        due_date: "2026-12-28",
      },
    }),
  )
  assert.equal(resPostFail.status, 201)
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.equal(testState.db.homework.filter((h) => h.school_id === "school-a").length, 3)
})

test("Phase 1.3 Task 2 (/api/admission-enquiry): validation, school isolation, WhatsApp failure isolation, and cross-tenant PATCH protection", async () => {
  // Invalid payload / phone rejected 400 before DB write or WhatsApp
  const badPhoneRes = await admissionEnquiryPOST(
    makeRequest("http://localhost:3000/api/admission-enquiry", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-real-ip": "203.0.113.10" },
      body: {
        studentName: "Rohan Das",
        fatherName: "Mohan Das",
        classWanted: "Class 3",
        phone: "12345",
        email: "mohan@example.com",
        address: "Patna, Bihar",
        schoolId: "school-a",
      },
    }),
  )
  assert.equal(badPhoneRes.status, 400)
  assert.equal(testState.db.admission_enquiries.length, 0)
  assert.equal(testState.metaMessages.length, 0)

  // Valid School A enquiry sends welcome WhatsApp via School A credentials
  const okRes = await admissionEnquiryPOST(
    makeRequest("http://localhost:3000/api/admission-enquiry", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-real-ip": "203.0.113.11" },
      body: {
        studentName: "Ananya Roy",
        fatherName: "Sandeep Roy",
        classWanted: "Class 4",
        phone: "+91 98765 11111",
        email: "sandeep@example.com",
        address: "Katihar, Bihar",
        schoolId: "school-a",
      },
    }),
  )
  assert.equal(okRes.status, 200)
  const okJson = await okRes.json()
  assert.equal(okJson.success, true)
  assert.equal(testState.db.admission_enquiries.length, 1)
  assert.equal(testState.db.admission_enquiries[0].school_id, "school-a")
  assert.equal(testState.metaMessages.length, 1)
  assert.equal(testState.metaMessages[0].phoneNumberId, "school-a-phone-id")
  assert.equal(testState.metaMessages[0].authHeader, "Bearer school-a-token")

  // WhatsApp failure does not fail admission enquiry submission
  testState.metaSendFailure = { status: 500, code: 131000, message: "Meta down" }
  const failWaRes = await admissionEnquiryPOST(
    makeRequest("http://localhost:3000/api/admission-enquiry", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-real-ip": "203.0.113.12" },
      body: {
        studentName: "Vivaan Jha",
        fatherName: "Prakash Jha",
        classWanted: "Class 5",
        phone: "+91 98765 22222",
        email: "prakash@example.com",
        address: "Barsoi, Bihar",
        schoolId: "school-a",
      },
    }),
  )
  assert.equal(failWaRes.status, 200)
  assert.equal(testState.db.admission_enquiries.length, 2)

  // Seed School B enquiry and verify School A GET/PATCH isolation
  testState.db.admission_enquiries.push({
    id: "enq-b1",
    school_id: "school-b",
    student_name: "School B Applicant",
    status: "new",
    created_at: new Date().toISOString(),
  })

  const getRes = await admissionEnquiryGET(
    makeRequest("http://localhost:3000/api/admission-enquiry", {
      headers: { Authorization: "Bearer token-admin-a" },
    }),
  )
  assert.equal(getRes.status, 200)
  const getJson = await getRes.json()
  assert.equal(getJson.enquiries.every((e) => e.school_id === "school-a"), true)

  const crossPatch = await admissionEnquiryPATCH(
    makeRequest("http://localhost:3000/api/admission-enquiry", {
      method: "PATCH",
      headers: bearerHeaders("token-admin-a"),
      body: { enquiryId: "enq-b1", status: "admitted" },
    }),
  )
  assert.equal(crossPatch.status, 404)
  assert.equal(testState.db.admission_enquiries.find((e) => e.id === "enq-b1").status, "new")
})

test("Phase 1.3 Task 2 (/api/whatsapp/phone-selection & /api/whatsapp/callback): onboarding lifecycle, state binding, cross-tenant rejection, cancellation, and failure cleanup", async () => {
  process.env.META_WHATSAPP_CONFIG_ID = "test-config-id"

  // 1. Unauthenticated phone-selection & teacher callback rejected
  const unauthSel = await phoneSelectionPOST(
    new NextRequest("http://localhost:3000/api/whatsapp/phone-selection", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state: "s", phoneNumberId: "phone-a1" }),
    }),
  )
  assert.equal(unauthSel.status, 401)

  const teacherCb = await whatsappCallbackPOST(
    new NextRequest("http://localhost:3000/api/whatsapp/callback", {
      method: "POST",
      headers: bearerHeaders("token-teacher-a"),
      body: JSON.stringify({ action: "prepare", state: "s", code: "c" }),
    }),
  )
  assert.equal(teacherCb.status, 403)

  // 2. Start Embedded Signup via /api/whatsapp/connect as School A admin
  const connectRes = await whatsappConnectPOST(
    new NextRequest("http://localhost:3000/api/whatsapp/connect", {
      method: "POST",
      headers: bearerHeaders("token-admin-a"),
    }),
  )
  assert.equal(connectRes.status, 200)
  const { state: signupState } = await connectRes.json()
  assert.ok(signupState)
  const stateCookie = `wa_embedded_signup=${encodeURIComponent(JSON.stringify({ state: signupState }))}`

  // Mismatched cookie state rejected cleanly
  const badCookieCb = await whatsappCallbackPOST(
    new NextRequest("http://localhost:3000/api/whatsapp/callback", {
      method: "POST",
      headers: {
        ...bearerHeaders("token-admin-a"),
        Cookie: `wa_embedded_signup=${encodeURIComponent(JSON.stringify({ state: "wrong-state" }))}`,
      },
      body: JSON.stringify({ action: "prepare", state: signupState, code: "auth-code-1" }),
    }),
  )
  assert.equal(badCookieCb.status, 400)

  // 3. School B admin cannot consume School A's signup state even with cookie copy
  const crossPrepare = await whatsappCallbackPOST(
    new NextRequest("http://localhost:3000/api/whatsapp/callback", {
      method: "POST",
      headers: {
        ...bearerHeaders("token-admin-b"),
        Cookie: stateCookie,
      },
      body: JSON.stringify({ action: "prepare", state: signupState, code: "auth-code-1" }),
    }),
  )
  assert.equal(crossPrepare.status, 400)
  assert.equal(testState.phoneSelectionMap.size, 0)

  // 4. Restart clean signup for School A and run prepare -> confirm -> complete
  const connect2 = await whatsappConnectPOST(
    new NextRequest("http://localhost:3000/api/whatsapp/connect", {
      method: "POST",
      headers: bearerHeaders("token-admin-a"),
    }),
  )
  const { state: state2 } = await connect2.json()
  const cookie2 = `wa_embedded_signup=${encodeURIComponent(JSON.stringify({ state: state2 }))}`

  const prepRes = await whatsappCallbackPOST(
    new NextRequest("http://localhost:3000/api/whatsapp/callback", {
      method: "POST",
      headers: { ...bearerHeaders("token-admin-a"), Cookie: cookie2 },
      body: JSON.stringify({ action: "prepare", state: state2, code: "meta-oauth-code" }),
    }),
  )
  assert.equal(prepRes.status, 200)
  const prepJson = await prepRes.json()
  assert.equal(prepJson.selectionRequired, true)
  assert.equal(prepJson.phones.length, 2)
  assert.equal(JSON.stringify(prepJson).includes(testState.metaOnboarding.oauthToken), false)

  // School B admin cannot confirm or cancel School A's prepared selection
  const crossConfirm = await phoneSelectionPOST(
    new NextRequest("http://localhost:3000/api/whatsapp/phone-selection", {
      method: "POST",
      headers: { ...bearerHeaders("token-admin-b"), Cookie: cookie2 },
      body: JSON.stringify({ state: state2, phoneNumberId: "phone-a2" }),
    }),
  )
  assert.equal(crossConfirm.status, 409)

  const crossCancel = await phoneSelectionPOST(
    new NextRequest("http://localhost:3000/api/whatsapp/phone-selection", {
      method: "POST",
      headers: { ...bearerHeaders("token-admin-b"), Cookie: cookie2 },
      body: JSON.stringify({ action: "cancel", state: state2 }),
    }),
  )
  assert.equal(crossCancel.status, 403)

  // Confirm phone-a2 legitimately, then verify another phone cannot replace it (409)
  const confirmOk = await phoneSelectionPOST(
    new NextRequest("http://localhost:3000/api/whatsapp/phone-selection", {
      method: "POST",
      headers: { ...bearerHeaders("token-admin-a"), Cookie: cookie2 },
      body: JSON.stringify({ state: state2, phoneNumberId: "phone-a2" }),
    }),
  )
  assert.equal(confirmOk.status, 200)
  const confirmJson = await confirmOk.json()
  assert.equal(confirmJson.phoneNumberId, "phone-a2")
  assert.equal(confirmJson.registrationRequired, true)

  const confirmReplace = await phoneSelectionPOST(
    new NextRequest("http://localhost:3000/api/whatsapp/phone-selection", {
      method: "POST",
      headers: { ...bearerHeaders("token-admin-a"), Cookie: cookie2 },
      body: JSON.stringify({ state: state2, phoneNumberId: "phone-a1" }),
    }),
  )
  assert.equal(confirmReplace.status, 409)

  // Complete requires valid 6-digit PIN when registrationRequired; preserves connection until all checks pass
  const badPinRes = await whatsappCallbackPOST(
    new NextRequest("http://localhost:3000/api/whatsapp/callback", {
      method: "POST",
      headers: { ...bearerHeaders("token-admin-a"), Cookie: cookie2 },
      body: JSON.stringify({ action: "complete", state: state2, registrationPin: "12" }),
    }),
  )
  assert.equal(badPinRes.status, 400)

  const completeRes = await whatsappCallbackPOST(
    new NextRequest("http://localhost:3000/api/whatsapp/callback", {
      method: "POST",
      headers: { ...bearerHeaders("token-admin-a"), Cookie: cookie2 },
      body: JSON.stringify({ action: "complete", state: state2, registrationPin: "654321" }),
    }),
  )
  assert.equal(completeRes.status, 200)
  const completeJson = await completeRes.json()
  assert.equal(completeJson.connectionStatus, "connected")

  const updatedSchoolA = testState.db.school_whatsapp.find((r) => r.school_id === "school-a")
  const untouchedSchoolB = testState.db.school_whatsapp.find((r) => r.school_id === "school-b")
  assert.equal(updatedSchoolA.phone_number_id, "phone-a2")
  assert.equal(updatedSchoolA.access_token, "meta-short-lived-token-a")
  assert.equal(untouchedSchoolB.phone_number_id, "school-b-phone-id")
  assert.equal(testState.phoneSelectionMap.size, 0)

  // 5. Cancellation & terminal Meta failure cleanup verification
  const connect3 = await whatsappConnectPOST(
    new NextRequest("http://localhost:3000/api/whatsapp/connect", {
      method: "POST",
      headers: bearerHeaders("token-admin-a"),
    }),
  )
  const { state: state3 } = await connect3.json()
  const cookie3 = `wa_embedded_signup=${encodeURIComponent(JSON.stringify({ state: state3 }))}`

  await whatsappCallbackPOST(
    new NextRequest("http://localhost:3000/api/whatsapp/callback", {
      method: "POST",
      headers: { ...bearerHeaders("token-admin-a"), Cookie: cookie3 },
      body: JSON.stringify({ action: "prepare", state: state3, code: "meta-oauth-code-3" }),
    }),
  )
  const cancelRes = await phoneSelectionPOST(
    new NextRequest("http://localhost:3000/api/whatsapp/phone-selection", {
      method: "POST",
      headers: { ...bearerHeaders("token-admin-a"), Cookie: cookie3 },
      body: JSON.stringify({ action: "cancel", state: state3 }),
    }),
  )
  assert.equal(cancelRes.status, 200)
  assert.equal(testState.phoneSelectionMap.size, 0)

  // Terminal registration failure during complete consumes temporary state and leaves previous School A connection intact
  const connect4 = await whatsappConnectPOST(
    new NextRequest("http://localhost:3000/api/whatsapp/connect", {
      method: "POST",
      headers: bearerHeaders("token-admin-a"),
    }),
  )
  const { state: state4 } = await connect4.json()
  const cookie4 = `wa_embedded_signup=${encodeURIComponent(JSON.stringify({ state: state4 }))}`
  testState.metaOnboarding.oauthToken = "new-failed-attempt-token"

  await whatsappCallbackPOST(
    new NextRequest("http://localhost:3000/api/whatsapp/callback", {
      method: "POST",
      headers: { ...bearerHeaders("token-admin-a"), Cookie: cookie4 },
      body: JSON.stringify({ action: "prepare", state: state4, code: "meta-oauth-code-4" }),
    }),
  )
  await phoneSelectionPOST(
    new NextRequest("http://localhost:3000/api/whatsapp/phone-selection", {
      method: "POST",
      headers: { ...bearerHeaders("token-admin-a"), Cookie: cookie4 },
      body: JSON.stringify({ state: state4, phoneNumberId: "phone-a1" }),
    }),
  )
  testState.metaOnboarding.failRegister = true
  const failedComplete = await whatsappCallbackPOST(
    new NextRequest("http://localhost:3000/api/whatsapp/callback", {
      method: "POST",
      headers: { ...bearerHeaders("token-admin-a"), Cookie: cookie4 },
      body: JSON.stringify({ action: "complete", state: state4, registrationPin: "654321" }),
    }),
  )
  assert.equal(failedComplete.status, 400)
  assert.equal(testState.phoneSelectionMap.size, 0)
  assert.equal(testState.db.school_whatsapp.find((r) => r.school_id === "school-a").phone_number_id, "phone-a2")
})
