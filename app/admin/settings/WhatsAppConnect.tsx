"use client"

import Script from "next/script"
import { useEffect, useRef, useState } from "react"
import { apiFetch } from "@/lib/api-client"

declare global { interface Window { FB?: { init: (options: Record<string, unknown>) => void; login: (callback: (response: { authResponse?: { code?: string } }) => void, options: Record<string, unknown>) => void } } }

type WaStatus = { connected: boolean; fallbackActive?: boolean; source?: "school" | "central"; connectionStatus?: string; phoneNumberId?: string | null; phoneNumber?: string | null; displayName?: string | null; businessAccountId?: string | null; connectedAt?: string | null; lastWebhookAt?: string | null; lastWebhookStatus?: string | null }
type MetaSession = { wabaId?: string; phoneNumberId?: string; signupEvent?: boolean }
type PhoneOption = { id: string; display_phone_number?: string; verified_name?: string }

function fmtDate(value?: string | null) { return value ? new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—" }

export default function WhatsAppConnect() {
  const [status, setStatus] = useState<WaStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [connecting, setConnecting] = useState(false)
  const [disconnecting, setDisconnecting] = useState(false)
  const [testing, setTesting] = useState(false)
  const [sdkReady, setSdkReady] = useState(false)
  const [phoneOptions, setPhoneOptions] = useState<PhoneOption[]>([])
  const [selectedPhoneId, setSelectedPhoneId] = useState("")
  const [confirmedPhoneId, setConfirmedPhoneId] = useState("")
  const [registrationRequired, setRegistrationRequired] = useState<boolean | null>(null)
  const [registrationPin, setRegistrationPin] = useState("")
  const [toast, setToast] = useState<{ type: "success" | "error"; msg: string } | null>(null)
  const session = useRef<MetaSession>({})
  const codeRef = useRef("")
  const stateRef = useRef("")
  const prepareConnectionRef = useRef<(code: string, metaSession: MetaSession) => Promise<void>>(async () => {})
  const prepareStartedRef = useRef(false)

  const showToast = (type: "success" | "error", msg: string) => { setToast({ type, msg }); window.setTimeout(() => setToast(null), 7000) }
  const fetchStatus = async () => {
    setLoading(true)
    try { const response = await apiFetch("/api/whatsapp/status"); const data = await response.json(); setStatus(response.ok ? data : { connected: false }) }
    catch { setStatus({ connected: false }) }
    finally { setLoading(false) }
  }

  useEffect(() => { void fetchStatus() }, [])
  useEffect(() => {
    const listener = (event: MessageEvent) => {
      if (
        event.origin !== "https://www.facebook.com" &&
        event.origin !== "https://web.facebook.com" &&
        event.origin !== "https://business.facebook.com"
      ) return
      try {
        const data = typeof event.data === "string" ? JSON.parse(event.data) : event.data
        if (data?.type !== "WA_EMBEDDED_SIGNUP") return
        if (data.event === "FINISH" || data.event === "FINISH_ONLY_WABA" || data.event === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING") {
          const eventWabaIds = [...new Set([...(Array.isArray(data.data?.messaging_account_ids) ? data.data.messaging_account_ids : []), ...(typeof data.data?.waba_id === "string" ? [data.data.waba_id] : [])].filter((id: unknown): id is string => typeof id === "string" && id.length > 0))]
          if (eventWabaIds.length > 1) {
            setConnecting(false); setRegistrationPin(""); setPhoneOptions([]); setSelectedPhoneId(""); setConfirmedPhoneId(""); setRegistrationRequired(null); codeRef.current = ""; session.current = {}; stateRef.current = ""; prepareStartedRef.current = false
            showToast("error", "Meta returned multiple WhatsApp Business Accounts. Restart signup and choose exactly one account.")
            return
          }
          session.current = {
            wabaId: eventWabaIds[0],
            phoneNumberId: data.data?.phone_number_id,
            signupEvent: true,
          }
          if (codeRef.current) void prepareConnectionRef.current(codeRef.current, session.current)
        } else if (data.event === "CANCEL") {
          setConnecting(false); setRegistrationPin(""); setPhoneOptions([]); setSelectedPhoneId(""); setConfirmedPhoneId(""); setRegistrationRequired(null); codeRef.current = ""; session.current = {}; stateRef.current = ""; prepareStartedRef.current = false; showToast("error", "WhatsApp connection was cancelled.")
        } else if (data.event === "ERROR") {
          setConnecting(false); setRegistrationPin(""); setPhoneOptions([]); setSelectedPhoneId(""); setConfirmedPhoneId(""); setRegistrationRequired(null); codeRef.current = ""; session.current = {}; stateRef.current = ""; prepareStartedRef.current = false; showToast("error", "Meta could not complete WhatsApp onboarding. Please try again.")
        }
      } catch { /* Ignore unrelated Facebook postMessage events. */ }
    }
    window.addEventListener("message", listener)
    return () => window.removeEventListener("message", listener)
  }, [])

  async function prepareConnection(code: string, metaSession: MetaSession) {
    if (prepareStartedRef.current) return
    prepareStartedRef.current = true
    try {
      const response = await apiFetch("/api/whatsapp/callback", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "prepare", code, wabaId: metaSession.wabaId, phoneNumberId: metaSession.phoneNumberId, state: stateRef.current }) })
      const data = await response.json()
      if (!response.ok || !Array.isArray(data.phones) || data.phones.length === 0) throw new Error(data.error || "Meta did not return a selectable phone number.")
      setPhoneOptions(data.phones)
      setSelectedPhoneId(metaSession.phoneNumberId && data.phones.some((phone: PhoneOption) => phone.id === metaSession.phoneNumberId) ? metaSession.phoneNumberId : "")
      setConfirmedPhoneId(""); setRegistrationRequired(null); setRegistrationPin(""); codeRef.current = ""; setConnecting(false)
      showToast("success", "Select and confirm the school’s phone number to continue.")
    } catch (error) {
      showToast("error", error instanceof Error ? error.message : "Connection failed")
      setRegistrationPin(""); setPhoneOptions([]); setSelectedPhoneId(""); setConfirmedPhoneId(""); setRegistrationRequired(null); codeRef.current = ""; stateRef.current = ""; session.current = {}; prepareStartedRef.current = false
    }
  }
  prepareConnectionRef.current = prepareConnection

  async function completeConnection(pin: string) {
    try {
      const response = await apiFetch("/api/whatsapp/callback", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "complete", state: stateRef.current, registrationPin: pin }) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || "Connection failed")
      showToast("success", "WhatsApp connected successfully. This school’s number is now active.")
      setRegistrationPin(""); setPhoneOptions([]); setSelectedPhoneId(""); setConfirmedPhoneId(""); setRegistrationRequired(null); codeRef.current = ""; stateRef.current = ""; session.current = {}; prepareStartedRef.current = false
      await fetchStatus()
    } catch (error) {
      setRegistrationPin(""); setPhoneOptions([]); setSelectedPhoneId(""); setConfirmedPhoneId(""); setRegistrationRequired(null); codeRef.current = ""; stateRef.current = ""; session.current = {}; prepareStartedRef.current = false
      showToast("error", error instanceof Error ? error.message : "Connection failed")
    } finally { setConnecting(false) }
  }

  async function confirmPhoneSelection() {
    if (!selectedPhoneId || confirmedPhoneId) return
    setConnecting(true)
    try {
      const response = await apiFetch("/api/whatsapp/phone-selection", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ state: stateRef.current, phoneNumberId: selectedPhoneId }) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || "Phone selection could not be confirmed")
      setConfirmedPhoneId(data.phoneNumberId); setRegistrationRequired(Boolean(data.registrationRequired))
      if (!data.registrationRequired) await completeConnection("")
      else showToast("success", "Phone selection confirmed. Enter its six-digit Cloud API PIN to finish setup.")
    } catch (error) { setRegistrationPin(""); showToast("error", error instanceof Error ? error.message : "Phone selection could not be confirmed") }
    finally { setConnecting(false) }
  }

  async function cancelPhoneSelection() {
    const state = stateRef.current
    setRegistrationPin(""); setPhoneOptions([]); setSelectedPhoneId(""); setConfirmedPhoneId(""); setRegistrationRequired(null); codeRef.current = ""; session.current = {}; stateRef.current = ""; prepareStartedRef.current = false; setConnecting(false)
    if (state) await apiFetch("/api/whatsapp/phone-selection", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "cancel", state }) }).catch(() => undefined)
    showToast("error", "WhatsApp phone selection was cancelled.")
  }

  async function startConnect() {
    if (!window.FB || !sdkReady) { showToast("error", "Meta onboarding is still loading. Please wait a moment and try again."); return }
    setConnecting(true); session.current = {}; codeRef.current = ""; prepareStartedRef.current = false
    setRegistrationPin(""); setPhoneOptions([]); setSelectedPhoneId(""); setConfirmedPhoneId(""); setRegistrationRequired(null)
    try {
      const response = await apiFetch("/api/whatsapp/connect", { method: "POST" }); const data = await response.json()
      if (!response.ok) throw new Error(data.error || "Could not start WhatsApp onboarding")
      stateRef.current = data.state
      codeRef.current = ""
      window.FB.init({ appId: data.appId, cookie: true, xfbml: false, version: data.sdkVersion || "v23.0" })
      const loginOptions = {
        config_id: data.configId,
        response_type: "code",
        override_default_response_type: true,
        auth_type: "rerequest",
        extras: { version: "v5" },
      }
      if (process.env.NODE_ENV !== "production") {
        console.info("[WhatsApp Embedded Signup] FB.login launch", {
          app_id: data.appId,
          config_id: data.configId,
          response_type: loginOptions.response_type,
          override_default_response_type: loginOptions.override_default_response_type,
          extras: loginOptions.extras,
        })
      }
      window.FB.login((result) => {
        const code = result.authResponse?.code
        if (!code) {
          setConnecting(false); setRegistrationPin(""); setPhoneOptions([]); setSelectedPhoneId(""); setConfirmedPhoneId(""); setRegistrationRequired(null); codeRef.current = ""; session.current = {}; stateRef.current = ""; prepareStartedRef.current = false
          showToast("error", "WhatsApp connection was cancelled or not authorized.")
          return
        }
        codeRef.current = code
        if (session.current.signupEvent) void prepareConnectionRef.current(code, session.current)
      }, loginOptions)
    } catch (error) { setConnecting(false); showToast("error", error instanceof Error ? error.message : "Could not start WhatsApp onboarding") }
  }

  function submitRegistrationPin() {
    if (!/^\d{6}$/.test(registrationPin)) { showToast("error", "The WhatsApp PIN must contain exactly six digits."); return }
    if (!confirmedPhoneId || registrationRequired !== true) { showToast("error", "Confirm the intended phone number before registering it."); return }
    setConnecting(true)
    void completeConnection(registrationPin)
  }

  async function disconnect() {
    if (!confirm("Disconnect this school’s WhatsApp number? Its notifications will stop until it is reconnected.")) return
    setDisconnecting(true)
    try { const response = await apiFetch("/api/whatsapp/disconnect", { method: "DELETE" }); const data = await response.json(); if (!response.ok) throw new Error(data.error); showToast("success", "WhatsApp number disconnected."); await fetchStatus() }
    catch (error) { showToast("error", error instanceof Error ? error.message : "Disconnect failed") }
    finally { setDisconnecting(false) }
  }

  async function testConnection() {
    setTesting(true)
    try {
      const response = await apiFetch("/api/whatsapp/test", { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      showToast("success", `Connection verified${data.phoneNumber ? ` for ${data.phoneNumber}` : ""}.`)
      await fetchStatus()
    } catch (error) {
      showToast("error", error instanceof Error ? error.message : "Connection test failed")
    } finally {
      setTesting(false)
    }
  }

  const connected = Boolean(status?.connected && status.source === "school")
  return <div className="max-w-2xl space-y-6">
    <Script src="https://connect.facebook.net/en_US/sdk.js" strategy="afterInteractive" onLoad={() => setSdkReady(true)} onError={() => showToast("error", "Meta onboarding could not be loaded. Check your internet connection and try again.")} />
    <div><h2 className="text-2xl font-semibold text-white">WhatsApp Business</h2><p className="mt-1.5 text-sm leading-6 text-slate-400">Connect this school’s WhatsApp Business number. Its notifications will be sent only from the connected school number.</p></div>
    {toast && <div className={`rounded-2xl border px-4 py-3 text-sm ${toast.type === "success" ? "border-emerald-400/20 bg-emerald-400/10 text-emerald-200" : "border-red-400/20 bg-red-400/10 text-red-200"}`}>{toast.msg}</div>}
    {phoneOptions.length > 0 && <div className="space-y-3 rounded-2xl border border-amber-400/20 bg-amber-400/5 p-4">
      <label htmlFor="wa-phone-selection" className="block text-sm font-medium text-slate-200">Select the exact phone number this school will connect</label>
      <select id="wa-phone-selection" value={confirmedPhoneId || selectedPhoneId} disabled={connecting || Boolean(confirmedPhoneId)} onChange={event => setSelectedPhoneId(event.target.value)} className="w-full rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-white">
        <option value="">Choose a number</option>
        {phoneOptions.map(phone => <option key={phone.id} value={phone.id}>{phone.display_phone_number || phone.id}{phone.verified_name ? ` — ${phone.verified_name}` : ""}</option>)}
      </select>
      {!confirmedPhoneId && <button onClick={() => void confirmPhoneSelection()} disabled={connecting || !selectedPhoneId} className="rounded-xl bg-amber-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{connecting ? "Confirming with Meta…" : "Confirm this phone number"}</button>}
      <button onClick={() => void cancelPhoneSelection()} disabled={connecting} className="rounded-xl border border-white/15 px-4 py-2 text-sm text-slate-300 disabled:opacity-60">Cancel setup</button>
      {confirmedPhoneId && registrationRequired === true && <>
        <label htmlFor="wa-registration-pin" className="block text-sm font-medium text-slate-200">Choose a six-digit WhatsApp Cloud API two-step verification PIN</label>
        <input id="wa-registration-pin" type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} value={registrationPin} onChange={event => setRegistrationPin(event.target.value.replace(/\D/g, "").slice(0, 6))} className="w-full rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-white" />
        <button onClick={submitRegistrationPin} disabled={connecting || registrationPin.length !== 6} className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{connecting ? "Verifying with Meta…" : "Register and finish connection"}</button>
        <p className="text-xs text-slate-400">This PIN is sent directly to Meta and is not saved by EduCore.</p>
      </>}
    </div>}
    {loading ? <div className="py-8 text-sm text-slate-400">Checking WhatsApp status…</div> : connected ? <div className="space-y-5 rounded-3xl border border-emerald-400/20 bg-emerald-400/5 p-6">
      <div className="flex items-center justify-between"><span className="font-semibold text-emerald-300">WhatsApp Connected ✓</span><span className="text-xs text-slate-400">{status?.connectionStatus || "connected"}</span></div>
      <div className="grid gap-2.5 text-sm"><Row label="School WhatsApp Number" value={status?.phoneNumber || "—"} /><Row label="Display Name" value={status?.displayName || "—"} /><Row label="WhatsApp Business Account" value={status?.businessAccountId || "—"} mono /><Row label="Connected" value={fmtDate(status?.connectedAt)} /></div>
      <div className="flex flex-wrap gap-3"><button onClick={() => void testConnection()} disabled={testing} className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{testing ? "Testing…" : "Test Connection"}</button><button onClick={() => void startConnect()} disabled={connecting} className="rounded-xl border border-white/15 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{connecting ? "Connecting…" : "Reconnect"}</button><button onClick={() => void disconnect()} disabled={disconnecting} className="rounded-xl border border-red-400/25 px-4 py-2 text-sm font-semibold text-red-300 disabled:opacity-60">{disconnecting ? "Disconnecting…" : "Disconnect"}</button></div>
    </div> : status?.connectionStatus === "authorization_required" ? (
      <div className="space-y-5 rounded-3xl border border-amber-400/25 bg-amber-400/5 p-6">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-amber-300">WhatsApp Authorization Incomplete</span>
          <span className="rounded-full bg-amber-400/10 px-2.5 py-0.5 text-xs font-medium text-amber-300 border border-amber-400/20">Permission Required</span>
        </div>
        <p className="text-sm leading-6 text-slate-300">
          A Meta setup was received, but the authorization token does not have permission to manage this school&apos;s WhatsApp number. Notifications will continue to route through EduCore until re-authorized.
        </p>
        <div className="grid gap-2.5 text-sm">
          <Row label="Selected Phone Number ID" value={status?.phoneNumberId || "—"} mono />
          <Row label="Selected Business Account" value={status?.businessAccountId || "—"} mono />
        </div>
        <div className="flex flex-wrap gap-3">
          <button onClick={() => void startConnect()} disabled={connecting || !sdkReady} className="rounded-xl bg-amber-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{connecting ? "Waiting for Meta…" : "Reconnect WhatsApp Number"}</button>
          <button onClick={() => void disconnect()} disabled={disconnecting} className="rounded-xl border border-red-400/25 px-4 py-2 text-sm font-semibold text-red-300 disabled:opacity-60">{disconnecting ? "Disconnecting…" : "Clear / Reset"}</button>
        </div>
      </div>
    ) : <div className="space-y-5 rounded-3xl border border-white/10 bg-white/5 p-6">
      <div><h3 className="font-semibold text-white">Connect Your School&apos;s WhatsApp Number</h3><p className="mt-1 text-sm leading-6 text-slate-400">Meta will securely guide you to select the school’s Business Portfolio, WhatsApp Business Account, and phone number.</p></div>
      {status?.fallbackActive && <div className="rounded-2xl border border-sky-400/20 bg-sky-400/10 px-4 py-3 text-sm text-sky-100">This school has not connected its own number yet. Notifications are currently sent through the EduCore WhatsApp number.</div>}
      <button onClick={() => void startConnect()} disabled={connecting || !sdkReady} className="w-full rounded-2xl bg-[#25D366] py-3.5 text-sm font-semibold text-white disabled:opacity-60">{connecting ? "Waiting for Meta…" : sdkReady ? "Connect WhatsApp Business Number" : "Loading Meta…"}</button>
      <p className="text-xs leading-5 text-slate-500">Use the Facebook account that manages this school’s Meta Business Portfolio. Cancelling Meta’s window leaves the current connection unchanged.</p>
    </div>}
  </div>
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) { return <div className="flex items-center justify-between rounded-2xl border border-white/10 bg-white/5 px-4 py-3"><span className="text-slate-400">{label}</span><span className={`max-w-[55%] truncate text-right text-slate-200 ${mono ? "font-mono text-xs" : "font-semibold"}`}>{value}</span></div> }
