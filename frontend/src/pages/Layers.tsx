import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { Icon } from '../components/Icon'
import { Layout } from '../components/Layout'
import { UNIT_COLORS } from '../constants'
import { readLayerFile, type ImportedLayer, type SplitMode } from '../layers/importer'
import type { MapLayer } from '../types'

const ACCEPT = '.kml,.kmz,.geojson,.json,.gpx'

interface Pending extends ImportedLayer {
  key: string
  color: string
  include: boolean
}

export default function Layers() {
  const [layers, setLayers] = useState<MapLayer[]>([])
  const [pending, setPending] = useState<Pending[]>([])
  const [mode, setMode] = useState<SplitMode>('auto')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [drag, setDrag] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    try {
      setLayers(await api<MapLayer[]>('/layers'))
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])
  useEffect(() => void load(), [load])

  const readFiles = async (files: FileList | File[]) => {
    setError('')
    const out: Pending[] = []
    const errors: string[] = []
    let colorIdx = layers.length + pending.length
    for (const f of Array.from(files)) {
      try {
        for (const l of await readLayerFile(f, mode)) {
          out.push({ ...l, key: `${f.name}-${out.length}-${Date.now()}`, color: l.color || UNIT_COLORS[colorIdx++ % UNIT_COLORS.length]!, include: true })
        }
      } catch (e) {
        errors.push(`${f.name}: ${(e as Error).message}`)
      }
    }
    setPending((p) => [...p, ...out])
    if (errors.length) setError(errors.join(' · '))
  }

  const importAll = async () => {
    setBusy(true)
    setError('')
    const todo = pending.filter((p) => p.include)
    let order = layers.reduce((m, l) => Math.max(m, l.sort_order), 0)
    try {
      for (const p of todo) {
        await api('/layers', { body: { name: p.name.trim() || p.sourceFile, color: p.color, opacity: 0.25, geojson: p.geojson, source_file: p.sourceFile, sort_order: ++order } })
      }
      setPending([])
      await load()
    } catch (e) {
      setError(`${(e as Error).message}. Si el fitxer és gran, pot ser que el servidor el rebutgi per mida.`)
    } finally {
      setBusy(false)
    }
  }

  const update = async (l: MapLayer, patch: Partial<MapLayer>) => {
    setLayers((ls) => ls.map((x) => (x.id === l.id ? { ...x, ...patch } : x)))
    try {
      await api(`/layers/${l.id}`, { method: 'PATCH', body: patch })
    } catch (e) {
      setError((e as Error).message)
      load()
    }
  }

  const move = async (idx: number, dir: -1 | 1) => {
    const a = layers[idx]
    const b = layers[idx + dir]
    if (!a || !b) return
    await Promise.all([api(`/layers/${a.id}`, { method: 'PATCH', body: { sort_order: b.sort_order } }), api(`/layers/${b.id}`, { method: 'PATCH', body: { sort_order: a.sort_order === b.sort_order ? a.sort_order + dir : a.sort_order } })])
    load()
  }

  const remove = async (l: MapLayer) => {
    if (!confirm(`Eliminar la capa «${l.name}»? Desapareixerà de totes les pantalles.`)) return
    try {
      await api(`/layers/${l.id}`, { method: 'DELETE' })
      load()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <Layout>
      <div className="page">
        <div className="page-head">
          <div>
            <h1>Capes de zones</h1>
            <p>Importa zones, recorreguts o punts (KML, KMZ, GeoJSON o GPX) per veure-les sobre el mapa de la sala.</p>
          </div>
        </div>

        <div
          className={`dropzone ${drag ? 'drag' : ''}`}
          onDragOver={(e) => {
            e.preventDefault()
            setDrag(true)
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDrag(false)
            readFiles(e.dataTransfer.files)
          }}
          onClick={() => inputRef.current?.click()}
          role="button"
          tabIndex={0}
        >
          <Icon name="layers" size={28} />
          <div><strong>Arrossega aquí els fitxers</strong> o fes clic per triar-los</div>
          <div className="muted small">KML · KMZ (Google My Maps / Earth) · GeoJSON · GPX</div>
          <input ref={inputRef} type="file" accept={ACCEPT} multiple hidden onChange={(e) => e.target.files && readFiles(e.target.files)} />
        </div>
        <div className="import-mode mt" role="radiogroup" aria-label="Com importar">
          <span className="muted small">Com vols importar els fitxers?</span>
          <label className="check"><input type="radio" name="mode" checked={mode === 'auto'} onChange={() => setMode('auto')} /> Automàtic (recomanat): una capa per cada carpeta de My Maps; si no n'hi ha, una capa per cada zona</label>
          <label className="check"><input type="radio" name="mode" checked={mode === 'folders'} onChange={() => setMode('folders')} /> Una capa per cada carpeta</label>
          <label className="check"><input type="radio" name="mode" checked={mode === 'features'} onChange={() => setMode('features')} /> Una capa per cada zona, línia o punt</label>
          <label className="check"><input type="radio" name="mode" checked={mode === 'single'} onChange={() => setMode('single')} /> Tot el fitxer en una sola capa</label>
          <span className="muted small">Cada capa agafa el color original del fitxer (el pots canviar abans d'importar).</span>
        </div>

        {error && <div className="error mt">{error}</div>}

        {pending.length > 0 && (
          <div className="card mt">
            <div className="card-head">
              <strong>Per importar ({pending.filter((p) => p.include).length})</strong>
              <div className="row">
                <button className="btn" onClick={() => setPending([])}>Cancel·lar</button>
                <button className="btn btn-primary" onClick={importAll} disabled={busy || !pending.some((p) => p.include)}>
                  {busy ? 'Important…' : 'Importar capes'}
                </button>
              </div>
            </div>
            <div className="layer-table">
              {pending.map((p) => (
                <div key={p.key} className={`layer-line ${p.include ? '' : 'row-off'}`}>
                  <input type="checkbox" checked={p.include} onChange={(e) => setPending((ps) => ps.map((x) => (x.key === p.key ? { ...x, include: e.target.checked } : x)))} aria-label="Incloure" />
                  <ColorPick value={p.color} onChange={(c) => setPending((ps) => ps.map((x) => (x.key === p.key ? { ...x, color: c } : x)))} />
                  <input className="layer-input" value={p.name} onChange={(e) => setPending((ps) => ps.map((x) => (x.key === p.key ? { ...x, name: e.target.value } : x)))} />
                  <span className="muted small">{p.count} elements · {p.sourceFile}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="card mt">
          <div className="card-head"><strong>Capes ({layers.length})</strong></div>
          {layers.length === 0 && <div className="empty">Encara no hi ha cap capa.</div>}
          <div className="layer-table">
            {layers.map((l, i) => (
              <div key={l.id} className="layer-line">
                <div className="order-btns">
                  <button className="icon-btn sm" onClick={() => move(i, -1)} disabled={i === 0} title="Pujar"><Icon name="chevronLeft" size={14} className="rot90" /></button>
                  <button className="icon-btn sm" onClick={() => move(i, 1)} disabled={i === layers.length - 1} title="Baixar"><Icon name="chevronRight" size={14} className="rot90" /></button>
                </div>
                <ColorPick value={l.color} onChange={(c) => update(l, { color: c })} />
                <input className="layer-input" defaultValue={l.name} onBlur={(e) => e.target.value.trim() && e.target.value !== l.name && update(l, { name: e.target.value.trim() })} />
                <label className="opacity" title="Transparència de l'interior de les zones (100% = només el contorn)">
                  <span className="muted small">Transparència</span>
                  <input type="range" min={0.2} max={1} step={0.05} value={1 - l.opacity} onChange={(e) => setLayers((ls) => ls.map((x) => (x.id === l.id ? { ...x, opacity: +(1 - Number(e.target.value)).toFixed(2) } : x)))} onMouseUp={(e) => update(l, { opacity: +(1 - Number((e.target as HTMLInputElement).value)).toFixed(2) })} onTouchEnd={(e) => update(l, { opacity: +(1 - Number((e.target as HTMLInputElement).value)).toFixed(2) })} />
                  <span className="small mono">{Math.round((1 - l.opacity) * 100)}%</span>
                </label>
                <label className="check small" title="Si està marcat, les pantalles la mostren per defecte">
                  <input type="checkbox" checked={l.visible_by_default} onChange={(e) => update(l, { visible_by_default: e.target.checked })} /> Visible per defecte
                </label>
                <span className="muted small">{l.feature_count} elements</span>
                <button className="icon-btn sm danger" onClick={() => remove(l)} title="Eliminar capa"><Icon name="trash" size={14} /></button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Layout>
  )
}

function ColorPick({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="color-pick">
      <button type="button" className="color-btn" style={{ background: value }} onClick={() => setOpen((o) => !o)} aria-label="Color de la capa" />
      {open && (
        <div className="color-pop" onMouseLeave={() => setOpen(false)}>
          {UNIT_COLORS.map((c) => (
            <button key={c} type="button" className={`swatch ${c === value ? 'swatch-on' : ''}`} style={{ background: c }} onClick={() => { onChange(c); setOpen(false) }} aria-label={c} />
          ))}
          <input type="color" value={value} onChange={(e) => onChange(e.target.value)} />
        </div>
      )}
    </div>
  )
}
