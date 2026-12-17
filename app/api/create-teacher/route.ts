import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase-admin"
import { getBaseUrl, postInternalWhatsApp } from "@/lib/internal-api"
import { requireAdminProfile } from "@/lib/api-auth"
import { sanitizeDatabaseError } from "@/lib/security"

export async function POST(req: Request) {
  const authResult = await requireAdminProfile(req)

  if ("response" in authResult) {
    return authResult.response
  }

  try {
    const body = await req.json()

    const {
      name,
      email,
      phone,
      qualification,
      experience_years,
      classes,
      subjects,
    } = body

    const schoolId = authResult.profile.schoolId
    const normalizedEmail = String(email || "").trim().toLowerCase()

    if (!name || !normalizedEmail || !schoolId) {
      return NextResponse.json({ error: "Missing fields" }, { status: 400 })
    }

    const { data: authData, error: authError } = await supabaseAdmin.auth.admin.createUser({
      email: normalizedEmail,
      email_confirm: true,
    })

    if (authError || !authData?.user) {
      const isDuplicate =
        authError?.message?.toLowerCase().includes("already registered") ||
        authError?.message?.toLowerCase().includes("already exists")
      return NextResponse.json(
        { error: isDuplicate ? "A user with this email address already exists." : "Failed to create authentication account." },
        { status: 400 }
      )
    }

    const authId = authData.user.id
    const teacherId = crypto.randomUUID()

    const { error: teacherError } = await supabaseAdmin
      .from("teachers")
      .insert({
        id: teacherId,
        auth_id: authId,
        name,
        email: normalizedEmail,
        phone,
        qualification,
        experience_years,
        school_id: schoolId,
      })

    if (teacherError) {
      return NextResponse.json({ error: sanitizeDatabaseError(teacherError, "Failed to create teacher record") }, { status: 400 })
    }

    await supabaseAdmin.from("profiles").upsert({
      id: authId,
      school_id: schoolId,
      role: "teacher",
    })

    await supabaseAdmin.auth.admin.updateUserById(authId, {
      user_metadata: {
        school_id: schoolId,
        role: "teacher",
        active_role: "teacher",
        must_set_password: true,
      },
    })

    if (classes?.length) {
      const rows = classes.map((classId: string) => ({
        teacher_id: teacherId,
        class_id: classId,
        school_id: schoolId,
      }))

      const { error: teacherClassesError } = await supabaseAdmin.from("teacher_classes").insert(rows)

      if (teacherClassesError) {
        return NextResponse.json({ error: sanitizeDatabaseError(teacherClassesError, "Failed to assign teacher classes") }, { status: 400 })
      }
    }

    if (subjects?.length) {
      const rows = subjects.map((item: { subject_id: string; class_id: string | null }) => ({
        teacher_id: teacherId,
        subject_id: item.subject_id,
        class_id: item.class_id,
        school_id: schoolId,
      }))

      const { error: teacherSubjectsError } = await supabaseAdmin.from("teacher_subjects").insert(rows)

      if (teacherSubjectsError) {
        return NextResponse.json({ error: sanitizeDatabaseError(teacherSubjectsError, "Failed to assign teacher subjects") }, { status: 400 })
      }
    }

    const baseUrl = getBaseUrl(req)
    const loginUrl = `${baseUrl}/login`

    if (phone) {
      const { data: schoolRow } = await supabaseAdmin
        .from("schools")
        .select("name")
        .eq("id", schoolId)
        .maybeSingle()

      const sendResult = await postInternalWhatsApp(`${baseUrl}/api/send-whatsapp`, {
          phone,
          message: `${schoolRow?.name || "School"}: Your teacher account is ready.\nLogin: ${loginUrl}\n\nUse your email. First-time? Set your password from the login screen.`,
          schoolId,
      }, { service: "teacher-creation", schoolId })
      if (!sendResult.success) console.warn("[create-teacher] WhatsApp credentials notice not sent:", sendResult.error)
    }

    await supabaseAdmin.from("notifications").insert({
      id: crypto.randomUUID(),
      school_id: schoolId,
      title: "New Teacher Added",
      message: `${name} has been added as a teacher`,
      type: "system",
    })

    return NextResponse.json({
      success: true,
      teacher: { id: teacherId },
    })
  } catch (err: any) {
    return NextResponse.json({ error: sanitizeDatabaseError(err, "Failed to create teacher account") }, { status: 500 })
  }
}
