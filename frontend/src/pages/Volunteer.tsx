import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api'
import { useAppName } from '../appName'
import { useAuth } from '../auth'
import { ChangePasswordModal } from '../components/Layout'
import { TrackerSetup } from '../components/TrackerSetup'
import { KINDS, STATUS, STATUS_ORDER } from '../constants'
import { useNow } from '../hooks'
import type { MeInfo, UnitStatus } from '../types'
import { ago } from '../utils'

const SEND_EVERY_MS = 5000
const HEARTBEAT_MS = 15000

interface TrackerState {
  fix: GeolocationPosition | null
  lastSentAt: number | null
  pending: number
  error: string
  wakeLock: boolean
}

type WakeLockSentinelLike = { release: () => Promise<void> }
type BatteryLike = { level: number; addEventListener: (t: string, f: () => void) => void }

interface QueuedPoint {
  lat: number
  lon: number
  accuracy: number | null
  speed: number | null
  heading: number | null
  altitude: number | null
  battery: number | null
  timestamp: number
}

const QUEUE_KEY = 'pc_pos_queue'
const QUEUE_MAX = 5000
const BATCH = 200

function loadQueue(): QueuedPoint[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY)
    const q = raw ? (JSON.parse(raw) as QueuedPoint[]) : []
    return Array.isArray(q) ? q : []
  } catch {
    return []
  }
}

function saveQueue(q: QueuedPoint[]) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(q))
  } catch {
    /* emmagatzematge ple o no disponible: la cua continua en memòria */
  }
}

function geoError(err: GeolocationPositionError): string {
  if (err.code === err.PERMISSION_DENIED) return 'Has denegat el permís d\'ubicació. Activa\'l a la configuració del navegador per a aquesta web.'
  if (err.code === err.POSITION_UNAVAILABLE) return 'No es pot obtenir la ubicació (GPS desactivat o sense cobertura).'
  return 'El GPS triga a respondre… continuem intentant-ho.'
}

/**
 * Envia la posició mentre `active` és cert.
 * Totes les posicions passen per una cua persistent (localStorage): si no hi ha cobertura
 * o el servidor no respon, es guarden i s'envien en lot quan es recupera la connexió.
 * El servidor és idempotent, de manera que els reenviaments no generen duplicats.
 */
function useTracker(active: boolean): TrackerState {
  const [state, setState] = useState<TrackerState>(() => ({ fix: null, lastSentAt: null, pending: loadQueue().length, error: '', wakeLock: false }))
  const latest = useRef<GeolocationPosition | null>(null)
  const queue = useRef<QueuedPoint[]>(loadQueue())
  const lastQueued = useRef(0)
  const inflight = useRef(false)
  const battery = useRef<number | null>(null)

  useEffect(() => {
    const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryLike> }
    nav.getBattery?.().then((b) => {
      battery.current = Math.round(b.level * 100)
      b.addEventListener('levelchange', () => (battery.current = Math.round(b.level * 100)))
    }).catch(() => {})
  }, [])

  const flush = useCallback(async () => {
    if (inflight.current || queue.current.length === 0) return
    inflight.current = true
    try {
      while (queue.current.length > 0) {
        const batch = queue.current.slice(0, BATCH)
        await api('/me/positions', { body: { positions: batch } })
        queue.current = queue.current.slice(batch.length)
        saveQueue(queue.current)
        setState((s) => ({ ...s, lastSentAt: Date.now(), pending: queue.current.length, error: '' }))
      }
    } catch (e) {
      setState((s) => ({ ...s, pending: queue.current.length, error: `Sense connexió amb el servidor (${(e as Error).message}). Les posicions es guarden i s'enviaran soles.` }))
    } finally {
      inflight.current = false
    }
  }, [])

  // Si quedaven posicions d'abans (p. ex. s'ha tancat l'app sense cobertura), s'envien en obrir
  useEffect(() => {
    flush()
    const onOnline = () => flush()
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [flush])

  useEffect(() => {
    if (!active) return
    if (!('geolocation' in navigator)) {
      setState((s) => ({ ...s, error: 'Aquest navegador no permet obtenir la ubicació.' }))
      return
    }
    if (!window.isSecureContext) {
      setState((s) => ({ ...s, error: 'La ubicació només funciona amb HTTPS.' }))
    }

    const enqueue = (pos: GeolocationPosition, timestamp: number) => {
      const c = pos.coords
      queue.current.push({
        lat: c.latitude, lon: c.longitude, accuracy: c.accuracy, speed: c.speed, heading: c.heading,
        altitude: c.altitude, battery: battery.current, timestamp,
      })
      if (queue.current.length > QUEUE_MAX) queue.current = queue.current.slice(-QUEUE_MAX)
      saveQueue(queue.current)
      lastQueued.current = Date.now()
      setState((s) => ({ ...s, pending: queue.current.length }))
      flush()
    }

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        latest.current = pos
        setState((s) => ({ ...s, fix: pos }))
        if (Date.now() - lastQueued.current >= SEND_EVERY_MS) enqueue(pos, pos.timestamp)
      },
      (err) => setState((s) => ({ ...s, error: geoError(err) })),
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 30000 },
    )

    // Batec: si estàs aturat el GPS no notifica, però cal que la sala sàpiga que segueixes connectat.
    // També reintenta l'enviament de la cua si hi ha posicions pendents.
    const hb = window.setInterval(() => {
      const p = latest.current
      if (p && Date.now() - lastQueued.current >= HEARTBEAT_MS) enqueue(p, Date.now())
      else flush()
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
        if (latest.current) enqueue(latest.current, Date.now())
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
  }, [active, flush])

  return state
}

export default function Volunteer() {
  const { user, logout, isStaff } = useAuth()
  const now = useNow(1000)
  const appName = useAppName()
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
  const healthy = onDuty && sentAgo !== null && sentAgo < 40 && tracker.pending <= 1 && !tracker.error

  return (
    <div className="vol">
      <header className="vol-head">
        <div>
          <div className="vol-name">{user?.full_name}</div>
          <div className="muted small">{appName}</div>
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
            <div><span className="muted small">Pendents</span><div className={tracker.pending > 1 ? 'warn-text' : ''}>{tracker.pending}</div></div>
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
              <p>Per a serveis llargs, instal·la una d'aquestes apps gratuïtes: envien la ubicació encara que la pantalla estigui apagada.</p>
              <TrackerSetup token={me.tracker.token} username={me.user.username} fullName={me.user.full_name} />
            </div>
          )}
        </section>
      )}
      {pwdOpen && <ChangePasswordModal onClose={() => setPwdOpen(false)} />}
    </div>
  )
}
