import { NextRequest, NextResponse } from "next/server"
import { requireAdminProfile } from "@/lib/api-auth"
import { confirmPhoneSelection, decryptWhatsAppToken, phoneSelectionKey, signupStateHash } from "@/lib/whatsapp-phone-selection"
import type { PendingPhoneSelection } from "@/lib/whatsapp-phone-selection"
import { whatsappPhoneSelectionStore } from "@/lib/whatsapp-phone-selection-store"
import { WHATSAPP_GRAPH_API_BASE } from "@/lib/whatsapp-meta-version"

const STATE_COOKIE = "wa_embedded_signup"

export async function POST(request: NextRequest) {
  const auth = await requireAdminProfile(request)
  if ("response" in auth) return auth.response
  const schoolId = auth.profile.schoolId
  if (!schoolId) return NextResponse.json({ error: "No school is linked to this account." }, { status: 400 })

  try {
    const cookieValue = request.cookies.get(STATE_COOKIE)?.value
    const cookieState = cookieValue ? JSON.parse(cookieValue)?.state : ""
    const body = await request.json()
    const state = typeof body?.state === "string" ? body.state : ""
    if (!state || state !== cookieState) return NextResponse.json({ error: "This phone selection is not bound to the current signup session." }, { status: 400 })
    const key = phoneSelectionKey(state)
    if (body?.action === "cancel") {
      const pending = await whatsappPhoneSelectionStore.get<PendingPhoneSelection>(key)
      if (pending && (pending.userId !== auth.profile.userId || pending.schoolId !== schoolId)) return NextResponse.json({ error: "This phone selection belongs to another signup session." }, { status: 403 })
      await whatsappPhoneSelectionStore.consume(key)
      await whatsappPhoneSelectionStore.consume(`${key}:confirmed`)
      const response = NextResponse.json({ success: true, cancelled: true })
      response.cookies.set(STATE_COOKIE, "", { maxAge: 0, path: "/api/whatsapp", httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" })
      return response
    }
    const phoneNumberId = typeof body?.phoneNumberId === "string" ? body.phoneNumberId : ""
    if (!phoneNumberId) return NextResponse.json({ error: "Choose a phone number to confirm." }, { status: 400 })
    const selection = await confirmPhoneSelection(whatsappPhoneSelectionStore, state, { userId: auth.profile.userId, schoolId }, phoneNumberId)
    if (!selection.ok) return NextResponse.json({ error: "This phone is unavailable, belongs to another school or signup, or a different phone was already confirmed." }, { status: 409 })
    const pending = await whatsappPhoneSelectionStore.get<PendingPhoneSelection>(phoneSelectionKey(state))
    const appId = process.env.META_APP_ID?.trim()
    const appSecret = process.env.META_APP_SECRET?.trim()
    if (!pending || !appId || !appSecret || pending.userId !== auth.profile.userId || pending.schoolId !== schoolId) {
      await Promise.allSettled([whatsappPhoneSelectionStore.consume(key), whatsappPhoneSelectionStore.consume(`${key}:confirmed`)])
      return NextResponse.json({ error: "This phone selection has expired. Restart WhatsApp onboarding." }, { status: 409 })
    }
    const stateHash = signupStateHash(state)
    if (pending.stateHash !== stateHash) return NextResponse.json({ error: "This phone selection context is invalid." }, { status: 409 })
    let accessToken: string
    try {
      accessToken = decryptWhatsAppToken(pending.encryptedToken, appSecret, appId, { stateHash, userId: auth.profile.userId, schoolId, wabaId: pending.wabaId })
    } catch {
      await Promise.allSettled([whatsappPhoneSelectionStore.consume(key), whatsappPhoneSelectionStore.consume(`${key}:confirmed`)])
      return NextResponse.json({ error: "This phone selection context is invalid. Restart WhatsApp onboarding." }, { status: 409 })
    }
    const response = await fetch(`${WHATSAPP_GRAPH_API_BASE}/${encodeURIComponent(selection.phone.id)}?fields=id,is_on_biz_app,platform_type`, {
      headers: { Authorization: `Bearer ${accessToken}` }, cache: "no-store",
    })
    const data = await response.json().catch(() => null)
    if (!response.ok || data?.id !== selection.phone.id) {
      await Promise.allSettled([whatsappPhoneSelectionStore.consume(key), whatsappPhoneSelectionStore.consume(`${key}:confirmed`)])
      return NextResponse.json({ error: "Meta could not verify the selected phone." }, { status: 400 })
    }
    return NextResponse.json({ success: true, phoneNumberId: selection.phone.id, registrationRequired: data.is_on_biz_app !== true })
  } catch {
    return NextResponse.json({ error: "Secure WhatsApp phone selection is temporarily unavailable." }, { status: 503 })
  }
}
