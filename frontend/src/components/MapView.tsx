import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useEffect, useMemo, useRef } from 'react'
import { Circle, GeoJSON, MapContainer, Marker, Pane, Polyline, TileLayer, useMap } from 'react-leaflet'
import { STATUS } from '../constants'
import type { AppConfig, LiveUser, MapLayer, Signal, Unit } from '../types'
import { escapeHtml, haversine, initials } from '../utils'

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

export type Focus = { kind: 'all' } | { kind: 'unit'; id: number } | { kind: 'user'; id: number } | { kind: 'layer'; id: number }

export interface MapPerson {
  user: LiveUser
  unit: Unit | null
  signal: Signal
}

interface Props {
  config: AppConfig
  people: MapPerson[]
  layer: BaseLayerKey
  labels: boolean
  selectedId: number | null
  onSelect: (id: number | null) => void
  focus: { target: Focus; nonce: number } | null
  trails: Record<number, [number, number][]>
  trailIds: number[]
  zoneLayers: MapLayer[]
}

const NO_UNIT_COLOR = '#94a3b8'

function makeIcon(p: MapPerson, selected: boolean, labels: boolean): L.DivIcon {
  const color = p.unit?.color || NO_UNIT_COLOR
  const first = p.user.full_name.split(' ')[0]
  const speed = p.user.last?.speed ?? 0
  const heading = p.user.last?.heading
  const arrow =
    speed > 1 && heading != null && p.signal === 'ok'
      ? `<div class="mk-arrow" style="transform:rotate(${Math.round(heading)}deg)"></div>`
      : ''
  const statusColor = p.unit ? STATUS[p.unit.status].color : 'transparent'
  const label = p.unit
    ? `<b>${escapeHtml(p.unit.callsign)}</b><span>${escapeHtml(first ?? '')}</span>`
    : `<span>${escapeHtml(p.user.full_name)}</span>`
  return L.divIcon({
    className: 'mk-wrap',
    iconSize: [34, 34],
    iconAnchor: [17, 17],
    html: `<div class="mk mk-${p.signal}${selected ? ' mk-sel' : ''}" style="--c:${color};--s:${statusColor}">
      ${arrow}<div class="mk-dot">${escapeHtml(initials(p.user.full_name))}</div>${p.unit ? '<span class="mk-status"></span>' : ''}
      ${labels ? `<div class="mk-label">${label}</div>` : ''}</div>`,
  })
}

function PersonMarker({ p, selected, labels, onSelect }: { p: MapPerson; selected: boolean; labels: boolean; onSelect: (id: number) => void }) {
  const last = p.user.last!
  const icon = useMemo(
    () => makeIcon(p, selected, labels),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [p.signal, selected, labels, p.unit?.color, p.unit?.status, p.unit?.callsign, p.user.full_name, last.heading, last.speed],
  )
  return (
    <Marker
      position={[last.lat, last.lon]}
      icon={icon}
      title={p.user.full_name}
      zIndexOffset={selected ? 1000 : p.signal === 'ok' ? 100 : 0}
      eventHandlers={{ click: () => onSelect(p.user.id) }}
    />
  )
}

function FocusController({ focus, people, config, zoneLayers }: { focus: Props['focus']; people: MapPerson[]; config: AppConfig; zoneLayers: MapLayer[] }) {
  const map = useMap()
  const peopleRef = useRef(people)
  peopleRef.current = people
  const zonesRef = useRef(zoneLayers)
  zonesRef.current = zoneLayers

  useEffect(() => {
    if (!focus) return
    const ppl = peopleRef.current.filter((p) => p.user.last)
    const t = focus.target
    const zoneBounds = (layers: MapLayer[]) => {
      const b = L.latLngBounds([])
      for (const l of layers) if (l.geojson) b.extend(L.geoJSON(l.geojson).getBounds())
      return b
    }
    if (t.kind === 'layer') {
      const b = zoneBounds(zonesRef.current.filter((l) => l.id === t.id))
      if (b.isValid()) map.flyToBounds(b, { padding: [70, 70], maxZoom: 18, duration: 0.6 })
      return
    }
    let pts: [number, number][] = []
    if (t.kind === 'all') pts = ppl.filter((p) => p.signal !== 'offline').map((p) => [p.user.last!.lat, p.user.last!.lon])
    else if (t.kind === 'unit') pts = ppl.filter((p) => p.unit?.id === t.id).map((p) => [p.user.last!.lat, p.user.last!.lon])
    else pts = ppl.filter((p) => p.user.id === t.id).map((p) => [p.user.last!.lat, p.user.last!.lon])

    if (pts.length === 0) {
      if (t.kind === 'all') {
        // Sense efectius: encaixa a les capes de zones visibles, o al centre per defecte
        const b = zoneBounds(zonesRef.current)
        if (b.isValid()) map.flyToBounds(b, { padding: [70, 70], maxZoom: 17, duration: 0.6 })
        else map.flyTo([config.map.lat, config.map.lon], config.map.zoom, { duration: 0.6 })
      }
      return
    }
    if (pts.length === 1) map.flyTo(pts[0]!, Math.max(map.getZoom(), 17), { duration: 0.6 })
    else map.flyToBounds(L.latLngBounds(pts), { padding: [70, 70], maxZoom: 18, duration: 0.6 })
  }, [focus?.nonce]) // eslint-disable-line react-hooks/exhaustive-deps

  return null
}

function ResizeWatcher() {
  const map = useMap()
  useEffect(() => {
    const ro = new ResizeObserver(() => map.invalidateSize())
    ro.observe(map.getContainer())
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

export function MapView({ config, people, layer, labels, selectedId, onSelect, focus, trails, trailIds, zoneLayers }: Props) {
  const base = BASE_LAYERS[layer]
  const located = people.filter((p) => p.user.last)

  // Línies que uneixen els membres de cada unitat (només amb senyal recent)
  const unitLinks = useMemo(() => {
    const byUnit = new Map<number, MapPerson[]>()
    for (const p of located) {
      if (!p.unit || p.signal === 'offline' || !p.user.on_duty) continue
      const arr = byUnit.get(p.unit.id) || []
      arr.push(p)
      byUnit.set(p.unit.id, arr)
    }
    const out: { key: string; pts: [number, number][]; color: string; far: boolean }[] = []
    for (const [unitId, arr] of byUnit) {
      for (let i = 0; i < arr.length; i++)
        for (let j = i + 1; j < arr.length; j++) {
          const a = arr[i]!.user.last!
          const b = arr[j]!.user.last!
          out.push({
            key: `${unitId}-${arr[i]!.user.id}-${arr[j]!.user.id}`,
            pts: [[a.lat, a.lon], [b.lat, b.lon]],
            color: arr[i]!.unit!.color,
            far: haversine(a, b) > config.unit_separation_warning_m,
          })
        }
    }
    return out
  }, [located, config.unit_separation_warning_m])

  const selected = located.find((p) => p.user.id === selectedId)

  return (
    <MapContainer center={[config.map.lat, config.map.lon]} zoom={config.map.zoom} maxZoom={20} className="map" zoomControl={false}>
      <TileLayer key={layer} url={base.url} attribution={base.attribution} maxNativeZoom={base.maxNativeZoom} maxZoom={20} className={layer === 'dark' ? 'tiles-dark' : ''} />
      <ZoomControl />
      <ResizeWatcher />
      <DeselectOnMapClick onSelect={onSelect} />
      <FocusController focus={focus} people={people} config={config} zoneLayers={zoneLayers} />

      {/* Capes de zones (per sota dels efectius) */}
      <Pane name="zones" style={{ zIndex: 350 }}>
        {zoneLayers.map((zl) =>
          zl.geojson ? <ZoneLayer key={`${zl.id}-${zl.updated_at}`} layer={zl} /> : null,
        )}
      </Pane>

      {unitLinks.map((l) => (
        <Polyline key={l.key} positions={l.pts} pathOptions={{ color: l.far ? '#ef4444' : l.color, weight: l.far ? 3 : 2, dashArray: '6 6', opacity: 0.85 }} />
      ))}

      {trailIds.map((id) => {
        const pts = trails[id] || []
        const p = located.find((x) => x.user.id === id)
        const line: [number, number][] = p?.user.last ? [...pts, [p.user.last.lat, p.user.last.lon]] : pts
        if (line.length < 2) return null
        return <Polyline key={`trail-${id}`} positions={line} pathOptions={{ color: p?.unit?.color || '#f97316', weight: 4, opacity: 0.8, lineJoin: 'round' }} />
      })}

      {selected?.user.last?.accuracy != null && selected.user.last.accuracy > 0 && (
        <Circle center={[selected.user.last.lat, selected.user.last.lon]} radius={selected.user.last.accuracy} pathOptions={{ color: '#38bdf8', weight: 1, fillOpacity: 0.12 }} />
      )}

      {located.map((p) => (
        <PersonMarker key={p.user.id} p={p} labels={labels} selected={p.user.id === selectedId} onSelect={onSelect} />
      ))}
    </MapContainer>
  )
}

function ZoomControl() {
  const map = useMap()
  useEffect(() => {
    const z = L.control.zoom({ position: 'bottomright' })
    z.addTo(map)
    return () => {
      z.remove()
    }
  }, [map])
  return null
}

function ZoneLayer({ layer }: { layer: MapLayer }) {
  return (
    <GeoJSON
      data={layer.geojson!}
      pane="zones"
      style={() => ({ color: layer.color, weight: 2, opacity: 0.9, fillColor: layer.color, fillOpacity: layer.opacity })}
      pointToLayer={(_f, latlng) =>
        L.circleMarker(latlng, { pane: 'zones', radius: 6, color: '#fff', weight: 2, fillColor: layer.color, fillOpacity: 0.95 })
      }
      onEachFeature={(feature, lyr) => {
        const name = (feature.properties as { name?: string } | null)?.name
        const desc = (feature.properties as { description?: string } | null)?.description
        const title = name ? escapeHtml(name) : ''
        const text = desc ? `<div class="zone-desc">${escapeHtml(desc.replace(/<[^>]*>/g, ' ').slice(0, 300))}</div>` : ''
        // Només en clicar (no en passar-hi el ratolí)
        lyr.bindPopup(`<div class="zone-tip"><span class="zone-layer" style="--c:${layer.color}">${escapeHtml(layer.name)}</span>${title ? `<b>${title}</b>` : ''}${text}</div>`, { className: 'zone-popup', closeButton: true, autoPan: false, maxWidth: 280 })
      }}
    />
  )
}
