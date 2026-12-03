import { useEffect, useState } from 'react'

/** Nom de l'aplicació (APP_NAME del .env), llegit de /api/config. */
const DEFAULT_NAME = 'Protecció Civil'
let cached: string | null = null
let pending: Promise<string> | null = null

function load(): Promise<string> {
  if (!pending) {
    pending = fetch('/api/config')
      .then((r) => (r.ok ? r.json() : null))
      .then((c: { app_name?: string } | null) => {
        cached = c?.app_name?.trim() || DEFAULT_NAME
        document.title = cached
        return cached
      })
      .catch(() => {
        pending = null // es reintentarà
        return DEFAULT_NAME
      })
  }
  return pending
}

export function useAppName(): string {
  const [name, setName] = useState(cached ?? DEFAULT_NAME)
  useEffect(() => {
    if (!cached) load().then(setName)
  }, [])
  return name
}
