import { gpx, kml } from '@tmcw/togeojson'
import { strFromU8, unzipSync } from 'fflate'

/** Lectura de fitxers de zones al navegador: KML, KMZ, GeoJSON i GPX → GeoJSON. */

export interface ImportedLayer {
  name: string
  geojson: GeoJSON.FeatureCollection
  count: number
  sourceFile: string
  /** Color original del fitxer (estil KML), si n'hi ha */
  color?: string
}

/** Com repartir el fitxer en capes */
export type SplitMode = 'auto' | 'folders' | 'features' | 'single'

/** En mode automàtic, si no hi ha carpetes, es separa per element fins a aquest màxim */
const AUTO_MAX_FEATURES = 30

/** Color de l'estil original (togeojson el deixa a les propietats «fill» / «stroke»). */
function featureColor(f: GeoJSON.Feature): string | undefined {
  const p = (f.properties || {}) as Record<string, unknown>
  const c = (p.fill || p.stroke || p['marker-color']) as string | undefined
  return typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : undefined
}

/** Color més freqüent d'un conjunt d'elements. */
function dominantColor(fc: GeoJSON.FeatureCollection): string | undefined {
  const counts = new Map<string, number>()
  for (const f of fc.features) {
    const c = featureColor(f)
    if (c) counts.set(c, (counts.get(c) || 0) + 1)
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
}

function withColor(l: ImportedLayer): ImportedLayer {
  return { ...l, color: l.color ?? dominantColor(l.geojson) }
}

/** Una capa per cada element (zona, línia o punt), amb el seu nom i color. */
function splitByFeature(layers: ImportedLayer[]): ImportedLayer[] {
  const out: ImportedLayer[] = []
  for (const l of layers) {
    l.geojson.features.forEach((f, i) => {
      const name = ((f.properties as { name?: string } | null)?.name || '').trim() || `${l.name} ${i + 1}`
      out.push({ name, geojson: { type: 'FeatureCollection', features: [f] }, count: 1, sourceFile: l.sourceFile, color: featureColor(f) })
    })
  }
  return out
}

const KML_NS = 'http://www.opengis.net/kml/2.2'

function baseName(file: string): string {
  return file.replace(/\.[^.]+$/, '')
}

function parseXml(text: string): Document {
  const doc = new DOMParser().parseFromString(text, 'text/xml')
  if (doc.getElementsByTagName('parsererror').length) throw new Error('El fitxer XML no és vàlid')
  return doc
}

function onlyGeometries(fc: GeoJSON.FeatureCollection): GeoJSON.FeatureCollection {
  return { type: 'FeatureCollection', features: fc.features.filter((f) => f.geometry) }
}

function childByTag(el: Element, tag: string): Element | null {
  for (const c of Array.from(el.children)) if (c.localName === tag) return c
  return null
}

/** Carpetes de primer nivell (les «capes» de Google My Maps). */
function topFolders(doc: Document): Element[] {
  const root = doc.documentElement
  const container = childByTag(root, 'Document') || root
  return Array.from(container.children).filter((c) => c.localName === 'Folder')
}

function kmlLayers(text: string, fileName: string, splitFolders: boolean): ImportedLayer[] {
  const doc = parseXml(text)
  const docName = childByTag(childByTag(doc.documentElement, 'Document') || doc.documentElement, 'name')?.textContent?.trim()
  const folders = splitFolders ? topFolders(doc) : []
  if (folders.length > 1) {
    const out: ImportedLayer[] = []
    folders.forEach((folder, i) => {
      const single = parseXml(`<kml xmlns="${KML_NS}"><Document></Document></kml>`)
      single.getElementsByTagName('Document')[0]!.appendChild(single.importNode(folder, true))
      const fc = onlyGeometries(kml(single) as GeoJSON.FeatureCollection)
      if (fc.features.length) {
        const name = childByTag(folder, 'name')?.textContent?.trim() || `${baseName(fileName)} ${i + 1}`
        out.push({ name, geojson: fc, count: fc.features.length, sourceFile: fileName })
      }
    })
    if (out.length) return out
  }
  const fc = onlyGeometries(kml(doc) as GeoJSON.FeatureCollection)
  return [{ name: docName || baseName(fileName), geojson: fc, count: fc.features.length, sourceFile: fileName }]
}

export async function readLayerFile(file: File, mode: SplitMode): Promise<ImportedLayer[]> {
  const splitFolders = mode === 'folders' || mode === 'auto'
  const name = file.name
  const ext = name.toLowerCase().split('.').pop()
  let layers: ImportedLayer[]

  if (ext === 'kmz') {
    const files = unzipSync(new Uint8Array(await file.arrayBuffer()))
    const kmlName = Object.keys(files).find((f) => f.toLowerCase() === 'doc.kml') || Object.keys(files).find((f) => f.toLowerCase().endsWith('.kml'))
    if (!kmlName) throw new Error('El KMZ no conté cap fitxer KML')
    layers = kmlLayers(strFromU8(files[kmlName]!), name, splitFolders)
  } else if (ext === 'kml') {
    layers = kmlLayers(await file.text(), name, splitFolders)
  } else if (ext === 'gpx') {
    const fc = onlyGeometries(gpx(parseXml(await file.text())) as GeoJSON.FeatureCollection)
    layers = [{ name: baseName(name), geojson: fc, count: fc.features.length, sourceFile: name }]
  } else if (ext === 'geojson' || ext === 'json') {
    const data = JSON.parse(await file.text())
    const fc: GeoJSON.FeatureCollection = data.type === 'FeatureCollection' ? data : { type: 'FeatureCollection', features: data.type === 'Feature' ? [data] : [] }
    const clean = onlyGeometries(fc)
    layers = [{ name: data.name || baseName(name), geojson: clean, count: clean.features.length, sourceFile: name }]
  } else {
    throw new Error(`Format no suportat (${ext}). Fes servir KML, KMZ, GeoJSON o GPX.`)
  }

  let valid = layers.filter((l) => l.count > 0)
  if (!valid.length) throw new Error(`${name}: no s'hi ha trobat cap zona, línia o punt`)
  const total = valid.reduce((n, l) => n + l.count, 0)
  if (mode === 'features' || (mode === 'auto' && valid.length === 1 && total > 1 && total <= AUTO_MAX_FEATURES)) valid = splitByFeature(valid)
  return valid.map(withColor)
}
