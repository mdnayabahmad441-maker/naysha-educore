export type MetaFetch = typeof fetch

export function canActivateWhatsAppConnection(input: {
  permissionsVerified: boolean
  wabaPhoneLinkVerified: boolean
  webhookSubscriptionVerified: boolean
  phoneConnected: boolean
  registrationRequired: boolean
  registrationSucceeded: boolean
}) {
  return input.permissionsVerified && input.wabaPhoneLinkVerified && input.webhookSubscriptionVerified && input.phoneConnected &&
    (!input.registrationRequired || input.registrationSucceeded)
}

export async function verifyWhatsAppPhoneOperational(
  graphBase: string,
  phoneNumberId: string,
  accessToken: string,
  fetchImpl: MetaFetch = fetch,
) {
  try {
    const response = await fetchImpl(`${graphBase}/${encodeURIComponent(phoneNumberId)}?fields=id,status,platform_type,is_on_biz_app`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
    })
    const result = await parseMetaResponse(response)
    return result.ok && result.data?.id === phoneNumberId && result.data?.status === "CONNECTED" && result.data?.platform_type === "CLOUD_API"
  } catch {
    return false
  }
}

export async function isWhatsAppAppSubscribed(
  graphBase: string,
  wabaId: string,
  appId: string,
  accessToken: string,
  fetchImpl: MetaFetch = fetch,
) {
  try {
    const response = await fetchImpl(`${graphBase}/${encodeURIComponent(wabaId)}/subscribed_apps`, {
      headers: { Authorization: `Bearer ${accessToken}` }, cache: "no-store",
    })
    const result = await parseMetaResponse(response)
    const apps: Array<{ id?: string; whatsapp_business_api_data?: { id?: string } }> = result.data?.data || []
    return result.ok && apps.some(app => app.id === appId || app.whatsapp_business_api_data?.id === appId)
  } catch {
    return false
  }
}

export async function verifyWhatsAppConnection(
  graphBase: string,
  appId: string,
  appSecret: string,
  wabaId: string,
  phoneNumberId: string,
  accessToken: string,
  fetchImpl: MetaFetch = fetch,
) {
  try {
    const debugUrl = new URL(`${graphBase}/debug_token`)
    debugUrl.searchParams.set("input_token", accessToken)
    debugUrl.searchParams.set("access_token", `${appId}|${appSecret}`)
    const debugResponse = await fetchImpl(debugUrl, { cache: "no-store" })
    const debugResult = await parseMetaResponse(debugResponse)
    if (!debugResult.ok || !validateWhatsAppPermissions(debugResult.data?.data || {}, wabaId).valid) return false
    if (!await verifyWhatsAppPhoneOperational(graphBase, phoneNumberId, accessToken, fetchImpl)) return false
    return await isWhatsAppAppSubscribed(graphBase, wabaId, appId, accessToken, fetchImpl)
  } catch {
    return false
  }
}

export function validateWhatsAppPermissions(
  token: { is_valid?: boolean; scopes?: string[]; granular_scopes?: Array<{ scope?: string; target_ids?: string[] }> },
  wabaId?: string,
) {
  if (token.is_valid !== true) return { valid: false as const, reason: "invalid_token" as const }
  const scopes = new Set([...(token.scopes || []), ...(token.granular_scopes || []).map(scope => scope.scope || "")])
  const required = ["whatsapp_business_management", "whatsapp_business_messaging"]
  const missing = required.filter(scope => !scopes.has(scope))
  if (missing.length) return { valid: false as const, reason: "missing_permissions" as const, missing }
  if (wabaId) {
    for (const permission of required) {
      const grant = token.granular_scopes?.find(scope => scope.scope === permission)
      if (grant?.target_ids?.length && !grant.target_ids.includes(wabaId)) {
        return { valid: false as const, reason: "asset_not_granted" as const }
      }
    }
  }
  return { valid: true as const }
}

async function parseMetaResponse(response: Response) {
  const data = await response.json().catch(() => null)
  return { ok: response.ok, data }
}

export async function subscribeWhatsAppWaba(
  graphBase: string,
  wabaId: string,
  accessToken: string,
  fetchImpl: MetaFetch = fetch,
) {
  const response = await fetchImpl(`${graphBase}/${encodeURIComponent(wabaId)}/subscribed_apps`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
  })
  const result = await parseMetaResponse(response)
  return result.ok && result.data?.success === true
}

export async function subscribeAndVerifyWhatsAppWaba(
  graphBase: string,
  wabaId: string,
  appId: string,
  accessToken: string,
  options: { fetchImpl?: MetaFetch; wait?: (ms: number) => Promise<void>; delaysMs?: number[] } = {},
) {
  const fetchImpl = options.fetchImpl || fetch
  const response = await fetchImpl(`${graphBase}/${encodeURIComponent(wabaId)}/subscribed_apps`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
  })
  const result = await parseMetaResponse(response)
  if (!result.ok || result.data?.success !== true) return false

  const delays = options.delaysMs || [200, 400, 800, 1600]
  const wait = options.wait || (ms => new Promise(resolve => setTimeout(resolve, ms)))
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    if (await isWhatsAppAppSubscribed(graphBase, wabaId, appId, accessToken, fetchImpl)) return true
    if (attempt < delays.length) await wait(delays[attempt])
  }
  return false
}

export async function registerWhatsAppPhone(
  graphBase: string,
  phoneNumberId: string,
  accessToken: string,
  pin: string,
  fetchImpl: MetaFetch = fetch,
) {
  if (!/^\d{6}$/.test(pin)) return false
  const response = await fetchImpl(`${graphBase}/${encodeURIComponent(phoneNumberId)}/register`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", pin }),
  })
  const result = await parseMetaResponse(response)
  return result.ok && result.data?.success === true
}

