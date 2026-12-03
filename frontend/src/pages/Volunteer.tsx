import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api'
import { useAuth } from '../auth'
import { ChangePasswordModal } from '../components/Layout'
import { KINDS, STATUS, STATUS_ORDER } from '../constants'
import { useNow } from '../hooks'
import type { MeInfo, UnitStatus } from '../types'
import { ago } from '../utils'

const SEND_EVERY_MS = 5000
const HEARTBEAT_MS = 15000

interface TrackerState {
  fix: GeolocationPosition | null
  lastSentAt: number | null
  error: string
  wakeLock: boolean
}

type WakeLockSentinelLike = { release: () => Promise<void> }
type BatteryLike = { level: number; addEventListener: (t: string, f: () => void) => void }

function geoError(err: GeolocationPositionError): string {
  if (err.code === err.PERMISSION_DENIED) return 'Has denegat el permís d\'ubicació. Activa\'l a la configuració del navegador per a aquesta web.'
  if (err.code === err.POSITION_UNAVAILABLE) return 'No es pot obtenir la ubicació (GPS desactivat o sense cobertura).'
  return 'El GPS triga a respondre… continuem intentant-ho.'
}

/** Envia la posició mentre `active` és cert. */
function useTracker(active: boolean): TrackerState {
  const [state, setState] = useState<TrackerState>({ fix: null, lastSentAt: null, error: '', wakeLock: false })
  const latest = useRef<GeolocationPosition | null>(null)
  const lastSent = useRef(0)
  const inflight = useRef(false)
  const battery = useRef<number | null>(null)

  useEffect(() => {
    const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryLike> }
    nav.getBattery?.().then((b) => {
      battery.current = Math.round(b.level * 100)
      b.addEventListener('levelchange', () => (battery.current = Math.round(b.level * 100)))
    }).catch(() => {})
  }, [])

  useEffect(() => {
    if (!active) return
    if (!('geolocation' in navigator)) {
      setState((s) => ({ ...s, error: 'Aquest navegador no permet obtenir la ubicació.' }))
      return
    }
    if (!window.isSecureContext) {
      setState((s) => ({ ...s, error: 'La ubicació només funciona amb HTTPS.' }))
    }

    const send = async (pos: GeolocationPosition, heartbeat: boolean) => {
      if (inflight.current) return
      inflight.current = true
      try {
        const c = pos.coords
        await api('/me/position', {
          body: {
            lat: c.latitude,
            lon: c.longitude,
            accuracy: c.accuracy,
            speed: c.speed,
            heading: c.heading,
            altitude: c.altitude,
            battery: battery.current,
            timestamp: heartbeat ? Date.now() : pos.timestamp,
          },
        })
        lastSent.current = Date.now()
        setState((s) => ({ ...s, lastSentAt: lastSent.current, error: '' }))
      } catch (e) {
        setState((s) => ({ ...s, error: `No s'ha pogut enviar la posició: ${(e as Error).message}` }))
      } finally {
        inflight.current = false
      }
    }

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        latest.current = pos
        setState((s) => ({ ...s, fix: pos }))
        if (Date.now() - lastSent.current >= SEND_EVERY_MS) send(pos, false)
      },
      (err) => setState((s) => ({ ...s, error: geoError(err) })),
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 30000 },
    )

    // Batec: si estàs aturat el GPS no notifica, però cal que la sala sàpiga que segueixes connectat
    const hb = window.setInterval(() => {
      const p = latest.current
      if (p && Date.now() - lastSent.current >= HEARTBEAT_MS) send(p, true)
    }, 5000)

    // Manté la pantalla encesa
    let lock: WakeLockSentinelLike | null = null
    const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<WakeLockSentinelLike> } }
    const acquire = async () => {
      try {
        if (nav.wakeLock && document.visibilityState === 'visible') {
          lock = await nav.wakeLock.request('screen')
          setState((s) => ({ ...s, wakeLock: true }))
        }
      } catch {
        setState((s) => ({ ...s, wakeLock: false }))
      }
    }
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        acquire()
        if (latest.current) send(latest.current, true)
      }
    }
    acquire()
    document.addEventListener('visibilitychange', onVis)

    return () => {
      navigator.geolocation.clearWatch(watchId)
      window.clearInterval(hb)
      document.removeEventListener('visibilitychange', onVis)
      lock?.release().catch(() => {})
      setState((s) => ({ ...s, wakeLock: false }))
    }
  }, [active])

  return state
}

export default function Volunteer() {
  const { user, logout, isStaff } = useAuth()
  const now = useNow(1000)
  const [me, setMe] = useState<MeInfo | null>(null)
  const [onDuty, setOnDuty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [showSetup, setShowSetup] = useState(false)
  const [pwdOpen, setPwdOpen] = useState(false)
  const tracker = useTracker(onDuty)

  const loadMe = useCallback(async () => {
    try {
      const m = await api<MeInfo>('/me')
      setMe(m)
      setOnDuty(m.user.on_duty)
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])

  useEffect(() => {
    loadMe()
    const t = window.setInterval(loadMe, 30000)
    return () => window.clearInterval(t)
  }, [loadMe])

  const toggleDuty = async () => {
    if (onDuty && !confirm('Segur que vols finalitzar el servei? La sala deixarà de veure la teva posició.')) return
    setBusy(true)
    setError('')
    try {
      await api('/me/duty', { body: { on_duty: !onDuty } })
      setOnDuty(!onDuty)
      loadMe()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const setStatus = async (status: UnitStatus) => {
    if (!me?.unit) return
    try {
      const unit = await api<MeInfo['unit']>(`/units/${me.unit.id}/status`, { body: { status } })
      setMe((m) => (m ? { ...m, unit } : m))
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const acc = tracker.fix?.coords.accuracy
  const sentAgo = tracker.lastSentAt ? (now - tracker.lastSentAt) / 1000 : null
  const healthy = onDuty && sentAgo !== null && sentAgo < 40 && !tracker.error

  return (
    <div className="vol">
      <header className="vol-head">
        <div>
          <div className="vol-name">{user?.full_name}</div>
          <div className="muted small">Protecció Civil</div>
        </div>
        <div className="row">
          {isStaff && <Link className="btn btn-small" to="/sala">Sala</Link>}
          <button className="btn btn-small" onClick={() => setPwdOpen(true)}>Clau</button>
          <button className="btn btn-small" onClick={logout}>Sortir</button>
        </div>
      </header>

      <section className="vol-card">
        {me?.unit ? (
          <>
            <div className="vol-unit" style={{ ['--c' as string]: me.unit.color }}>
              <span className="callsign big">{me.unit.callsign}</span>
              <span className="muted">{me.unit.name || KINDS[me.unit.kind]}</span>
            </div>
            {me.unit.notes && <div className="unit-notes">{me.unit.notes}</div>}
            <div className="vol-members">
              {me.unit_members.map((m) => (
                <div key={m.id} className="vol-member">
                  <span className={`sig ${m.on_duty ? 'sig-ok' : 'sig-none'}`} />
                  <span>{m.full_name}{m.is_unit_leader && <span className="tag">Cap</span>}</span>
                  {m.phone && m.id !== user?.id && <a href={`tel:${m.phone}`} className="call-link">📞</a>}
                </div>
              ))}
            </div>
          </>
        ) : (
          <div className="muted">No tens cap unitat assignada. La sala te n'assignarà una.</div>
        )}
      </section>

      <button className={`duty-btn ${onDuty ? 'duty-on' : ''}`} onClick={toggleDuty} disabled={busy || !me}>
        {onDuty ? 'FINALITZAR SERVEI' : 'INICIAR SERVEI'}
        <small>{onDuty ? 'Estàs compartint la teva ubicació' : 'Comença a compartir la teva ubicació'}</small>
      </button>

      {onDuty && (
        <section className={`vol-card gps ${healthy ? 'gps-ok' : 'gps-warn'}`}>
          <div className="gps-row">
            <span className={`sig ${healthy ? 'sig-ok' : 'sig-stale'}`} />
            <strong>{healthy ? 'Enviant ubicació' : tracker.fix ? 'Problemes d\'enviament' : 'Esperant senyal GPS…'}</strong>
          </div>
          <div className="gps-grid">
            <div><span className="muted small">Precisió</span><div>{acc != null ? `± ${Math.round(acc)} m` : '—'}</div></div>
            <div><span className="muted small">Últim enviament</span><div>{tracker.lastSentAt ? ago(new Date(tracker.lastSentAt).toISOString(), now) : '—'}</div></div>
            <div><span className="muted small">Pantalla</span><div>{tracker.wakeLock ? 'Sempre encesa' : 'Normal'}</div></div>
          </div>
          {tracker.error && <div className="error">{tracker.error}</div>}
          <p className="hint">Mantén aquesta pantalla oberta. Si bloqueges el mòbil o canvies d'aplicació, és possible que s'aturi l'enviament.</p>
        </section>
      )}

      {me?.unit && (
        <section className="vol-card">
          <div className="label">Estat de la unitat</div>
          <div className="status-grid">
            {STATUS_ORDER.map((s) => (
              <button
                key={s}
                className={`status-btn ${me.unit!.status === s ? 'status-on' : ''}`}
                style={{ ['--s' as string]: STATUS[s].color }}
                onClick={() => setStatus(s)}
              >
                {STATUS[s].label}
              </button>
            ))}
          </div>
        </section>
      )}

      {error && <div className="error">{error}</div>}

      {me && (
        <section className="vol-card">
          <button className="link-btn" onClick={() => setShowSetup((o) => !o)}>
            {showSetup ? '▾' : '▸'} Enviar la ubicació amb el mòbil bloquejat (Traccar / OwnTracks)
          </button>
          {showSetup && (
            <div className="setup">
              <p>Per a serveis llargs, instal·la una d'aquestes apps gratuïtes. Envia la ubicació encara que la pantalla estigui apagada.</p>
              <h4>Traccar Client (recomanada)</h4>
              <ol>
                <li>Instal·la <b>Traccar Client</b> (App Store / Google Play).</li>
                <li>URL del servidor: <CopyField value={me.tracker.traccar_url} /></li>
                <li>Identificador del dispositiu: <CopyField value={me.tracker.token} /></li>
                <li>Precisió: <b>Alta</b> · Interval: <b>10 s</b> · Distància: <b>10 m</b>.</li>
                <li>Activa el servei a l'app. A iOS, dona permís d'ubicació «Sempre».</li>
              </ol>
              <h4>OwnTracks</h4>
              <ol>
                <li>Mode: <b>HTTP</b>.</li>
                <li>URL: <CopyField value={me.tracker.owntracks_url} /></li>
                <li>Mode de monitoratge: <b>Move</b>.</li>
              </ol>
              <p className="muted small">Aquest identificador és personal: no el comparteixis. Quan acabis el servei, atura també l'app externa.</p>
            </div>
          )}
        </section>
      )}
      {pwdOpen && <ChangePasswordModal onClose={() => setPwdOpen(false)} />}
    </div>
  )
}

function CopyField({ value }: { value: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <span className="copy-field">
      <code>{value}</code>
      <button
        type="button"
        className="btn btn-small"
        onClick={() => {
          navigator.clipboard?.writeText(value).then(() => {
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          })
        }}
      >
        {copied ? 'Copiat' : 'Copiar'}
      </button>
    </span>
  )
}
