type SupabaseLike = {
  from(table: string): {
    delete(): { eq(column: string, value: string): PromiseLike<{ error: { message: string } | null }> }
  }
}

export async function deleteSchoolWhatsAppConnection(client: SupabaseLike, schoolId: string) {
  return client.from("school_whatsapp").delete().eq("school_id", schoolId)
}

export function belongsToSchool(record: { school_id?: string | null } | null | undefined, schoolId: string) {
  return Boolean(record?.school_id && record.school_id === schoolId)
}

