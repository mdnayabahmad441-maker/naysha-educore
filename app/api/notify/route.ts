import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase-admin"
import { getBaseUrl, postInternalWhatsApp } from "@/lib/internal-api"
import { ensureSameSchool, requireAdminProfile } from "@/lib/api-auth"
import { verifyAndConsumeInternalService, INTERNAL_SERVICE_HEADER } from "@/lib/internal-service-auth"
import { internalNonceStore } from "@/lib/internal-nonce-store"
import { requireNotificationEnabled } from "@/lib/notification-access"

export async function POST(req: Request) {
  try {
    const body = await req.json()
    const { type, refId } = body

    if (type !== "payment") {
      return NextResponse.json({ error: "Invalid type" }, { status: 400 })
    }

    let adminSchoolId: string | null = null
    if (req.headers.has(INTERNAL_SERVICE_HEADER)) {
      const verified = await verifyAndConsumeInternalService(req, ["payment-retry"], {
        store: internalNonceStore,
        expectedRoute: "/api/notify",
      })
      if (!verified.ok) {
        return NextResponse.json(
          { error: verified.reason === "unavailable" ? "Internal authentication service unavailable." : "Unauthorized internal service." },
          { status: verified.status },
        )
      }
      adminSchoolId = verified.claims.schoolId
    } else {
      const authResult = await requireAdminProfile(req)
      if ("response" in authResult) {
        return authResult.response
      }

      adminSchoolId = authResult.profile.schoolId
    }

    const requestedSchoolId = typeof body?.schoolId === "string"
      ? body.schoolId.trim()
      : typeof body?.school_id === "string"
        ? body.school_id.trim()
        : ""
    if (requestedSchoolId && (!adminSchoolId || requestedSchoolId !== adminSchoolId)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    }

    const { data: payment } = await supabaseAdmin
      .from("payments")
      .select("*")
      .eq("id", refId)
      .single()

    if (!payment) {
      return NextResponse.json({ error: "Payment not found" }, { status: 404 })
    }

    if (!adminSchoolId || adminSchoolId !== payment.school_id) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    }

    const permissionCheck = await requireNotificationEnabled(payment.school_id, "fee")
    if (permissionCheck) return permissionCheck

    const { data: student } = await supabaseAdmin
      .from("students")
      .select("id,name,school_id")
      .eq("id", payment.student_id)
      .eq("school_id", payment.school_id)
      .single()
    if (!student || student.school_id !== payment.school_id) {
      return NextResponse.json({ error: "Payment student does not belong to this school." }, { status: 404 })
    }

    const { data: studentParents } = await supabaseAdmin
      .from("parents")
      .select("name,email,phone,school_id")
      .eq("student_id", payment.student_id)
    if (studentParents?.some((row: { school_id?: string | null }) => row.school_id !== payment.school_id)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    }
    const parent = studentParents?.find((row: { school_id?: string | null }) => row.school_id === payment.school_id) || null

    const { data: school } = await supabaseAdmin
      .from("schools")
      .select("name")
      .eq("id", payment.school_id)
      .single()

    const { data: enrollments } = await supabaseAdmin
      .from("student_enrollments")
      .select("roll_number, class_id, school_id")
      .eq("student_id", payment.student_id)
    if (enrollments?.some((row: { school_id?: string | null }) => row.school_id !== payment.school_id)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    }
    const enrollment = enrollments?.find((row: { school_id?: string | null }) => row.school_id === payment.school_id) || null

    if (adminSchoolId) {
      const schoolMismatch = ensureSameSchool(
        { userId: "", schoolId: adminSchoolId, role: "admin" },
        enrollment?.school_id || payment.school_id
      )

      if (schoolMismatch) {
        return schoolMismatch
      }
    }

    let className = "N/A"
    let roll = "-"

    if (enrollment) {
      roll = enrollment.roll_number || "-"

      const { data: cls } = await supabaseAdmin
        .from("classes")
        .select("name, school_id")
        .eq("id", enrollment.class_id)
        .eq("school_id", payment.school_id)
        .single()
      if (cls && cls.school_id !== payment.school_id) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 })
      }

      className = cls?.name || "N/A"
    }

    const baseUrl = getBaseUrl(req)
    const receiptUrl = `${baseUrl}/receipt/${payment.id}`
    let whatsappStatus = "skipped"
    let whatsappError: string | null = null

    if (parent?.phone) {
      try {
        const whatsappMessage = `${school?.name || "School"}: Payment received for ${student?.name}. Class: ${className}. Roll: ${roll}. Amount: Rs.${payment.amount}. Receipt: ${receiptUrl}`
        const sendResult = await postInternalWhatsApp(`${baseUrl}/api/send-whatsapp`, {
            phone: parent.phone,
            message: whatsappMessage,
            templateName: "school_notice",
            variables: [whatsappMessage],
            schoolId: payment.school_id,   // use school's own WhatsApp number if connected
        }, { service: "notifications", schoolId: payment.school_id })
        whatsappStatus = sendResult.success ? "sent" : "failed"
        whatsappError = sendResult.error
        if (!sendResult.success) console.warn("[notify] Payment WhatsApp notification not sent:", sendResult.error)
      } catch (err) {
        console.error("WhatsApp error:", err)
        whatsappStatus = "error"
        whatsappError = err instanceof Error ? err.message : "WhatsApp error"
      }
    }

    const { error: logError } = await supabaseAdmin.from("notifications_log").insert({
      type: "payment",
      ref_id: payment.id,
      student_id: payment.student_id,
      school_id: payment.school_id,
      phone: parent?.phone || null,
      whatsapp_status: whatsappStatus,
    })

    if (logError) {
      console.warn("Notification log skipped:", logError.message)
    }

    return NextResponse.json({
      success: true,
      paymentOperationStatus: "completed",
      notificationStatus: whatsappStatus === "sent" ? "sent" : whatsappStatus === "skipped" ? "skipped" : "failed",
      whatsappStatus,
      whatsappError,
    })
  } catch (err) {
    console.error("SERVER ERROR:", err)
    return NextResponse.json({ error: "Server error" }, { status: 500 })
  }
}
