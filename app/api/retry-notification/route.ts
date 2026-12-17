import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase-admin"
import { getBaseUrl, getInternalApiHeaders } from "@/lib/internal-api"
import { requireAdminProfile } from "@/lib/api-auth"

export async function POST(req: Request) {
  const authResult = await requireAdminProfile(req)

  if ("response" in authResult) {
    return authResult.response
  }

  const body = await req.json()
  const { logId } = body
  const requestedSchoolId = typeof body?.schoolId === "string"
    ? body.schoolId.trim()
    : typeof body?.school_id === "string"
      ? body.school_id.trim()
      : ""
  if (requestedSchoolId && (!authResult.profile.schoolId || requestedSchoolId !== authResult.profile.schoolId)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  }

  const { data: log } = await supabaseAdmin
    .from("notifications_log")
    .select("*")
    .eq("id", logId)
    .single()

  if (!log || log.type !== "payment" || !log.ref_id) {
    return NextResponse.json({ error: "Log not found" }, { status: 404 })
  }

  if (authResult.profile.schoolId !== log.school_id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  }

  const baseUrl = getBaseUrl(req)

  try {
    const response = await fetch(`${baseUrl}/api/notify`, {
      method: "POST",
      headers: getInternalApiHeaders("payment-retry", log.school_id, undefined, "/api/notify"),
      body: JSON.stringify({ type: "payment", refId: log.ref_id }),
    })
    const result = await response.json().catch(() => null)
    if (!response.ok || result?.success !== true) {
      return NextResponse.json({ success: false, error: result?.error || "The payment notification retry could not be completed." }, { status: 502 })
    }
    return NextResponse.json({ success: true, paymentOperationStatus: "completed", notificationStatus: result.notificationStatus, whatsappStatus: result.whatsappStatus, whatsappError: result.whatsappError })
  } catch {
    return NextResponse.json({ success: false, error: "The payment notification retry could not be authenticated or delivered." }, { status: 503 })
  }
}
