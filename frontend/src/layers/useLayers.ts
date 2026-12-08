import { useEffect, useState } from 'react'
import { api } from '../api'
import type { MapLayer } from '../types'

/** Capes de zones del servidor; es tornen a carregar quan `version` canvia (avís pel WebSocket). */
export function useLayers(version: number): MapLayer[] {
  const [layers, setLayers] = useState<MapLayer[]>([])
  useEffect(() => {
    let cancelled = false
    api<MapLayer[]>('/layers')
      .then((l) => !cancelled && setLayers(l))
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [version])
  return layers
}
