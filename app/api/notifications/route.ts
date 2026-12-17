import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase-admin"
import { requireAuthorizedProfile } from "@/lib/api-auth"
import { getBaseUrl, postInternalWhatsApp } from "@/lib/internal-api"
import { requireNotificationEnabled } from "@/lib/notification-access"
import { belongsToSchool } from "@/lib/whatsapp-tenant-db"

export async function POST(req: Request) {
  try {
    let callerSchoolId: string | null = null
    {
      const auth = await requireAuthorizedProfile(req, ["admin", "teacher"])
      if ("response" in auth) return auth.response
      callerSchoolId = auth.profile.schoolId
    }

    const body = await req.json()
    const { school_id, student_id, title, message, type } = body

    if (!callerSchoolId) {
      return NextResponse.json({ error: "School is required" }, { status: 403 })
    }
    const requestedSchoolId = typeof school_id === "string" ? school_id.trim() : ""
    if (requestedSchoolId && requestedSchoolId !== callerSchoolId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    }
    const schoolId = callerSchoolId

    if (!schoolId || !student_id || !title || !message) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 })
    }

    const permissionCheck = await requireNotificationEnabled(schoolId, "general")
    if (permissionCheck) return permissionCheck

    const { data: student } = await supabaseAdmin
      .from("students")
      .select("id,school_id")
      .eq("id", student_id)
      .eq("school_id", schoolId)
      .maybeSingle()
    if (!belongsToSchool(student, schoolId)) return NextResponse.json({ error: "Student does not belong to this school." }, { status: 404 })

    const [{ data: studentParents }, { data: school }] = await Promise.all([
      supabaseAdmin.from("parents").select("name, phone, school_id").eq("student_id", student_id),
      supabaseAdmin.from("schools").select("name").eq("id", schoolId).maybeSingle(),
    ])
    if (studentParents?.some((row: { school_id?: string | null }) => !belongsToSchool(row, schoolId))) {
      return NextResponse.json({ error: "Parent does not belong to this school." }, { status: 403 })
    }
    const parent = studentParents?.find((row: { school_id?: string | null }) => belongsToSchool(row, schoolId)) || null

    const { error: dbError } = await supabaseAdmin
      .from("notifications")
      .insert({ school_id: schoolId, student_id, title, message, type: type || "general" })

    if (dbError) {
      console.error("[notifications] DB insert error:", dbError.message)
    }

    let whatsappStatus = "skipped"
    let whatsappError: string | null = null

    if (parent?.phone) {
      try {
        const sendResult = await postInternalWhatsApp(`${getBaseUrl(req)}/api/send-whatsapp`, {
            phone: String(parent.phone).trim(),
            message: `${school?.name || "School"}: ${title}\n${message}`,
            templateName: "school_notice",
            variables: [message],
            schoolId,                 // use school's own number if connected
        }, { service: "notifications", schoolId })

        if (sendResult.success) {
          whatsappStatus = "sent"
        } else {
          whatsappStatus = "failed"
          whatsappError = sendResult.error
          console.warn("[notifications] WhatsApp not sent:", whatsappError)
        }
      } catch (err) {
        console.error("[notifications] WhatsApp error:", err)
        whatsappStatus = "error"
        whatsappError = err instanceof Error ? err.message : "Unknown error"
      }
    } else {
      whatsappError = "No phone number on file for this student's parent"
    }

    return NextResponse.json({ success: true, whatsappStatus, whatsappError })
  } catch (err) {
    console.error("[notifications] Error:", err)
    return NextResponse.json({ error: "Internal error" }, { status: 500 })
  }
}
