const VERSION_PATTERN = /^v\d+\.0$/

export const WHATSAPP_CLOUD_API_VERSION = (() => {
  const configured = process.env.WHATSAPP_CLOUD_API_VERSION?.trim()
  if (!configured) return "v23.0"
  if (!VERSION_PATTERN.test(configured)) {
    throw new Error("WHATSAPP_CLOUD_API_VERSION must use the format vNN.0")
  }
  return configured
})()

export const WHATSAPP_GRAPH_API_BASE = `https://graph.facebook.com/${WHATSAPP_CLOUD_API_VERSION}`

