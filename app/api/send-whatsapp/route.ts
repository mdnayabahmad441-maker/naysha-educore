import { NextResponse } from "next/server"
import { requireAuthorizedProfile } from "@/lib/api-auth"
import {
  verifyAndConsumeInternalService,
  INTERNAL_SERVICE_HEADER,
  type InternalClaims,
  type InternalService,
} from "@/lib/internal-service-auth"
import { internalNonceStore } from "@/lib/internal-nonce-store"
import { getWhatsAppCloudStatus, sendWhatsAppCloudMessage, sendWhatsAppTemplateMessage } from "@/lib/whatsapp-cloud"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(req: Request) {
  const auth = await requireAuthorizedProfile(req, ["admin", "teacher"])
  if ("response" in auth) return auth.response
  const url = new URL(req.url)
  const schoolId = auth.profile.schoolId ?? undefined
  if (url.searchParams.has("schoolId") && url.searchParams.get("schoolId") !== schoolId) return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  if (!schoolId) return NextResponse.json({ error: "School is required." }, { status: 400 })

  const status = await getWhatsAppCloudStatus(schoolId)
  return NextResponse.json({
    success: true,
    provider: "whatsapp-cloud-api",
    configured: status.configured,
    source: status.source,
    missing: status.missing,
    apiVersion: status.apiVersion,
  })
}

export async function POST(req: Request) {
  try {
    const internalServices: InternalService[] = ["admission-enquiry", "admissions", "teacher-creation", "homework", "notifications"]
    let internal: InternalClaims | null = null
    let authorizedSchoolId: string | undefined

    if (req.headers.has(INTERNAL_SERVICE_HEADER)) {
      const verified = await verifyAndConsumeInternalService(req, internalServices, {
        store: internalNonceStore,
        expectedRoute: "/api/send-whatsapp",
      })
      if (!verified.ok) {
        return NextResponse.json(
          { error: verified.reason === "unavailable" ? "Internal authentication service unavailable." : "Unauthorized internal service." },
          { status: verified.status },
        )
      }
      internal = verified.claims
      authorizedSchoolId = internal.schoolId
    } else {
      const auth = await requireAuthorizedProfile(req, ["admin", "teacher"])
      if ("response" in auth) return auth.response
      authorizedSchoolId = auth.profile.schoolId ?? undefined
    }

    const body = await req.json()
    const phone = String(body?.phone || body?.to || "").trim()
    const message = String(body?.message || "").trim()
    const requestedSchoolId = body?.schoolId ? String(body.schoolId).trim() : undefined

    if (internal && requestedSchoolId !== internal.schoolId) {
      return NextResponse.json({ error: "Forbidden tenant claim." }, { status: 403 })
    }
    if (requestedSchoolId && (!authorizedSchoolId || requestedSchoolId !== authorizedSchoolId)) {
      return NextResponse.json({ error: "Forbidden tenant claim." }, { status: 403 })
    }
    const schoolId = authorizedSchoolId

    if (!phone || !message) {
      return NextResponse.json({ error: "Missing phone or message" }, { status: 400 })
    }
    if (!schoolId) return NextResponse.json({ error: "School is required to send WhatsApp messages." }, { status: 400 })

    const variables    = Array.isArray(body?.variables) ? (body.variables as string[]).map(String) : null
    const templateName = String(body?.templateName || process.env.WHATSAPP_TEMPLATE_NAME || "school_notice").trim()

    const result = variables
      ? await sendWhatsAppTemplateMessage({ phone, templateName, variables, schoolId })
      : await sendWhatsAppCloudMessage({ phone, message, schoolId })

    return NextResponse.json({ success: true, provider: "whatsapp-cloud-api", to: result.to, source: "source" in result ? result.source : undefined })
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : "Internal error"
    console.error("[send-whatsapp] Error:", errMsg)

    const isApiError =
      errMsg.includes("(#") ||
      errMsg.includes("template") ||
      errMsg.includes("Meta WhatsApp") ||
      errMsg.includes("Meta rejected") ||
      errMsg.includes("Meta did not confirm") ||
      errMsg.includes("OAuthException")

    return NextResponse.json({ success: false, error: errMsg }, { status: isApiError ? 502 : 500 })
  }
}
