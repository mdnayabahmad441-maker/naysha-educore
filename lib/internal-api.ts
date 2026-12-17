import { getInternalServiceHeaders, postInternalWhatsApp } from "@/lib/internal-service-auth"
export { postInternalWhatsApp }

export const getInternalApiHeaders = getInternalServiceHeaders

export function getBaseUrl(request: Request) {
  const url = new URL(request.url)
  return url.origin
}
