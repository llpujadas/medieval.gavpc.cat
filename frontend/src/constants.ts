import type { Role, UnitKind, UnitStatus } from './types'

export const STATUS: Record<UnitStatus, { label: string; color: string }> = {
  disponible: { label: 'Disponible', color: '#22c55e' },
  desplacant: { label: 'Desplaçant-se', color: '#3b82f6' },
  intervenint: { label: 'Intervenint', color: '#ef4444' },
  descans: { label: 'Descans', color: '#f59e0b' },
  fora_servei: { label: 'Fora de servei', color: '#64748b' },
}
export const STATUS_ORDER: UnitStatus[] = ['disponible', 'desplacant', 'intervenint', 'descans', 'fora_servei']

export const KINDS: Record<UnitKind, string> = {
  binomi: 'Binomi',
  grup: 'Grup / equip',
  vehicle: 'Vehicle',
  moto: 'Moto',
  bicicleta: 'Bicicleta',
  punt_fix: 'Punt fix',
  sanitari: 'Sanitari',
  altres: 'Altres',
}

export const ROLES: Record<Role, string> = {
  admin: 'Administrador',
  operator: 'Operador de sala',
  volunteer: 'Voluntari',
}

export const UNIT_COLORS = [
  '#2563eb', '#e11d48', '#16a34a', '#f97316', '#9333ea', '#0891b2',
  '#ca8a04', '#db2777', '#4f46e5', '#059669', '#dc2626', '#7c3aed',
]

export const SOURCES: Record<string, string> = {
  web: 'App web',
  traccar: 'Traccar',
  owntracks: 'OwnTracks',
}
