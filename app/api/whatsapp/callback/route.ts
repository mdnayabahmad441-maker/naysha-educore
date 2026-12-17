import { NextRequest, NextResponse } from "next/server"
import { requireAdminProfile } from "@/lib/api-auth"
import { supabaseAdmin } from "@/lib/supabase-admin"
import { WHATSAPP_GRAPH_API_BASE } from "@/lib/whatsapp-meta-version"
import { consumeSignupState } from "@/lib/whatsapp-onboarding-state"
import { whatsappStateStore } from "@/lib/whatsapp-state-store"
import {
  canActivateWhatsAppConnection,
  registerWhatsAppPhone,
  subscribeAndVerifyWhatsAppWaba,
  validateWhatsAppPermissions,
} from "@/lib/whatsapp-meta-onboarding"
import {
  decryptWhatsAppToken,
  encryptWhatsAppToken,
  getPhoneChoices,
  listWhatsAppPhoneNumbers,
  phoneSelectionKey,
  signupStateHash,
  PHONE_SELECTION_TTL_SECONDS,
  resolveSelectedWaba,
} from "@/lib/whatsapp-phone-selection"
import type { PendingPhoneSelection } from "@/lib/whatsapp-phone-selection"
import { whatsappPhoneSelectionStore } from "@/lib/whatsapp-phone-selection-store"

export const runtime = "nodejs"
const GRAPH = WHATSAPP_GRAPH_API_BASE
const STATE_COOKIE = "wa_embedded_signup"
type SignupState = { state?: string }

function safeError(message: string, status = 400) {
  return NextResponse.json({ success: false, error: message }, { status })
}

function clearStateCookie(response: NextResponse) {
  response.cookies.set(STATE_COOKIE, "", {
    maxAge: 0,
    path: "/api/whatsapp",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
  })
  return response
}

async function graphGet(path: string, token: string, fields?: string) {
  const url = new URL(`${GRAPH}${path}`)
  if (fields) url.searchParams.set("fields", fields)
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data || data.error) throw new Error("Meta could not verify the selected WhatsApp asset.")
  return data
}

async function exchangeCode(code: string) {
  const appId = process.env.META_APP_ID?.trim()
  const appSecret = process.env.META_APP_SECRET?.trim()
  if (!appId || !appSecret) throw new Error("Meta onboarding credentials are not configured.")
  const url = new URL(`${GRAPH}/oauth/access_token`)
  url.searchParams.set("client_id", appId)
  url.searchParams.set("client_secret", appSecret)
  url.searchParams.set("code", code)
  const response = await fetch(url, { cache: "no-store" })
  const data = await response.json().catch(() => null)
  if (!response.ok || typeof data?.access_token !== "string") throw new Error("Meta authorization could not be completed. Restart onboarding.")
  return data.access_token as string
}

async function inspectToken(accessToken: string, expectedWaba?: string) {
  const appId = process.env.META_APP_ID?.trim()
  const appSecret = process.env.META_APP_SECRET?.trim()
  if (!appId || !appSecret) throw new Error("Meta onboarding credentials are not configured.")
  const url = new URL(`${GRAPH}/debug_token`)
  url.searchParams.set("input_token", accessToken)
  url.searchParams.set("access_token", `${appId}|${appSecret}`)
  const response = await fetch(url, { cache: "no-store" })
  const result = await response.json().catch(() => null)
  if (!response.ok || !result?.data) throw new Error("Meta could not verify the authorization token.")
  const permissionCheck = validateWhatsAppPermissions(result.data, expectedWaba)
  if (!permissionCheck.valid) throw new Error("Meta did not grant the required WhatsApp permissions for this account.")
  const targets: string[] = [...new Set<string>((result.data.granular_scopes || [])
    .filter((scope: { scope?: string }) => scope.scope === "whatsapp_business_management" || scope.scope === "whatsapp_business_messaging")
    .flatMap((scope: { target_ids?: string[] }) => scope.target_ids || []))]
  return { targets, appId }
}

async function upsertConnected(schoolId: string, payload: Record<string, unknown>) {
  const { data: existing, error: selectError } = await supabaseAdmin
    .from("school_whatsapp").select("id").eq("school_id", schoolId).maybeSingle()
  if (selectError) throw new Error("Could not verify the existing school WhatsApp connection.")
  if (existing?.id) {
    const { error } = await supabaseAdmin.from("school_whatsapp").update(payload).eq("id", existing.id).eq("school_id", schoolId)
    if (error) throw new Error("Could not save the verified WhatsApp connection.")
  } else {
    const { error } = await supabaseAdmin.from("school_whatsapp").insert({ school_id: schoolId, ...payload })
    if (error) throw new Error("Could not save the verified WhatsApp connection.")
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireAdminProfile(request)
  if ("response" in auth) return clearStateCookie(auth.response)
  const schoolId = auth.profile.schoolId
  if (!schoolId) return clearStateCookie(safeError("No school is linked to this admin account."))

  let state = ""
  try {
    const cookie = request.cookies.get(STATE_COOKIE)?.value
    const cookieState = cookie ? (JSON.parse(cookie) as SignupState).state || "" : ""
    const body = await request.json()
    state = typeof body?.state === "string" ? body.state : ""
    if (!cookieState || !state || cookieState !== state) return clearStateCookie(safeError("This WhatsApp signup session is invalid or expired. Restart onboarding."))

    if (body?.action === "prepare") {
      const used = await consumeSignupState(whatsappStateStore, state, { userId: auth.profile.userId, schoolId })
      if (!used.ok) return clearStateCookie(safeError("This WhatsApp signup session is invalid, expired, or already used. Restart onboarding."))
      const code = typeof body.code === "string" ? body.code.trim() : ""
      if (!code) return clearStateCookie(safeError("Meta did not return an authorization code. Restart onboarding."))
      const accessToken = await exchangeCode(code)
      const suppliedWaba = typeof body.wabaId === "string" ? body.wabaId.trim() : ""
      const initialToken = await inspectToken(accessToken)
      const wabaId = resolveSelectedWaba(suppliedWaba || undefined, initialToken.targets)
      await inspectToken(accessToken, wabaId)
      const allPhones = await listWhatsAppPhoneNumbers(GRAPH, wabaId, accessToken)
      const suppliedPhone = typeof body.phoneNumberId === "string" ? body.phoneNumberId.trim() : ""
      const phones = getPhoneChoices(allPhones, suppliedPhone || undefined)
      if (phones.length === 0) throw new Error("Meta returned no available phone numbers for this account.")
      const appId = process.env.META_APP_ID?.trim()
      const appSecret = process.env.META_APP_SECRET?.trim()
      if (!appId || !appSecret) throw new Error("Meta onboarding credentials are not configured.")
      const pending: PendingPhoneSelection = {
        userId: auth.profile.userId,
        schoolId,
        wabaId,
        stateHash: signupStateHash(state),
        encryptedToken: encryptWhatsAppToken(accessToken, appSecret, appId, { stateHash: signupStateHash(state), userId: auth.profile.userId, schoolId, wabaId }),
        phones,
        preferredPhoneId: suppliedPhone || undefined,
        createdAt: Date.now(),
      }
      const stored = await whatsappPhoneSelectionStore.set(phoneSelectionKey(state), pending, PHONE_SELECTION_TTL_SECONDS, true)
      if (!stored) throw new Error("This WhatsApp signup attempt has already been prepared. Restart onboarding.")
      return NextResponse.json({
        success: true,
        selectionRequired: true,
        phones: phones.map(({ id, display_phone_number, verified_name }) => ({ id, display_phone_number, verified_name })),
      })
    }

    if (body?.action !== "complete") return clearStateCookie(safeError("Unsupported WhatsApp onboarding action."))
    const key = phoneSelectionKey(state)
    const pending = await whatsappPhoneSelectionStore.get<PendingPhoneSelection>(key)
    const confirmation = await whatsappPhoneSelectionStore.get<{ userId: string; schoolId: string; phoneId: string; createdAt: number }>(`${key}:confirmed`)
    if (!pending || !confirmation || pending.userId !== auth.profile.userId || confirmation.userId !== auth.profile.userId || pending.schoolId !== schoolId || confirmation.schoolId !== schoolId || Date.now() - pending.createdAt > PHONE_SELECTION_TTL_SECONDS * 1000) {
      return clearStateCookie(safeError("Confirm a phone number for this school and signup attempt before continuing."))
    }
    const phone = pending.phones.find(item => item.id === confirmation.phoneId)
    if (!phone || (pending.preferredPhoneId && pending.preferredPhoneId !== phone.id)) return clearStateCookie(safeError("The confirmed phone does not match the Meta signup selection."))

    const registrationPin = typeof body.registrationPin === "string" ? body.registrationPin.trim() : ""
    const registrationRequired = phone.is_on_biz_app !== true
    if (registrationRequired && !/^\d{6}$/.test(registrationPin)) return safeError("Enter the six-digit PIN to register this selected number.")

    const consumed = await whatsappPhoneSelectionStore.consume<PendingPhoneSelection>(key)
    if (!consumed) return clearStateCookie(safeError("This WhatsApp phone selection has expired or was already used. Restart onboarding."))
    await whatsappPhoneSelectionStore.consume(`${key}:confirmed`)

    const appId = process.env.META_APP_ID?.trim()
    const appSecret = process.env.META_APP_SECRET?.trim()
    if (!appId || !appSecret) throw new Error("Meta onboarding credentials are not configured.")
    const tokenContext = { stateHash: signupStateHash(state), userId: auth.profile.userId, schoolId, wabaId: consumed.wabaId }
    if (consumed.stateHash !== tokenContext.stateHash) throw new Error("Pending WhatsApp selection context is invalid.")
    const accessToken = decryptWhatsAppToken(consumed.encryptedToken, appSecret, appId, tokenContext)
    await inspectToken(accessToken, consumed.wabaId)
    const linkedPhones = await listWhatsAppPhoneNumbers(GRAPH, consumed.wabaId, accessToken)
    if (!linkedPhones.some(item => item.id === phone.id)) throw new Error("The confirmed phone is no longer linked to this WhatsApp Business Account.")
    const livePhone = await graphGet(`/${encodeURIComponent(phone.id)}`, accessToken, "id,status,platform_type,is_on_biz_app,display_phone_number,verified_name")
    if (livePhone.id !== phone.id) throw new Error("Meta did not verify the confirmed phone number.")
    const liveRegistrationRequired = livePhone.is_on_biz_app !== true
    const subscriptionVerified = await subscribeAndVerifyWhatsAppWaba(GRAPH, consumed.wabaId, appId, accessToken)
    if (!subscriptionVerified) throw new Error("Meta did not confirm the EduCore app subscription for this WhatsApp account. Connection remains incomplete.")
    if (liveRegistrationRequired && !await registerWhatsAppPhone(GRAPH, phone.id, accessToken, registrationPin)) throw new Error("Meta did not register the selected WhatsApp phone number.")
    if (!liveRegistrationRequired && livePhone.platform_type !== "CLOUD_API") throw new Error("This WhatsApp Business App number is not active on Cloud API yet.")

    const verifiedPhone = await graphGet(`/${encodeURIComponent(phone.id)}`, accessToken, "id,status,platform_type,is_on_biz_app,display_phone_number,verified_name")
    const phoneConnected = verifiedPhone.status === "CONNECTED" && verifiedPhone.platform_type === "CLOUD_API"
    if (!canActivateWhatsAppConnection({ permissionsVerified: true, wabaPhoneLinkVerified: true, webhookSubscriptionVerified: subscriptionVerified, phoneConnected, registrationRequired: liveRegistrationRequired, registrationSucceeded: liveRegistrationRequired })) {
      throw new Error("Meta has not confirmed that the selected WhatsApp number is ready.")
    }
    await upsertConnected(schoolId, {
      access_token: accessToken,
      phone_number_id: phone.id,
      business_account_id: consumed.wabaId,
      phone_number: verifiedPhone.display_phone_number ?? null,
      display_name: verifiedPhone.verified_name ?? null,
      status: "connected",
    })
    return clearStateCookie(NextResponse.json({ success: true, connectionStatus: "connected" }))
  } catch (error) {
    if (state) {
      const key = phoneSelectionKey(state)
      await Promise.allSettled([whatsappPhoneSelectionStore.consume(key), whatsappPhoneSelectionStore.consume(`${key}:confirmed`)])
    }
    console.error("[WhatsApp/callback] onboarding failed")
    return clearStateCookie(safeError(error instanceof Error ? error.message : "WhatsApp onboarding could not be completed."))
  }
}
