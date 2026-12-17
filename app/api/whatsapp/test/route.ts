import { NextRequest, NextResponse } from "next/server"
import { requireAdminProfile } from "@/lib/api-auth"
import { supabaseAdmin } from "@/lib/supabase-admin"
import { WHATSAPP_GRAPH_API_BASE } from "@/lib/whatsapp-meta-version"
import { isWhatsAppAppSubscribed, validateWhatsAppPermissions } from "@/lib/whatsapp-meta-onboarding"

const GRAPH = WHATSAPP_GRAPH_API_BASE

export async function POST(request: NextRequest) {
  const auth = await requireAdminProfile(request)
  if ("response" in auth) return auth.response

  const schoolId = auth.profile.schoolId
  if (!schoolId) {
    return NextResponse.json({ error: "No school is linked to this account." }, { status: 400 })
  }

  const { data } = await supabaseAdmin
    .from("school_whatsapp")
    .select("id, access_token, phone_number_id, business_account_id, phone_number, display_name")
    .eq("school_id", schoolId)
    .maybeSingle()

  if (!data?.access_token || !data.phone_number_id) {
    return NextResponse.json({ error: "No WhatsApp number is connected for this school." }, { status: 404 })
  }

  const appId = process.env.META_APP_ID?.trim()
  const appSecret = process.env.META_APP_SECRET?.trim()

  // ── Step 1: Inspect token scopes & granular_scopes (Server-Side Diagnostic) ─
  let grantedScopes: string[] = []
  if (!appId || !appSecret) {
    return NextResponse.json({ error: "Meta token verification is not configured on this server.", step: "server_configuration" }, { status: 503 })
  }

  {
    try {
      const debugUrl = new URL(`${GRAPH}/debug_token`)
      debugUrl.searchParams.set("input_token", data.access_token)
      debugUrl.searchParams.set("access_token", `${appId}|${appSecret}`)

      const debugRes = await fetch(debugUrl, { cache: "no-store" })
      const debugData = await debugRes.json()

      const scopeResult = validateWhatsAppPermissions(debugData?.data || {}, data.business_account_id || undefined)
      grantedScopes = [...(debugData?.data?.scopes || []), ...(debugData?.data?.granular_scopes || []).map((scope: { scope?: string }) => scope.scope || "")]
      if (!scopeResult.valid) return NextResponse.json({ error: scopeResult.reason === "missing_permissions" ? "Required WhatsApp permissions are missing. Reconnect and approve both WhatsApp permissions." : "The Meta token is invalid, expired, or not authorized for this account. Reconnect this number.", step: scopeResult.reason }, { status: 400 })
    } catch {
      return NextResponse.json({ error: "Meta could not verify this authorization. Try again shortly.", step: "token_verification" }, { status: 502 })
    }
  }

  // ── Step 2: Validate WABA Access (if business_account_id is known) ───────────
  let verifiedWabaName: string | null = null
  if (data.business_account_id) {
    try {
      const wabaUrl = new URL(`${GRAPH}/${data.business_account_id}`)
      wabaUrl.searchParams.set("fields", "id,name,currency,timezone_id")

      const wabaRes = await fetch(wabaUrl, {
        headers: { Authorization: `Bearer ${data.access_token}` },
        cache: "no-store",
      })
      const wabaResult = await wabaRes.json()

      if (!wabaRes.ok) {
        const err = wabaResult?.error || {}
        console.error("[WhatsApp test] WABA check failed:", {
          status: wabaRes.status,
          code: err.code,
          subcode: err.error_subcode,
          message: err.message,
        })
        return NextResponse.json(
          {
            error: "The saved authorization cannot access this WhatsApp Business Account. Reconnect or contact support.",
            step: "waba_access",
            metaCode: err.code,
            metaSubcode: err.error_subcode,
          },
          { status: 400 }
        )
      }

      verifiedWabaName = wabaResult.name || null
      console.log("[WhatsApp test] WABA verified successfully:", data.business_account_id, verifiedWabaName)
    } catch {
      return NextResponse.json({ error: "Meta could not verify access to the WhatsApp Business Account. Try again shortly.", step: "waba_verification" }, { status: 502 })
    }
  }
  if (!data.business_account_id || !await isWhatsAppAppSubscribed(GRAPH, data.business_account_id, appId, data.access_token)) {
    return NextResponse.json({ error: "EduCore is not subscribed to this WhatsApp account's webhooks. Reconnect or contact support.", step: "webhook_subscription" }, { status: 409 })
  }

  // ── Step 3: Validate Phone Number Access ─────────────────────────────────────
  try {
    const phoneUrl = new URL(`${GRAPH}/${data.phone_number_id}`)
    phoneUrl.searchParams.set("fields", "id,status,platform_type,is_on_biz_app,display_phone_number,verified_name,quality_rating")

    console.log("[WhatsApp test] Step 3: verifying phone_number_id:", data.phone_number_id)

    const phoneRes = await fetch(phoneUrl, {
      headers: { Authorization: `Bearer ${data.access_token}` },
      cache: "no-store",
    })
    const phoneResult = await phoneRes.json()

    if (!phoneRes.ok) {
      const err = phoneResult?.error || {}
      console.error("[WhatsApp test] Step 3: Phone verification failed:", {
        status: phoneRes.status,
        code: err.code,
        subcode: err.error_subcode,
        type: err.type,
        message: err.message,
        fbtrace_id: err.fbtrace_id,
        grantedScopes,
      })

      if (err.error_subcode === 33 || /missing permissions|Unsupported get request/i.test(err.message || "")) {
        return NextResponse.json(
          {
            error: "The saved authorization cannot access this WhatsApp phone number. Reconnect or contact support.",
            step: "phone_access",
            metaCode: err.code,
            metaSubcode: err.error_subcode,
          },
          { status: 400 }
        )
      }

      return NextResponse.json(
        {
          error: `Validation Step 3 (Phone Access) failed: Meta Error [Code ${err.code || "unknown"}]: ${err.message || "Meta rejected the phone number check"}.`,
          step: "phone_access",
          metaCode: err.code,
        },
        { status: 400 }
      )
    }

    if (phoneResult.status !== "CONNECTED" || phoneResult.platform_type !== "CLOUD_API") {
      return NextResponse.json({ error: "Meta does not report this number as connected to WhatsApp Cloud API. Complete registration or reconnect.", step: "phone_registration" }, { status: 409 })
    }

    // ── Step 4: Refresh Display Data in Database ──────────────────────────────
    const verifiedPhone = phoneResult.display_phone_number || data.phone_number
    const verifiedDisplay = phoneResult.verified_name || verifiedWabaName || data.display_name

    if (verifiedPhone || verifiedDisplay) {
      await supabaseAdmin
        .from("school_whatsapp")
        .update({
          phone_number: verifiedPhone,
          display_name: verifiedDisplay,
        })
        .eq("id", data.id)
    }

    console.log("[WhatsApp test] All verification steps passed successfully for school:", schoolId)

    return NextResponse.json({
      success: true,
      phoneNumber: verifiedPhone || data.phone_number_id,
      displayName: verifiedDisplay || null,
      wabaName: verifiedWabaName || null,
      qualityRating: phoneResult.quality_rating || null,
      grantedScopes,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : "The connected WhatsApp number could not be verified."
    console.error("[WhatsApp test] unexpected exception:", message)
    return NextResponse.json({ error: message, step: "unexpected_error" }, { status: 400 })
  }
}


