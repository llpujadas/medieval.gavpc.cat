import type { LiveUser, Signal } from './types'

export function haversine(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371000
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLon = toRad(b.lon - a.lon)
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(s))
}

export function ageSeconds(iso: string | null | undefined, now: number): number | null {
  if (!iso) return null
  return Math.max(0, (now - new Date(iso).getTime()) / 1000)
}

export function signalOf(u: LiveUser, now: number, staleAfter: number, offlineAfter: number): Signal {
  const age = ageSeconds(u.last?.at, now)
  if (age === null) return 'none'
  if (age > offlineAfter) return 'offline'
  if (age > staleAfter) return 'stale'
  return 'ok'
}

export function ago(iso: string | null | undefined, now: number): string {
  const s = ageSeconds(iso, now)
  if (s === null) return 'mai'
  if (s < 10) return 'ara'
  if (s < 60) return `fa ${Math.floor(s)} s`
  if (s < 3600) return `fa ${Math.floor(s / 60)} min`
  if (s < 86400) return `fa ${Math.floor(s / 3600)} h`
  return `fa ${Math.floor(s / 86400)} d`
}

export function fmtDistance(m: number): string {
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`
}

export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleTimeString('ca-ES', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('')
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

export function normalize(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}
