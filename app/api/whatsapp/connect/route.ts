import { NextRequest, NextResponse } from "next/server"
import { requireAdminProfile } from "@/lib/api-auth"
import { createSignupState } from "@/lib/whatsapp-onboarding-state"
import { whatsappStateStore } from "@/lib/whatsapp-state-store"

const STATE_COOKIE = "wa_embedded_signup"

export async function POST(request: NextRequest) {
  const auth = await requireAdminProfile(request)
  if ("response" in auth) return auth.response

  const schoolId = auth.profile.schoolId
  const appId = process.env.META_APP_ID
  const configId = process.env.META_WHATSAPP_CONFIG_ID
  if (!schoolId) return NextResponse.json({ error: "No school is linked to this account." }, { status: 400 })
  if (!appId || !configId) return NextResponse.json({ error: "WhatsApp onboarding is not configured. Contact NaySha EduCore support." }, { status: 503 })

  try {
    const signupState = await createSignupState(whatsappStateStore, { userId: auth.profile.userId, schoolId })
    const sdkVersion = process.env.NEXT_PUBLIC_META_SDK_VERSION?.trim() || "v23.0"
    const response = NextResponse.json({ appId, configId, sdkVersion, state: signupState.state, connectionStatus: "onboarding" })
    response.cookies.set(STATE_COOKIE, JSON.stringify({ state: signupState.state }), {
      httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", maxAge: signupState.maxAge, path: "/api/whatsapp",
    })
    return response
  } catch {
    return NextResponse.json({ error: "Secure WhatsApp onboarding is temporarily unavailable. Please contact support." }, { status: 503 })
  }
}
