import { supabaseAdmin } from "@/lib/supabase-admin"
import { WHATSAPP_CLOUD_API_VERSION, WHATSAPP_GRAPH_API_BASE } from "@/lib/whatsapp-meta-version"
import { selectWhatsAppSender } from "@/lib/whatsapp-sender-selection"
import { verifyWhatsAppConnection } from "@/lib/whatsapp-meta-onboarding"

const META_API_VERSION = WHATSAPP_CLOUD_API_VERSION
const META_API_BASE = WHATSAPP_GRAPH_API_BASE

// ── Config resolution ──────────────────────────────────────────────────────────
// A school's own WhatsApp credentials always take priority. Schools that have
// not onboarded a number use the EduCore sender configured on the server.
// The fallback is sender-only: credentials are never copied between schools.

type MetaConfig = {
  token: string
  phoneNumberId: string
  source: "school" | "central"
}

async function getMetaConfig(schoolId?: string): Promise<MetaConfig | null> {
  let schoolConfig: { school_id?: string; access_token?: string | null; phone_number_id?: string | null; phone_number?: string | null; status?: string | null } | null = null
  if (schoolId) {
    const { data } = await supabaseAdmin
      .from("school_whatsapp")
      .select("school_id, access_token, phone_number_id, phone_number, business_account_id, status")
      .eq("school_id", schoolId)
      .maybeSingle()
    if (
      data?.status === "connected" && data.access_token && data.phone_number_id && data.business_account_id &&
      await verifyWhatsAppConnection(WHATSAPP_GRAPH_API_BASE, process.env.META_APP_ID || "", process.env.META_APP_SECRET || "", data.business_account_id, data.phone_number_id, data.access_token)
    ) schoolConfig = data
  }

  return selectWhatsAppSender(schoolId, schoolConfig, {
    token: process.env.META_WHATSAPP_TOKEN,
    phoneNumberId: process.env.META_PHONE_NUMBER_ID,
  })
}

// ── Status check ───────────────────────────────────────────────────────────────

export async function getWhatsAppCloudStatus(schoolId?: string) {
  if (schoolId) {
    const { data } = await supabaseAdmin
      .from("school_whatsapp")
      .select("access_token, phone_number_id, phone_number, display_name, created_at, business_account_id, status")
      .eq("school_id", schoolId)
      .maybeSingle()

    if (data?.access_token && data?.phone_number_id) {
      const isFullyVerified = data.status === "connected" && Boolean(data.phone_number && !data.phone_number.startsWith("ID:")) && Boolean(
        data.business_account_id && data.access_token && process.env.META_APP_ID && process.env.META_APP_SECRET &&
        await verifyWhatsAppConnection(WHATSAPP_GRAPH_API_BASE, process.env.META_APP_ID, process.env.META_APP_SECRET, data.business_account_id, data.phone_number_id, data.access_token)
      )
      return {
        configured: isFullyVerified,
        missing: isFullyVerified ? [] : ["WHATSAPP_PERMISSION_VERIFICATION_REQUIRED"],
        source: "school" as const,
        connectionStatus: isFullyVerified ? "connected" : "connection_error",
        fallbackActive: Boolean(process.env.META_WHATSAPP_TOKEN && process.env.META_PHONE_NUMBER_ID),
        phoneNumberId: data.phone_number_id,
        phoneNumber: data.phone_number ?? null,
        displayName: data.display_name ?? null,
        connectedAt: data.created_at ?? null,
        businessAccountId: data.business_account_id ?? null,
        lastWebhookAt: null,
        lastWebhookStatus: isFullyVerified ? "subscribed" : "pending",
        provider: "meta-cloud-api",
        apiVersion: META_API_VERSION,
      }
    }
  }

  const centralToken = process.env.META_WHATSAPP_TOKEN
  const centralPhoneNumberId = process.env.META_PHONE_NUMBER_ID
  if (centralToken && centralPhoneNumberId) {
    return {
      configured: true,
      missing: [] as string[],
      source: "central" as const,
      connectionStatus: "fallback",
      phoneNumberId: centralPhoneNumberId,
      phoneNumber: null,
      displayName: "EduCore WhatsApp",
      connectedAt: null,
      businessAccountId: null,
      lastWebhookAt: null,
      lastWebhookStatus: null,
      provider: "meta-cloud-api",
      apiVersion: META_API_VERSION,
    }
  }

  return {
    configured: false,
    missing: ["SCHOOL_WHATSAPP_CONNECTION", "META_WHATSAPP_TOKEN", "META_PHONE_NUMBER_ID"],
    source: "central" as const,
    connectionStatus: "not_connected",
    phoneNumberId: null,
    phoneNumber: null,
    displayName: null,
    connectedAt: null,
    businessAccountId: null,
    lastWebhookAt: null,
    lastWebhookStatus: null,
    provider: "meta-cloud-api",
    apiVersion: META_API_VERSION,
  }
}

export async function isWhatsAppCloudConfigured(schoolId?: string) {
  const status = await getWhatsAppCloudStatus(schoolId)
  return status.configured
}

// ── Phone normalisation ────────────────────────────────────────────────────────

function parsePhone(phone: string): string | null {
  let n = String(phone || "").trim().replace(/\s+/g, "").replace(/^whatsapp:/i, "")
  if (n.startsWith("+")) n = n.slice(1)
  n = n.replace(/\D/g, "")
  if (n.startsWith("0")) n = n.slice(1)
  if (n.length === 10) return `91${n}`
  if (n.length === 12 && n.startsWith("91")) return n
  if (n.length > 10) return n
  return null
}

const sanitize = (s: string) =>
  String(s).replace(/[\t\n\r]/g, " ").replace(/ {3,}/g, "  ").trim()

// ── Sending ────────────────────────────────────────────────────────────────────

export async function sendWhatsAppTemplateMessage({
  phone,
  templateName,
  variables,
  languageCode = "en",
  schoolId,
}: {
  phone: string
  templateName: string
  variables: string[]
  languageCode?: string
  schoolId?: string
}): Promise<{ to: string; messageId: string | null; source: "school" | "central" }> {
  const config = await getMetaConfig(schoolId)

  if (!config) {
    throw new Error("WhatsApp is not configured. Connect the school’s number or configure the EduCore fallback sender.")
  }

  const to = parsePhone(phone)
  if (!to) throw new Error("Invalid phone number")

  const payload = {
    messaging_product: "whatsapp",
    to,
    type: "template",
    template: {
      name: templateName,
      language: { code: languageCode },
      components: variables.length > 0
        ? [{ type: "body", parameters: variables.map(v => ({ type: "text", text: sanitize(v) })) }]
        : [],
    },
  }

  const response = await fetch(`${META_API_BASE}/${config.phoneNumberId}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  })

  const data = await response.json()

  if (!response.ok) {
    const errObj = data?.error || {}
    const code = errObj.code ? ` (Meta error ${String(errObj.code).slice(0, 12)})` : ""
    console.warn(`[Meta WhatsApp][${config.source}] send rejected with HTTP ${response.status}${code}`)
    throw new Error(`Meta rejected this WhatsApp message${code}. Check the approved template and sender permissions.`)
  }

  if (!data?.messages?.[0]?.id) throw new Error("Meta did not confirm a WhatsApp message ID.")

  return { to, messageId: data?.messages?.[0]?.id ?? null, source: config.source }
}

export async function sendWhatsAppCloudMessage({
  phone,
  message,
  schoolId,
}: {
  schoolId?: string
  phone: string
  message: string
  schoolName?: string
  parentName?: string
}) {
  const templateName = process.env.WHATSAPP_TEMPLATE_NAME || "school_notice"
  const result = await sendWhatsAppTemplateMessage({
    phone,
    templateName,
    variables: [sanitize(message)],
    schoolId,
  })
  return { to: result.to, data: { messageId: result.messageId }, source: result.source }
}
