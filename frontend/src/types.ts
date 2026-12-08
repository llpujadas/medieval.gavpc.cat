export type Role = 'admin' | 'operator' | 'volunteer'
export type UnitKind = 'binomi' | 'grup' | 'vehicle' | 'moto' | 'bicicleta' | 'punt_fix' | 'sanitari' | 'altres'
export type UnitStatus = 'disponible' | 'desplacant' | 'intervenint' | 'descans' | 'fora_servei'

export interface LastPosition {
  lat: number
  lon: number
  accuracy: number | null
  speed: number | null
  heading: number | null
  altitude: number | null
  battery: number | null
  source: string | null
  at: string | null
}

export interface LiveUser {
  id: number
  username: string
  full_name: string
  phone: string | null
  role: Role
  is_active: boolean
  unit_id: number | null
  is_unit_leader: boolean
  on_duty: boolean
  duty_hold: boolean
  held_contact_at: string | null
  duty_changed_at: string | null
  last: LastPosition | null
}

export interface AdminUser extends LiveUser {
  tracker_token: string
  created_at: string
}

export interface Unit {
  id: number
  callsign: string
  name: string | null
  kind: UnitKind
  color: string
  status: UnitStatus
  status_changed_at: string
  notes: string | null
  sort_order: number
  is_active: boolean
}

export interface AppConfig {
  app_name: string
  map: { lat: number; lon: number; zoom: number }
  stale_after_seconds: number
  offline_after_seconds: number
  unit_separation_warning_m: number
}

export interface MeInfo {
  user: LiveUser
  unit: Unit | null
  unit_members: { id: number; full_name: string; phone: string | null; is_unit_leader: boolean; on_duty: boolean }[]
  tracker: { token: string; traccar_url: string; owntracks_url: string }
}

export type Signal = 'ok' | 'stale' | 'offline' | 'none'

export interface MapLayer {
  id: number
  name: string
  color: string
  opacity: number
  feature_count: number
  source_file: string | null
  sort_order: number
  visible_by_default: boolean
  updated_at: string
  geojson?: GeoJSON.FeatureCollection
}
