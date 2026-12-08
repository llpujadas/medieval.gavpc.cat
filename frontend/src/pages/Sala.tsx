import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api'
import { useAuth } from '../auth'
import { Icon, type IconName } from '../components/Icon'
import { Layout } from '../components/Layout'
import { BASE_LAYERS, MapView, type BaseLayerKey, type Focus, type MapPerson } from '../components/MapView'
import { TrackerModal } from '../components/TrackerModal'
import { KINDS, SOURCES, STATUS, STATUS_ORDER } from '../constants'
import { useNow, usePersistentState } from '../hooks'
import { useLayers } from '../layers/useLayers'
import { useLive } from '../live/useLive'
import type { LiveUser, MapLayer, Signal, Unit, UnitStatus } from '../types'
import { ageSeconds, ago, fmtDistance, fmtTime, haversine, initials, normalize, signalOf } from '../utils'

const SIGNAL_TEXT: Record<Signal, string> = {
  ok: 'Senyal actiu',
  stale: 'Senyal feble (posició endarrerida)',
  offline: 'Sense senyal',
  none: 'Encara sense posició',
}

type Alert = { key: string; level: 'high' | 'mid' | 'info'; icon: IconName; title: string; detail: string; target: Focus; userId?: number }

const heldStillSending = (u: LiveUser, now: number) => u.duty_hold && (ageSeconds(u.held_contact_at, now) ?? Infinity) < 120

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
  const [alertsOpen, setAlertsOpen] = useState(true)
  // Unitats amagades del mapa (0 = «Sense unitat»). Es recorda en aquest navegador.
  const [hiddenUnits, setHiddenUnits] = usePersistentState<number[]>('pc_hidden_units', [])
  const isHidden = (unitId: number | null) => hiddenUnits.includes(unitId ?? 0)
  const toggleHidden = (unitId: number | null) => {
    const k = unitId ?? 0
    setHiddenUnits(hiddenUnits.includes(k) ? hiddenUnits.filter((x) => x !== k) : [...hiddenUnits, k])
  }

  // Capes de zones: visibilitat per pantalla (si no s'ha tocat, la que ve per defecte de la capa)
  const zoneLayers = useLayers(live.layersVersion)
  const [layerVis, setLayerVis] = usePersistentState<Record<string, boolean>>('pc_layer_vis', {})
  const isLayerOn = (l: MapLayer) => layerVis[l.id] ?? l.visible_by_default
  const [layersOpen, setLayersOpen] = useState(false)
  const visibleZoneLayers = zoneLayers.filter(isLayerOn)

  const cfg = live.config
  const stale = cfg?.stale_after_seconds ?? 90
  const offline = cfg?.offline_after_seconds ?? 300
  const sepLimit = cfg?.unit_separation_warning_m ?? 150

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

  const allPeople: MapPerson[] = useMemo(
    () => Object.values(live.users).map((u) => ({ user: u, unit: u.unit_id ? live.units[u.unit_id] ?? null : null, signal: signalOf(u, now, stale, offline) })),
    [live.users, live.units, now, stale, offline],
  )
  const people = useMemo(() => allPeople.filter((p) => p.user.on_duty || showOff), [allPeople, showOff])

  const q = normalize(search.trim())
  const matches = (u: LiveUser) => !q || normalize(u.full_name).includes(q) || normalize(u.username).includes(q)
  const unitMatches = (u: Unit) => !q || normalize(u.callsign).includes(q) || normalize(u.name || '').includes(q)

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

  const onDuty = allPeople.filter((p) => p.user.on_duty)
  const counts = {
    onDuty: onDuty.length,
    ok: onDuty.filter((p) => p.signal === 'ok').length,
    lost: onDuty.filter((p) => p.signal === 'offline' || p.signal === 'stale').length,
    intervening: units.filter((u) => u.status === 'intervenint').length,
  }

  // Alertes operatives (sempre sobre totes les unitats, encara que estiguin amagades del mapa)
  const alerts: Alert[] = useMemo(() => {
    const out: Alert[] = []
    const who = (p: MapPerson) => `${p.user.full_name}${p.unit ? ` · ${p.unit.callsign}` : ''}`
    for (const p of onDuty) {
      if (p.signal === 'offline')
        out.push({ key: `off-${p.user.id}`, level: 'high', icon: 'signalOff', title: 'Sense senyal', detail: `${who(p)} · ${ago(p.user.last?.at, now)}`, target: { kind: 'user', id: p.user.id }, userId: p.user.id })
    }
    for (const u of units) {
      if (u.status === 'intervenint')
        out.push({ key: `int-${u.id}`, level: 'high', icon: 'siren', title: `${u.callsign} intervenint`, detail: `des de ${fmtTime(u.status_changed_at).slice(0, 5)}`, target: { kind: 'unit', id: u.id } })
      const loc = onDuty.filter((p) => p.unit?.id === u.id && p.user.last && (p.signal === 'ok' || p.signal === 'stale'))
      let max = 0
      for (let i = 0; i < loc.length; i++) for (let j = i + 1; j < loc.length; j++) max = Math.max(max, haversine(loc[i]!.user.last!, loc[j]!.user.last!))
      if (loc.length > 1 && max > sepLimit)
        out.push({ key: `sep-${u.id}`, level: 'mid', icon: 'split', title: `${u.callsign} separats`, detail: fmtDistance(max), target: { kind: 'unit', id: u.id } })
    }
    for (const p of onDuty) {
      if (p.signal === 'stale')
        out.push({ key: `st-${p.user.id}`, level: 'mid', icon: 'alert', title: 'Senyal feble', detail: `${who(p)} · ${ago(p.user.last?.at, now)}`, target: { kind: 'user', id: p.user.id }, userId: p.user.id })
    }
    for (const p of allPeople) {
      if (heldStillSending(p.user, now))
        out.push({ key: `held-${p.user.id}`, level: 'info', icon: 'broadcast', title: 'Retirat però envia', detail: who(p), target: { kind: 'user', id: p.user.id } })
    }
    return out
  }, [onDuty, allPeople, units, now, sepLimit])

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

  const setDuty = useCallback(async (u: LiveUser, onDutyValue: boolean) => {
    if (!onDutyValue && !confirm(`Treure ${u.full_name} del servei?\n\nDeixarà d'aparèixer al mapa. Si el seu mòbil continua enviant, les posicions s'ignoraran fins que el reactivis (o fins que el mòbil s'aturi 30 min i torni a enviar).`)) return
    setError('')
    try {
      await api(`/users/${u.id}/duty`, { body: { on_duty: onDutyValue } })
      if (!onDutyValue) {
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

  const goToAlert = (a: Alert) => {
    if (a.userId != null) {
      const u = live.users[a.userId]
      if (u && !u.on_duty) setShowOff(true)
      setSelectedId(a.userId)
    }
    if (a.target.kind === 'unit' && isHidden(a.target.id)) toggleHidden(a.target.id)
    doFocus(a.target)
  }

  const unassigned = (groups.get(null) || []).filter((p) => matches(p.user))
  const visibleUnits = units.filter((u) => {
    const members = groups.get(u.id) || []
    if (!showOff && !members.some((p) => p.user.on_duty)) return false
    return unitMatches(u) || members.some((p) => matches(p.user))
  })

  const selected = selectedId != null ? allPeople.find((p) => p.user.id === selectedId) ?? null : null
  const highAlerts = alerts.filter((a) => a.level === 'high').length
  const clock = new Date(now).toLocaleTimeString('ca-ES', { hour: '2-digit', minute: '2-digit', second: '2-digit' })

  return (
    <Layout
      right={
        <>
          <span className={`conn conn-${live.conn}`} title="Connexió en temps real amb el servidor">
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
            <div className="search-box">
              <Icon name="search" />
              <input placeholder="Cerca persona o unitat…" value={search} onChange={(e) => setSearch(e.target.value)} />
              {search && <button className="icon-btn ghost" onClick={() => setSearch('')} aria-label="Esborrar cerca"><Icon name="x" size={14} /></button>}
            </div>
            <div className="seg" role="group" aria-label="Personal visible">
              <button className={!showOff ? 'on' : ''} onClick={() => setShowOff(false)}>En servei</button>
              <button className={showOff ? 'on' : ''} onClick={() => setShowOff(true)}>Tothom (inclou fora de servei)</button>
            </div>
          </div>
          {error && <div className="error mx">{error}</div>}

          <div className="unit-list">
            {!live.loaded && <div className="empty">Carregant…</div>}
            {live.loaded && visibleUnits.length === 0 && unassigned.length === 0 && (
              <div className="empty">
                <Icon name="broadcast" size={28} />
                <div>Encara no s'ha rebut cap posició.</div>
                <small>Apareixeran automàticament quan els mòbils comencin a enviar (QR de Traccar a «Mòbils»). Si algú no surt, mira «Tothom»: pot estar retirat.</small>
              </div>
            )}
            {visibleUnits.map((u) => (
              <UnitCard
                key={u.id}
                unit={u}
                members={(groups.get(u.id) || []).filter((p) => showOff || p.user.on_duty)}
                now={now}
                selectedId={selectedId}
                separationLimit={sepLimit}
                hidden={isHidden(u.id)}
                onToggleHidden={() => toggleHidden(u.id)}
                onFocus={() => doFocus({ kind: 'unit', id: u.id })}
                onSelect={selectPerson}
                trailIds={trailIds}
                onToggleTrail={toggleTrail}
                onDuty={setDuty}
                onStatus={(s) => setUnitStatus(u, s)}
              />
            ))}
            {unassigned.length > 0 && (
              <section className={`unit-card unit-none ${isHidden(null) ? 'unit-hidden' : ''}`}>
                <header className="unit-head">
                  <div className="unit-title">
                    <span className="callsign-chip neutral">—</span>
                    <span className="unit-name">Sense unitat</span>
                    <span className="unit-count">{unassigned.length}</span>
                  </div>
                  <button className="icon-btn" onClick={() => toggleHidden(null)} title={isHidden(null) ? 'Mostrar al mapa' : 'Amagar del mapa'}>
                    <Icon name={isHidden(null) ? 'eyeOff' : 'eye'} />
                  </button>
                </header>
                <MemberList members={unassigned} now={now} selectedId={selectedId} onSelect={selectPerson} trailIds={trailIds} onToggleTrail={toggleTrail} onDuty={setDuty} />
              </section>
            )}
          </div>
        </aside>

        <section className="map-area">
          <button className="panel-toggle" onClick={() => setPanelOpen((o) => !o)} title={panelOpen ? 'Amagar panell' : 'Mostrar panell'}>
            <Icon name={panelOpen ? 'chevronLeft' : 'chevronRight'} />
          </button>

          {cfg ? (
            <MapView
              config={cfg}
              people={people.filter((p) => !isHidden(p.unit?.id ?? null))}
              layer={layer}
              labels={labels}
              selectedId={selectedId}
              onSelect={selectPerson}
              focus={focus}
              trails={trails}
              trailIds={trailIds}
              zoneLayers={visibleZoneLayers}
            />
          ) : (
            <div className="map map-loading">Connectant amb el servidor…</div>
          )}

          {/* Franja d'alertes */}
          <div className={`alerts ${alerts.length === 0 ? 'alerts-ok' : ''}`}>
            <button className="alerts-head" onClick={() => setAlertsOpen((o) => !o)} disabled={alerts.length === 0}>
              <Icon name={alerts.length ? 'alert' : 'target'} />
              {alerts.length === 0 ? 'Cap alerta' : `${alerts.length} ${alerts.length === 1 ? 'alerta' : 'alertes'}`}
              {highAlerts > 0 && <span className="alerts-high">{highAlerts} urgents</span>}
              {alerts.length > 0 && <Icon name={alertsOpen ? 'chevronLeft' : 'chevronRight'} size={14} />}
            </button>
            {alertsOpen &&
              alerts.slice(0, 12).map((a) => (
                <button key={a.key} className={`alert alert-${a.level}`} onClick={() => goToAlert(a)} title="Anar-hi al mapa">
                  <Icon name={a.icon} size={15} />
                  <span className="alert-title">{a.title}</span>
                  <span className="alert-detail">{a.detail}</span>
                </button>
              ))}
            {alertsOpen && alerts.length > 12 && <span className="alert alert-info">+{alerts.length - 12} més</span>}
          </div>

          {/* Eines del mapa */}
          <div className="map-tools">
            <button className="tool" onClick={() => doFocus({ kind: 'all' })} title="Encaixar tots els efectius visibles">
              <Icon name="focus" /> <span>Veure tothom</span>
            </button>
            <label className="tool tool-select" title="Capa base">
              <Icon name="layers" />
              <select value={layer} onChange={(e) => setLayer(e.target.value as BaseLayerKey)} aria-label="Capa base">
                {Object.entries(BASE_LAYERS).map(([k, v]) => (
                  <option key={k} value={k}>{v.name}</option>
                ))}
              </select>
            </label>
            <div className="tool-pop-wrap">
              <button className={`tool ${visibleZoneLayers.length ? 'tool-on' : ''}`} onClick={() => setLayersOpen((o) => !o)} aria-expanded={layersOpen} title="Capes de zones (KML)">
                <Icon name="map" /> <span>Capes</span>
                {zoneLayers.length > 0 && <span className="tool-keep tool-count">{visibleZoneLayers.length}/{zoneLayers.length}</span>}
              </button>
              {layersOpen && (
                <div className="tool-pop" onMouseLeave={() => setLayersOpen(false)}>
                  <div className="tool-pop-head">
                    <strong>Capes de zones</strong>
                    <Link to="/capes" className="link-btn small">Gestionar</Link>
                  </div>
                  {zoneLayers.length === 0 && <div className="muted small">Encara no hi ha capes. Importa un KML a «Capes».</div>}
                  {zoneLayers.map((l) => (
                    <label key={l.id} className="layer-row">
                      <input type="checkbox" checked={isLayerOn(l)} onChange={(e) => setLayerVis({ ...layerVis, [l.id]: e.target.checked })} />
                      <span className="layer-swatch" style={{ background: l.color }} />
                      <button
                        className="layer-name layer-go"
                        title="Anar a aquesta capa al mapa"
                        onClick={(e) => {
                          e.preventDefault()
                          if (!isLayerOn(l)) setLayerVis({ ...layerVis, [l.id]: true })
                          doFocus({ kind: 'layer', id: l.id })
                        }}
                      >
                        {l.name}
                      </button>
                      <span className="muted small">{l.feature_count}</span>
                    </label>
                  ))}
                  {zoneLayers.length > 1 && (
                    <div className="tool-pop-foot">
                      <button className="link-btn small" onClick={() => setLayerVis(Object.fromEntries(zoneLayers.map((l) => [l.id, true])))}>Mostrar totes</button>
                      <button className="link-btn small" onClick={() => setLayerVis(Object.fromEntries(zoneLayers.map((l) => [l.id, false])))}>Amagar totes</button>
                    </div>
                  )}
                </div>
              )}
            </div>
            <button className={`tool ${labels ? 'tool-on' : ''}`} onClick={() => setLabels(!labels)} aria-pressed={labels} title="Etiquetes dels marcadors">
              <Icon name="tag" /> <span>Etiquetes</span>
            </button>
            {hiddenUnits.length > 0 ? (
              <button className="tool tool-warn" onClick={() => setHiddenUnits([])} title="Torna a mostrar totes les unitats">
                <Icon name="eyeOff" /> <span>Mostrar totes ({hiddenUnits.length})</span>
              </button>
            ) : (
              <button className="tool" onClick={() => setHiddenUnits([0, ...units.map((u) => u.id)])} title="Amaga totes les unitats; després activa amb l'ull només les que vulguis veure">
                <Icon name="eye" /> <span>Amagar totes</span>
              </button>
            )}
            {trailIds.length > 0 && (
              <span className="tool tool-select tool-on" title="Recorreguts visibles">
                <Icon name="route" />
                <span className="tool-keep">{trailIds.length}</span>
                <select value={trailMinutes} onChange={(e) => setTrailMinutes(Number(e.target.value))} aria-label="Durada del recorregut">
                  {[10, 30, 60, 180, 720].map((m) => (
                    <option key={m} value={m}>{m < 60 ? `${m} min` : `${m / 60} h`}</option>
                  ))}
                </select>
                <button className="icon-btn sm" onClick={() => setTrailIds([])} title="Amagar tots els recorreguts" aria-label="Amagar tots els recorreguts">
                  <Icon name="x" size={14} />
                </button>
              </span>
            )}
          </div>

          <div className="legend">
            {STATUS_ORDER.map((s) => (
              <span key={s}><i style={{ background: STATUS[s].color }} />{STATUS[s].label}</span>
            ))}
          </div>

          {selected && (
            <PersonDrawer
              p={selected}
              now={now}
              peers={selected.unit ? allPeople.filter((q) => q.unit?.id === selected.unit!.id && q.user.id !== selected.user.id && q.user.on_duty && q.user.last) : []}
              trailOn={trailIds.includes(selected.user.id)}
              onToggleTrail={() => toggleTrail(selected.user.id)}
              onQr={() => setQrFor(selected.user.id)}
              onDuty={(v) => setDuty(selected.user, v)}
              onFocus={() => doFocus({ kind: 'user', id: selected.user.id })}
              onClose={() => setSelectedId(null)}
            />
          )}

          {qrFor != null && <TrackerModal userId={qrFor} onClose={() => setQrFor(null)} />}
          {live.conn === 'offline' && (
            <div className="conn-banner"><Icon name="signalOff" /> Connexió perduda amb el servidor. Reconnectant… Les posicions mostrades poden no estar actualitzades.</div>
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

function UnitCard(props: {
  unit: Unit
  members: MapPerson[]
  now: number
  selectedId: number | null
  separationLimit: number
  hidden: boolean
  onToggleHidden: () => void
  onFocus: () => void
  onSelect: (id: number) => void
  trailIds: number[]
  onToggleTrail: (id: number) => void
  onDuty: (u: LiveUser, onDuty: boolean) => void
  onStatus: (s: UnitStatus) => void
}) {
  const { unit, members, now, separationLimit } = props
  const located = members.filter((p) => p.user.on_duty && p.user.last && p.signal !== 'offline' && p.signal !== 'none')
  let maxDist = 0
  for (let i = 0; i < located.length; i++)
    for (let j = i + 1; j < located.length; j++) maxDist = Math.max(maxDist, haversine(located[i]!.user.last!, located[j]!.user.last!))
  const separated = located.length > 1 && maxDist > separationLimit
  const lost = members.some((p) => p.user.on_duty && (p.signal === 'offline' || p.signal === 'stale'))
  const st = STATUS[unit.status]

  return (
    <section
      className={`unit-card ${unit.status === 'intervenint' ? 'unit-alert' : ''} ${props.hidden ? 'unit-hidden' : ''}`}
      style={{ ['--c' as string]: unit.color, ['--s' as string]: st.color }}
    >
      <header className="unit-head">
        <button className="unit-title" onClick={props.onFocus} title="Centrar al mapa">
          <span className="callsign-chip">{unit.callsign}</span>
          <span className="unit-name">{unit.name || KINDS[unit.kind]}</span>
        </button>
        <select className="status-pill" value={unit.status} onChange={(e) => props.onStatus(e.target.value as UnitStatus)} aria-label={`Estat de ${unit.callsign}`}>
          {STATUS_ORDER.map((s) => (
            <option key={s} value={s}>{STATUS[s].label}</option>
          ))}
        </select>
        <button className="icon-btn" onClick={props.onToggleHidden} title={props.hidden ? `Mostrar ${unit.callsign} al mapa` : `Amagar ${unit.callsign} del mapa`} aria-pressed={!props.hidden}>
          <Icon name={props.hidden ? 'eyeOff' : 'eye'} />
        </button>
      </header>
      <div className="unit-meta">
        <span>{KINDS[unit.kind]}</span>
        <span className="dot-sep" />
        <span>Estat {ago(unit.status_changed_at, now)}</span>
        {separated && <span className="chip-warn"><Icon name="split" size={12} /> Separats {fmtDistance(maxDist)}</span>}
        {lost && <span className="chip-warn"><Icon name="signalOff" size={12} /> Senyal perdut</span>}
      </div>
      {unit.notes && <div className="unit-notes">{unit.notes}</div>}
      {members.length === 0 ? (
        <div className="muted small pad">Sense membres en servei</div>
      ) : (
        <MemberList members={members} now={now} selectedId={props.selectedId} onSelect={props.onSelect} trailIds={props.trailIds} onToggleTrail={props.onToggleTrail} onDuty={props.onDuty} />
      )}
    </section>
  )
}

function MemberList({ members, now, selectedId, onSelect, trailIds, onToggleTrail, onDuty }: { members: MapPerson[]; now: number; selectedId: number | null; onSelect: (id: number) => void; trailIds: number[]; onToggleTrail: (id: number) => void; onDuty: (u: LiveUser, onDuty: boolean) => void }) {
  return (
    <ul className="members">
      {members.map((p) => {
        const trailOn = trailIds.includes(p.user.id)
        const sig: Signal = p.user.on_duty ? p.signal : 'none'
        return (
          <li key={p.user.id} className={`member-row ${selectedId === p.user.id ? 'member-sel' : ''} ${!p.user.on_duty ? 'member-off' : ''}`}>
            <button className="member" onClick={() => onSelect(p.user.id)} title={SIGNAL_TEXT[sig]}>
              <span className={`sig sig-${sig}`} />
              <span className="member-name">
                {p.user.full_name}
                {p.user.is_unit_leader && <span className="tag" title="Cap d'unitat">Cap</span>}
              </span>
              <span className="member-meta">
                {!p.user.on_duty ? (
                  p.user.duty_hold ? (
                    heldStillSending(p.user, now) ? <span className="warn-text">retirat · envia</span> : 'retirat'
                  ) : (
                    'fora de servei'
                  )
                ) : (
                  <span className={p.signal === 'offline' ? 'alert-text' : p.signal === 'stale' ? 'warn-text' : ''}>{ago(p.user.last?.at, now)}</span>
                )}
                {p.user.on_duty && p.user.last?.battery != null && (
                  <span className={`batt ${p.user.last.battery < 20 ? 'batt-low' : ''}`}>{Math.round(p.user.last.battery)}%</span>
                )}
              </span>
            </button>
            <div className={`member-actions ${trailOn ? 'has-on' : ''}`}>
              <button className={`icon-btn sm ${trailOn ? 'on' : ''}`} onClick={() => onToggleTrail(p.user.id)} title={trailOn ? 'Amagar recorregut' : 'Mostrar recorregut'} aria-pressed={trailOn}>
                <Icon name="route" size={14} />
              </button>
              {p.user.on_duty ? (
                <button className="icon-btn sm danger" onClick={() => onDuty(p.user, false)} title="Treure del servei">
                  <Icon name="x" size={14} />
                </button>
              ) : (
                <button className="icon-btn sm good" onClick={() => onDuty(p.user, true)} title="Tornar a posar en servei">
                  <Icon name="undo" size={14} />
                </button>
              )}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

function PersonDrawer({ p, now, peers, trailOn, onToggleTrail, onQr, onDuty, onFocus, onClose }: {
  p: MapPerson
  now: number
  peers: MapPerson[]
  trailOn: boolean
  onToggleTrail: () => void
  onQr: () => void
  onDuty: (v: boolean) => void
  onFocus: () => void
  onClose: () => void
}) {
  const u = p.user
  const last = u.last
  const sig: Signal = u.on_duty ? p.signal : 'none'
  return (
    <aside className="drawer" style={{ ['--c' as string]: p.unit?.color || '#94a3b8' }}>
      <header className="drawer-head">
        <div className="avatar">{initials(u.full_name)}</div>
        <div className="drawer-title">
          <div className="drawer-name">
            {u.full_name}
            {u.is_unit_leader && <span className="tag">Cap</span>}
          </div>
          <div className="drawer-sub">
            {p.unit ? (
              <>
                <span className="callsign-chip sm">{p.unit.callsign}</span>
                <span className="status-dot" style={{ background: STATUS[p.unit.status].color }} />
                {STATUS[p.unit.status].label}
              </>
            ) : (
              <span className="muted">Sense unitat</span>
            )}
          </div>
        </div>
        <button className="icon-btn ghost" onClick={onClose} aria-label="Tancar"><Icon name="x" /></button>
      </header>

      <div className={`drawer-signal sig-bg-${sig}`}>
        <span className={`sig sig-${sig}`} />
        <strong>{u.on_duty ? SIGNAL_TEXT[sig] : u.duty_hold ? 'Retirat per sala' : 'Fora de servei'}</strong>
        <span className="muted">{last ? `${fmtTime(last.at)} · ${ago(last.at, now)}` : 'sense posició'}</span>
      </div>

      {last && (
        <div className="stats">
          <Stat icon="target" label="Precisió" value={last.accuracy != null ? `± ${Math.round(last.accuracy)} m` : '—'} />
          <Stat icon="gauge" label="Velocitat" value={last.speed != null ? `${Math.round(last.speed * 3.6)} km/h` : '—'} />
          <Stat icon="battery" label="Bateria" value={last.battery != null ? `${Math.round(last.battery)} %` : '—'} tone={last.battery != null && last.battery < 20 ? 'alert' : undefined} />
          <Stat icon="phone" label="Origen" value={SOURCES[last.source || ''] || last.source || '—'} />
        </div>
      )}

      {peers.length > 0 && (
        <div className="drawer-section">
          <div className="section-label">Distància a la unitat</div>
          {peers.map((q) => (
            <div key={q.user.id} className="peer">
              <span className={`sig sig-${q.signal}`} />
              <span>{q.user.full_name}</span>
              <strong>{fmtDistance(haversine(last!, q.user.last!))}</strong>
            </div>
          ))}
        </div>
      )}

      {last && <div className="coords">{last.lat.toFixed(5)}, {last.lon.toFixed(5)}</div>}

      <div className="drawer-actions">
        <button className="btn" onClick={onFocus}><Icon name="crosshair" /> Centrar</button>
        <button className={`btn ${trailOn ? 'btn-on' : ''}`} onClick={onToggleTrail} aria-pressed={trailOn} title={trailOn ? 'Amagar el recorregut del mapa' : 'Mostrar el recorregut al mapa'}><Icon name="route" /> <span>Recorregut</span>{trailOn && <span className="btn-check" aria-hidden="true">✓</span>}</button>
        <button className="btn" onClick={onQr}><Icon name="qr" /> QR del mòbil</button>
        {u.on_duty ? (
          <button className="btn btn-danger span2" onClick={() => onDuty(false)}><Icon name="x" /> Treure del servei</button>
        ) : (
          <button className="btn btn-good span2" onClick={() => onDuty(true)}><Icon name="undo" /> Tornar a posar en servei</button>
        )}
      </div>
    </aside>
  )
}

function Stat({ icon, label, value, tone }: { icon: IconName; label: string; value: string; tone?: 'alert' }) {
  return (
    <div className={`stat ${tone ? `stat-${tone}` : ''}`}>
      <span className="stat-label"><Icon name={icon} size={13} /> {label}</span>
      <span className="stat-value">{value}</span>
    </div>
  )
}
