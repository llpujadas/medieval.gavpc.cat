import { useEffect, useState } from 'react'

/** Nom i subtítol de l'aplicació (APP_NAME / APP_SUBTITLE del .env), llegits de /api/config. */
export interface Branding {
  name: string
  subtitle: string
  logo: string
}

const DEFAULT: Branding = { name: 'Protecció Civil', subtitle: '', logo: '' }
let cached: Branding | null = null
let pending: Promise<Branding> | null = null

function load(): Promise<Branding> {
  if (!pending) {
    pending = fetch('/api/config')
      .then((r) => (r.ok ? r.json() : null))
      .then((c: { app_name?: string; app_subtitle?: string; app_logo?: string } | null) => {
        cached = { name: c?.app_name?.trim() || DEFAULT.name, subtitle: c?.app_subtitle?.trim() || '', logo: c?.app_logo?.trim() || '' }
        document.title = cached.name
        if (cached.logo) document.querySelector('link[rel="icon"]')?.setAttribute('href', cached.logo)
        return cached
      })
      .catch(() => {
        pending = null // es reintentarà
        return DEFAULT
      })
  }
  return pending
}

export function useBranding(): Branding {
  const [branding, setBranding] = useState(cached ?? DEFAULT)
  useEffect(() => {
    if (!cached) load().then(setBranding)
  }, [])
  return branding
}

export function useAppName(): string {
  return useBranding().name
}
