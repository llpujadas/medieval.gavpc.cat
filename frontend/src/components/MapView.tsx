import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useEffect, useMemo, useRef } from 'react'
import { Circle, MapContainer, Marker, Polyline, Popup, TileLayer, useMap } from 'react-leaflet'
import { SOURCES, STATUS } from '../constants'
import type { AppConfig, LiveUser, Signal, Unit } from '../types'
import { ago, escapeHtml, fmtDistance, fmtTime, haversine, initials } from '../utils'

export const BASE_LAYERS = {
  icgc_topo: {
    name: 'ICGC Topogràfic',
    url: 'https://geoserveis.icgc.cat/servei/catalunya/mapa-base/wmts/topografic/MON3857NW/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://www.icgc.cat">Institut Cartogràfic i Geològic de Catalunya</a>',
    maxNativeZoom: 19,
  },
  icgc_orto: {
    name: 'ICGC Ortofoto',
    url: 'https://geoserveis.icgc.cat/servei/catalunya/mapa-base/wmts/orto/MON3857NW/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://www.icgc.cat">Institut Cartogràfic i Geològic de Catalunya</a>',
    maxNativeZoom: 19,
  },
  osm: {
    name: 'OpenStreetMap',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    maxNativeZoom: 19,
  },
  dark: {
    // OSM enfosquit per CSS (CARTO ara demana clau d'API)
    name: 'Fosc',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    maxNativeZoom: 19,
  },
} as const
export type BaseLayerKey = keyof typeof BASE_LAYERS

export type Focus = { kind: 'all' } | { kind: 'unit'; id: number } | { kind: 'user'; id: number }

export interface MapPerson {
  user: LiveUser
  unit: Unit | null
  signal: Signal
}

interface Props {
  config: AppConfig
  people: MapPerson[]
  now: number
  layer: BaseLayerKey
  labels: boolean
  selectedId: number | null
  onSelect: (id: number | null) => void
  focus: { target: Focus; nonce: number } | null
  trails: Record<number, [number, number][]>
  trailIds: number[]
  onToggleTrail: (id: number) => void
  onDuty: (u: LiveUser, onDuty: boolean) => void
  onShowQr: (id: number) => void
}

const NO_UNIT_COLOR = '#94a3b8'

function makeIcon(p: MapPerson, selected: boolean, labels: boolean): L.DivIcon {
  const color = p.unit?.color || NO_UNIT_COLOR
  const label = p.unit ? `${p.unit.callsign} · ${p.user.full_name.split(' ')[0]}` : p.user.full_name
  const speed = p.user.last?.speed ?? 0
  const heading = p.user.last?.heading
  const arrow =
    speed > 1 && heading != null && p.signal === 'ok'
      ? `<div class="mk-arrow" style="transform:rotate(${Math.round(heading)}deg)"></div>`
      : ''
  const statusColor = p.unit ? STATUS[p.unit.status].color : 'transparent'
  return L.divIcon({
    className: 'mk-wrap',
    iconSize: [34, 34],
    iconAnchor: [17, 17],
    popupAnchor: [0, -18],
    html: `<div class="mk mk-${p.signal}${selected ? ' mk-sel' : ''}" style="--c:${color};--s:${statusColor}">
      ${arrow}<div class="mk-dot">${escapeHtml(initials(p.user.full_name))}</div><span class="mk-status"></span>
      ${labels ? `<div class="mk-label">${escapeHtml(label)}</div>` : ''}</div>`,
  })
}

function PersonMarker({ p, selected, labels, now, onSelect, peers, trailOn, onToggleTrail, onDuty, onShowQr }: { p: MapPerson; selected: boolean; labels: boolean; now: number; onSelect: (id: number) => void; peers: MapPerson[]; trailOn: boolean; onToggleTrail: (id: number) => void; onDuty: (u: LiveUser, onDuty: boolean) => void; onShowQr: (id: number) => void }) {
  const last = p.user.last!
  const label = p.unit?.callsign ?? ''
  const icon = useMemo(
    () => makeIcon(p, selected, labels),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [p.signal, selected, labels, p.unit?.color, p.unit?.status, label, p.user.full_name, last.heading, last.speed],
  )
  const markerRef = useRef<L.Marker>(null)

  return (
    <Marker
      ref={markerRef}
      position={[last.lat, last.lon]}
      icon={icon}
      zIndexOffset={selected ? 1000 : p.signal === 'ok' ? 100 : 0}
      eventHandlers={{ click: () => onSelect(p.user.id) }}
    >
      <Popup minWidth={240} autoPan={false}>
        <div className="pop">
          <div className="pop-head">
            <strong>{p.user.full_name}</strong>
            {p.user.is_unit_leader && <span className="tag">Cap</span>}
          </div>
          {p.unit ? (
            <div className="pop-unit" style={{ color: p.unit.color }}>
              {p.unit.callsign} {p.unit.name ? `· ${p.unit.name}` : ''} — <span style={{ color: STATUS[p.unit.status].color }}>{STATUS[p.unit.status].label}</span>
            </div>
          ) : (
            <div className="pop-unit muted">Sense unitat assignada</div>
          )}
          <table className="pop-table">
            <tbody>
              <tr><td>Última posició</td><td>{fmtTime(last.at)} ({ago(last.at, now)})</td></tr>
              {last.accuracy != null && <tr><td>Precisió</td><td>± {Math.round(last.accuracy)} m</td></tr>}
              {last.speed != null && <tr><td>Velocitat</td><td>{Math.round(last.speed * 3.6)} km/h</td></tr>}
              {last.battery != null && <tr><td>Bateria</td><td>{Math.round(last.battery)} %</td></tr>}
              <tr><td>Origen</td><td>{SOURCES[last.source || ''] || last.source || '—'}</td></tr>
              {peers.map((q) => (
                <tr key={q.user.id}><td>Dist. a {q.user.full_name.split(' ')[0]}</td><td>{fmtDistance(haversine(last, q.user.last!))}</td></tr>
              ))}
            </tbody>
          </table>
          <label className="check pop-trail">
            <input type="checkbox" checked={trailOn} onChange={() => onToggleTrail(p.user.id)} /> Mostrar recorregut
          </label>
          {p.user.phone && <a className="btn btn-small btn-primary pop-call" href={`tel:${p.user.phone}`}>Trucar {p.user.phone}</a>}
          <button className="btn btn-small pop-duty" onClick={() => onShowQr(p.user.id)}>QR de configuració del mòbil</button>
          {p.user.on_duty ? (
            <button className="btn btn-small btn-danger pop-duty" onClick={() => onDuty(p.user, false)}>Treure del servei</button>
          ) : (
            <button className="btn btn-small pop-duty" onClick={() => onDuty(p.user, true)}>Tornar a posar en servei</button>
          )}
          <div className="pop-coords">{last.lat.toFixed(5)}, {last.lon.toFixed(5)}</div>
        </div>
      </Popup>
    </Marker>
  )
}

function FocusController({ focus, people, config }: { focus: Props['focus']; people: MapPerson[]; config: AppConfig }) {
  const map = useMap()
  const peopleRef = useRef(people)
  peopleRef.current = people

  useEffect(() => {
    if (!focus) return
    const ppl = peopleRef.current.filter((p) => p.user.last)
    const t = focus.target
    let pts: [number, number][] = []
    if (t.kind === 'all') pts = ppl.filter((p) => p.signal !== 'offline').map((p) => [p.user.last!.lat, p.user.last!.lon])
    else if (t.kind === 'unit') pts = ppl.filter((p) => p.unit?.id === t.id).map((p) => [p.user.last!.lat, p.user.last!.lon])
    else pts = ppl.filter((p) => p.user.id === t.id).map((p) => [p.user.last!.lat, p.user.last!.lon])

    if (pts.length === 0) {
      if (t.kind === 'all') map.flyTo([config.map.lat, config.map.lon], config.map.zoom, { duration: 0.6 })
      return
    }
    if (pts.length === 1) map.flyTo(pts[0]!, Math.max(map.getZoom(), 17), { duration: 0.6 })
    else map.flyToBounds(L.latLngBounds(pts), { padding: [60, 60], maxZoom: 18, duration: 0.6 })
  }, [focus?.nonce]) // eslint-disable-line react-hooks/exhaustive-deps

  return null
}

function ResizeWatcher() {
  const map = useMap()
  useEffect(() => {
    const el = map.getContainer()
    const ro = new ResizeObserver(() => map.invalidateSize())
    ro.observe(el)
    return () => ro.disconnect()
  }, [map])
  return null
}

function DeselectOnMapClick({ onSelect }: { onSelect: (id: number | null) => void }) {
  const map = useMap()
  useEffect(() => {
    const fn = () => onSelect(null)
    map.on('click', fn)
    return () => {
      map.off('click', fn)
    }
  }, [map, onSelect])
  return null
}

export function MapView({ config, people, now, layer, labels, selectedId, onSelect, focus, trails, trailIds, onToggleTrail, onDuty, onShowQr }: Props) {
  const base = BASE_LAYERS[layer]
  const located = people.filter((p) => p.user.last)

  // Línies que uneixen els membres de cada unitat (només amb senyal recent)
  const unitLinks = useMemo(() => {
    const byUnit = new Map<number, MapPerson[]>()
    for (const p of located) {
      if (!p.unit || p.signal === 'offline') continue
      const arr = byUnit.get(p.unit.id) || []
      arr.push(p)
      byUnit.set(p.unit.id, arr)
    }
    const out: { key: string; pts: [number, number][]; color: string; far: boolean }[] = []
    for (const [unitId, arr] of byUnit) {
      if (arr.length < 2) continue
      for (let i = 0; i < arr.length; i++)
        for (let j = i + 1; j < arr.length; j++) {
          const a = arr[i]!.user.last!
          const b = arr[j]!.user.last!
          const d = haversine(a, b)
          out.push({
            key: `${unitId}-${arr[i]!.user.id}-${arr[j]!.user.id}`,
            pts: [[a.lat, a.lon], [b.lat, b.lon]],
            color: arr[i]!.unit!.color,
            far: d > config.unit_separation_warning_m,
          })
        }
    }
    return out
  }, [located, config.unit_separation_warning_m])

  const selected = located.find((p) => p.user.id === selectedId)

  return (
    <MapContainer center={[config.map.lat, config.map.lon]} zoom={config.map.zoom} maxZoom={20} className="map" zoomControl preferCanvas={false}>
      <TileLayer key={layer} url={base.url} attribution={base.attribution} maxNativeZoom={base.maxNativeZoom} maxZoom={20} className={layer === 'dark' ? 'tiles-dark' : ''} />
      <ResizeWatcher />
      <DeselectOnMapClick onSelect={onSelect} />
      <FocusController focus={focus} people={people} config={config} />

      {unitLinks.map((l) => (
        <Polyline key={l.key} positions={l.pts} pathOptions={{ color: l.far ? '#ef4444' : l.color, weight: l.far ? 3 : 2, dashArray: '6 6', opacity: 0.8 }} />
      ))}

      {trailIds.map((id) => {
        const pts = trails[id] || []
        const p = located.find((x) => x.user.id === id)
        const line: [number, number][] = p?.user.last ? [...pts, [p.user.last.lat, p.user.last.lon]] : pts
        if (line.length < 2) return null
        return <Polyline key={`trail-${id}`} positions={line} pathOptions={{ color: p?.unit?.color || '#f97316', weight: 4, opacity: 0.75 }} />
      })}

      {selected?.user.last?.accuracy != null && selected.user.last.accuracy > 0 && (
        <Circle center={[selected.user.last.lat, selected.user.last.lon]} radius={selected.user.last.accuracy} pathOptions={{ color: '#38bdf8', weight: 1, fillOpacity: 0.12 }} />
      )}

      {located.map((p) => (
        <PersonMarker
          key={p.user.id}
          p={p}
          now={now}
          labels={labels}
          selected={p.user.id === selectedId}
          onSelect={onSelect}
          trailOn={trailIds.includes(p.user.id)}
          onToggleTrail={onToggleTrail}
          onDuty={onDuty}
          onShowQr={onShowQr}
          peers={p.unit ? located.filter((q) => q.unit?.id === p.unit!.id && q.user.id !== p.user.id) : []}
        />
      ))}
    </MapContainer>
  )
}
