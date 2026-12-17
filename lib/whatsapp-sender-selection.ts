export type StoredWhatsAppSender = {
  school_id?: string
  access_token?: string | null
  phone_number_id?: string | null
  phone_number?: string | null
  status?: string | null
}

export type WhatsAppSenderConfig = { token: string; phoneNumberId: string; source: "school" | "central" }

export function selectWhatsAppSender(
  schoolId: string | undefined,
  school: StoredWhatsAppSender | null | undefined,
  central: { token?: string; phoneNumberId?: string },
): WhatsAppSenderConfig | null {
  if (
    schoolId && school?.school_id === schoolId && school.status === "connected" &&
    school.access_token?.trim() && school.phone_number_id?.trim() &&
    school.phone_number?.trim() && !school.phone_number.startsWith("ID:")
  ) {
    return { token: school.access_token.trim(), phoneNumberId: school.phone_number_id.trim(), source: "school" }
  }
  if (central.token?.trim() && central.phoneNumberId?.trim()) {
    return { token: central.token.trim(), phoneNumberId: central.phoneNumberId.trim(), source: "central" }
  }
  return null
}

