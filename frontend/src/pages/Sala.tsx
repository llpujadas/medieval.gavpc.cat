import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { useAuth } from '../auth'
import { Layout } from '../components/Layout'
import { BASE_LAYERS, MapView, type BaseLayerKey, type Focus, type MapPerson } from '../components/MapView'
import { SignalDot } from '../components/StatusBadge'
import { TrackerModal } from '../components/TrackerModal'
import { KINDS, STATUS, STATUS_ORDER } from '../constants'
import { useNow, usePersistentState } from '../hooks'
import { useLive } from '../live/useLive'
import type { LiveUser, Signal, Unit, UnitStatus } from '../types'
import { ageSeconds, ago, fmtDistance, haversine, normalize, signalOf } from '../utils'

const SIGNAL_TEXT: Record<Signal, string> = {
  ok: 'Senyal actiu',
  stale: 'Senyal feble (posició endarrerida)',
  offline: 'Sense senyal',
  none: 'Encara sense posició',
}

export default function Sala() {
  const { logout } = useAuth()
  const live = useLive(logout)
  const now = useNow(1000) + live.clockOffset

  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [focus, setFocus] = useState<{ target: Focus; nonce: number } | null>(null)
  const [search, setSearch] = useState('')
  const [showOff, setShowOff] = usePersistentState('pc_show_off', false)
  const [labels, setLabels] = usePersistentState('pc_labels', true)
  const [layer, setLayer] = usePersistentState<BaseLayerKey>('pc_layer', 'icgc_topo')
  const [panelOpen, setPanelOpen] = useState(true)
  const [trailIds, setTrailIds] = useState<number[]>([])
  const [trails, setTrails] = useState<Record<number, [number, number][]>>({})
  const [trailMinutes, setTrailMinutes] = usePersistentState('pc_trail_min', 30)
  const [error, setError] = useState('')
  const [qrFor, setQrFor] = useState<number | null>(null)
  // Unitats amagades del mapa (0 = «Sense unitat»). Es recorda en aquest navegador.
  const [hiddenUnits, setHiddenUnits] = usePersistentState<number[]>('pc_hidden_units', [])
  const isHidden = (unitId: number | null) => hiddenUnits.includes(unitId ?? 0)
  const toggleHidden = (unitId: number | null) => {
    const k = unitId ?? 0
    setHiddenUnits(hiddenUnits.includes(k) ? hiddenUnits.filter((x) => x !== k) : [...hiddenUnits, k])
  }

  const cfg = live.config
  const stale = cfg?.stale_after_seconds ?? 90
  const offline = cfg?.offline_after_seconds ?? 300

  const doFocus = useCallback((target: Focus) => setFocus({ target, nonce: Date.now() }), [])

  // En carregar la sala per primer cop, encaixa el mapa a tots els efectius
  const fittedOnce = useRef(false)
  useEffect(() => {
    if (live.loaded && cfg && !fittedOnce.current) {
      fittedOnce.current = true
      window.setTimeout(() => doFocus({ kind: 'all' }), 300)
    }
  }, [live.loaded, cfg, doFocus])

  const units = useMemo(
    () => Object.values(live.units).filter((u) => u.is_active).sort((a, b) => a.sort_order - b.sort_order || a.callsign.localeCompare(b.callsign, 'ca', { numeric: true })),
    [live.units],
  )

  const people: MapPerson[] = useMemo(
    () =>
      Object.values(live.users)
        .filter((u) => u.on_duty || showOff)
        .map((u) => ({ user: u, unit: u.unit_id ? live.units[u.unit_id] ?? null : null, signal: signalOf(u, now, stale, offline) })),
    [live.users, live.units, showOff, now, stale, offline],
  )

  const q = normalize(search.trim())
  const matches = (u: LiveUser, unit: Unit | null) =>
    !q || normalize(u.full_name).includes(q) || normalize(u.username).includes(q) || (unit && (normalize(unit.callsign).includes(q) || normalize(unit.name || '').includes(q)))

  const groups = useMemo(() => {
    const byUnit = new Map<number | null, MapPerson[]>()
    for (const p of people) {
      const k = p.unit ? p.unit.id : null
      byUnit.set(k, [...(byUnit.get(k) || []), p])
    }
    for (const arr of byUnit.values())
      arr.sort((a, b) => Number(b.user.is_unit_leader) - Number(a.user.is_unit_leader) || a.user.full_name.localeCompare(b.user.full_name, 'ca'))
    return byUnit
  }, [people])

  const onDuty = people.filter((p) => p.user.on_duty)
  const counts = {
    onDuty: onDuty.length,
    ok: onDuty.filter((p) => p.signal === 'ok').length,
    lost: onDuty.filter((p) => p.signal === 'offline' || p.signal === 'stale').length,
    units: units.filter((u) => (groups.get(u.id) || []).some((p) => p.user.on_duty)).length,
    intervening: units.filter((u) => u.status === 'intervenint').length,
  }

  // Recorreguts marcats (es refresquen cada 20 s)
  const trailKey = trailIds.join(',')
  useEffect(() => {
    if (trailIds.length === 0) {
      setTrails({})
      return
    }
    let cancelled = false
    const load = async () => {
      const entries = await Promise.all(
        trailIds.map((id) =>
          api<{ lat: number; lon: number }[]>(`/live/trail/${id}?minutes=${trailMinutes}`)
            .then((pts) => [id, pts.map((p) => [p.lat, p.lon] as [number, number])] as const)
            .catch(() => [id, [] as [number, number][]] as const),
        ),
      )
      if (!cancelled) setTrails(Object.fromEntries(entries))
    }
    load()
    const t = window.setInterval(load, 20000)
    return () => {
      cancelled = true
      window.clearInterval(t)
    }
  }, [trailKey, trailMinutes]) // eslint-disable-line react-hooks/exhaustive-deps

  const setDuty = useCallback(async (u: LiveUser, onDuty: boolean) => {
    if (!onDuty && !confirm(`Treure ${u.full_name} del servei?\n\nDeixarà d'aparèixer al mapa i s'ignoraran les posicions del seu mòbil fins que el tornis a activar.`)) return
    setError('')
    try {
      await api(`/users/${u.id}/duty`, { body: { on_duty: onDuty } })
      if (!onDuty) {
        setTrailIds((ids) => ids.filter((x) => x !== u.id))
        setSelectedId((s) => (s === u.id ? null : s))
      }
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])

  const toggleTrail = useCallback((id: number) => {
    setTrailIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]))
  }, [])

  const selectPerson = useCallback(
    (id: number | null) => {
      setSelectedId(id)
      if (id != null) doFocus({ kind: 'user', id })
    },
    [doFocus],
  )

  const setUnitStatus = async (unit: Unit, status: UnitStatus) => {
    setError('')
    try {
      await api(`/units/${unit.id}/status`, { body: { status } })
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const unassigned = (groups.get(null) || []).filter((p) => matches(p.user, null))
  const visibleUnits = units.filter((u) => {
    const members = groups.get(u.id) || []
    const anyOn = members.some((p) => p.user.on_duty)
    if (!showOff && !anyOn) return false
    return !q || matches({ full_name: '', username: '' } as LiveUser, u) || members.some((p) => matches(p.user, u))
  })

  const clock = new Date(now).toLocaleTimeString('ca-ES', { hour: '2-digit', minute: '2-digit', second: '2-digit' })

  return (
    <Layout
      right={
        <>
          <span className={`conn conn-${live.conn}`} title="Connexió en temps real">
            <span className="conn-dot" />
            {live.conn === 'online' ? 'En directe' : live.conn === 'connecting' ? 'Connectant…' : 'Desconnectat'}
          </span>
          <span className="clock">{clock}</span>
        </>
      }
    >
      <div className={`sala ${panelOpen ? '' : 'panel-closed'}`}>
        <aside className="panel">
          <div className="kpis">
            <Kpi value={counts.onDuty} label="En servei" />
            <Kpi value={counts.ok} label="Amb senyal" tone="ok" />
            <Kpi value={counts.lost} label="Senyal perdut" tone={counts.lost ? 'warn' : undefined} />
            <Kpi value={counts.intervening} label="Intervenint" tone={counts.intervening ? 'alert' : undefined} />
          </div>

          <div className="panel-tools">
            <input className="search" placeholder="Cerca persona o unitat…" value={search} onChange={(e) => setSearch(e.target.value)} />
            <label className="check">
              <input type="checkbox" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} /> Mostrar personal fora de servei
            </label>
          </div>
          {error && <div className="error mx">{error}</div>}

          <div className="unit-list">
            {!live.loaded && <div className="empty">Carregant…</div>}
            {live.loaded && visibleUnits.length === 0 && unassigned.length === 0 && (
              <div className="empty">
                Encara no s'ha rebut cap posició.
                <br />
                <small>Apareixeran automàticament quan els mòbils comencin a enviar (QR de Traccar a «Mòbils»). Si algú no surt, comprova que no estigui retirat: marca «Mostrar personal fora de servei».</small>
              </div>
            )}
            {visibleUnits.map((u) => (
              <UnitCard
                key={u.id}
                unit={u}
                members={(groups.get(u.id) || []).filter((p) => showOff || p.user.on_duty)}
                now={now}
                selectedId={selectedId}
                separationLimit={cfg?.unit_separation_warning_m ?? 150}
                onFocus={() => doFocus({ kind: 'unit', id: u.id })}
                hidden={isHidden(u.id)}
                onToggleHidden={() => toggleHidden(u.id)}
                onSelect={selectPerson}
                trailIds={trailIds}
                onToggleTrail={toggleTrail}
                onDuty={setDuty}
                onStatus={(s) => setUnitStatus(u, s)}
              />
            ))}
            {unassigned.length > 0 && (
              <div className={`unit-card unit-none ${isHidden(null) ? 'unit-hidden' : ''}`}>
                <div className="unit-head">
                  <div className="unit-title">
                    <span className="callsign">Sense unitat</span>
                    <span className="muted small">{unassigned.length} persones</span>
                  </div>
                  <EyeToggle hidden={isHidden(null)} onClick={() => toggleHidden(null)} label="el personal sense unitat" />
                </div>
                <MemberList members={unassigned} now={now} selectedId={selectedId} onSelect={selectPerson} trailIds={trailIds} onToggleTrail={toggleTrail} onDuty={setDuty} />
              </div>
            )}
          </div>
        </aside>

        <section className="map-area">
          <button className="panel-toggle" onClick={() => setPanelOpen((o) => !o)} title={panelOpen ? 'Amagar panell' : 'Mostrar panell'}>
            {panelOpen ? '‹' : '›'}
          </button>
          {cfg ? (
            <MapView config={cfg} people={people.filter((p) => !isHidden(p.unit?.id ?? null))} now={now} layer={layer} labels={labels} selectedId={selectedId} onSelect={selectPerson} focus={focus} trails={trails} trailIds={trailIds} onToggleTrail={toggleTrail} onDuty={setDuty} onShowQr={setQrFor} />
          ) : (
            <div className="map map-loading">Connectant amb el servidor…</div>
          )}
          <div className="map-tools">
            <button className="btn btn-small" onClick={() => doFocus({ kind: 'all' })}>⤢ Veure tothom</button>
            <select value={layer} onChange={(e) => setLayer(e.target.value as BaseLayerKey)} aria-label="Capa base">
              {Object.entries(BASE_LAYERS).map(([k, v]) => (
                <option key={k} value={k}>{v.name}</option>
              ))}
            </select>
            <label className="check check-chip">
              <input type="checkbox" checked={labels} onChange={(e) => setLabels(e.target.checked)} /> Etiquetes
            </label>
            {hiddenUnits.length > 0 ? (
              <button className="btn btn-small btn-warn" onClick={() => setHiddenUnits([])} title="Torna a mostrar totes les unitats al mapa">
                Mostrar totes ({hiddenUnits.length} amagades)
              </button>
            ) : (
              <button className="btn btn-small" onClick={() => setHiddenUnits([0, ...units.map((u) => u.id)])} title="Amaga totes les unitats; després activa amb 👁 només les que vulguis veure">
                Amagar totes
              </button>
            )}
            {trailIds.length > 0 && (
              <>
                <select value={trailMinutes} onChange={(e) => setTrailMinutes(Number(e.target.value))} aria-label="Durada del recorregut">
                  {[10, 30, 60, 180, 720].map((m) => (
                    <option key={m} value={m}>Recorregut {m < 60 ? `${m} min` : `${m / 60} h`}</option>
                  ))}
                </select>
                <button className="btn btn-small" onClick={() => setTrailIds([])}>Amagar recorreguts ({trailIds.length})</button>
              </>
            )}
          </div>
          <div className="legend">
            {STATUS_ORDER.map((s) => (
              <span key={s}><i style={{ background: STATUS[s].color }} />{STATUS[s].label}</span>
            ))}
          </div>
          {qrFor != null && <TrackerModal userId={qrFor} onClose={() => setQrFor(null)} />}
          {live.conn === 'offline' && (
            <div className="conn-banner">⚠ Connexió perduda amb el servidor. Reconnectant… Les posicions mostrades poden no estar actualitzades.</div>
          )}
        </section>
      </div>
    </Layout>
  )
}

function Kpi({ value, label, tone }: { value: number; label: string; tone?: 'ok' | 'warn' | 'alert' }) {
  return (
    <div className={`kpi ${tone ? `kpi-${tone}` : ''}`}>
      <div className="kpi-value">{value}</div>
      <div className="kpi-label">{label}</div>
    </div>
  )
}

function EyeToggle({ hidden, onClick, label }: { hidden: boolean; onClick: () => void; label: string }) {
  return (
    <button className={`eye-btn ${hidden ? 'eye-off' : ''}`} onClick={onClick} title={hidden ? `Mostrar ${label} al mapa` : `Amagar ${label} del mapa`} aria-pressed={!hidden}>
      {hidden ? (
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" /><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" /><path d="M1 1l22 22" /></svg>
      ) : (
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>
      )}
    </button>
  )
}

function UnitCard(props: {
  unit: Unit
  members: MapPerson[]
  now: number
  selectedId: number | null
  separationLimit: number
  onFocus: () => void
  hidden: boolean
  onToggleHidden: () => void
  onSelect: (id: number) => void
  trailIds: number[]
  onToggleTrail: (id: number) => void
  onDuty: (u: LiveUser, onDuty: boolean) => void
  onStatus: (s: UnitStatus) => void
}) {
  const { unit, members, now, separationLimit } = props
  const located = members.filter((p) => p.user.last && p.signal !== 'offline' && p.signal !== 'none')
  let maxDist = 0
  for (let i = 0; i < located.length; i++)
    for (let j = i + 1; j < located.length; j++) maxDist = Math.max(maxDist, haversine(located[i]!.user.last!, located[j]!.user.last!))
  const separated = located.length > 1 && maxDist > separationLimit
  const lost = members.some((p) => p.user.on_duty && (p.signal === 'offline' || p.signal === 'stale'))

  return (
    <div className={`unit-card ${unit.status === 'intervenint' ? 'unit-alert' : ''} ${props.hidden ? 'unit-hidden' : ''}`} style={{ ['--c' as string]: unit.color }}>
      <div className="unit-head">
        <button className="unit-title" onClick={props.onFocus} title="Centrar al mapa">
          <span className="callsign">{unit.callsign}</span>
          <span className="muted small">{unit.name || KINDS[unit.kind]}</span>
        </button>
        <select
          className="status-select"
          value={unit.status}
          style={{ ['--s' as string]: STATUS[unit.status].color }}
          onChange={(e) => props.onStatus(e.target.value as UnitStatus)}
          aria-label={`Estat de ${unit.callsign}`}
        >
          {STATUS_ORDER.map((s) => (
            <option key={s} value={s}>{STATUS[s].label}</option>
          ))}
        </select>
        <EyeToggle hidden={props.hidden} onClick={props.onToggleHidden} label={unit.callsign} />
      </div>
      <div className="unit-meta">
        <span>{KINDS[unit.kind]}</span>
        <span>· estat {ago(unit.status_changed_at, now)}</span>
        {separated && <span className="warn-chip">⚠ Separats {fmtDistance(maxDist)}</span>}
        {lost && <span className="warn-chip">⚠ Senyal perdut</span>}
      </div>
      {unit.notes && <div className="unit-notes">{unit.notes}</div>}
      {members.length === 0 ? (
        <div className="muted small pad">Sense membres en servei</div>
      ) : (
        <MemberList members={members} now={now} selectedId={props.selectedId} onSelect={props.onSelect} trailIds={props.trailIds} onToggleTrail={props.onToggleTrail} onDuty={props.onDuty} />
      )}
    </div>
  )
}

function MemberList({ members, now, selectedId, onSelect, trailIds, onToggleTrail, onDuty }: { members: MapPerson[]; now: number; selectedId: number | null; onSelect: (id: number) => void; trailIds: number[]; onToggleTrail: (id: number) => void; onDuty: (u: LiveUser, onDuty: boolean) => void }) {
  return (
    <ul className="members">
      {members.map((p) => (
        <li key={p.user.id} className="member-row">
          <button
            className={`member ${selectedId === p.user.id ? 'member-sel' : ''} ${!p.user.on_duty ? 'member-off' : ''}`}
            onClick={() => p.user.last && onSelect(p.user.id)}
            disabled={!p.user.last}
            title={SIGNAL_TEXT[p.signal]}
          >
            <SignalDot signal={p.user.on_duty ? p.signal : 'none'} />
            <span className="member-name">
              {p.user.full_name}
              {p.user.is_unit_leader && <span className="tag">Cap</span>}
            </span>
            <span className="member-meta">
              {!p.user.on_duty
                ? p.user.duty_hold
                  ? (ageSeconds(p.user.held_contact_at, now) ?? Infinity) < 120
                    ? <span className="warn-text" title="Està retirat però el seu mòbil continua enviant (les dades no es desen). Prem ↺ per reactivar-lo.">retirat · el mòbil encara envia</span>
                    : 'retirat per sala'
                  : 'fora de servei'
                : ago(p.user.last?.at, now)}
              {p.user.last?.battery != null && (
                <span className={`batt ${p.user.last.battery < 20 ? 'batt-low' : ''}`}>{Math.round(p.user.last.battery)}%</span>
              )}
            </span>
          </button>
          <label className={`trail-toggle ${trailIds.includes(p.user.id) ? 'on' : ''}`} title="Mostrar el recorregut al mapa">
            <input type="checkbox" checked={trailIds.includes(p.user.id)} onChange={() => onToggleTrail(p.user.id)} />
            Recorregut
          </label>
          {p.user.on_duty ? (
            <button className="duty-x" title="Treure del servei (deixa d'aparèixer al mapa)" onClick={() => onDuty(p.user, false)}>✕</button>
          ) : (
            <button className="duty-x duty-on-btn" title="Tornar a posar en servei" onClick={() => onDuty(p.user, true)}>↺</button>
          )}
        </li>
      ))}
    </ul>
  )
}
