import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { api, getToken, setToken, setUnauthorizedHandler } from './api'
import type { LiveUser } from './types'

interface AuthState {
  user: LiveUser | null
  loading: boolean
  login: (username: string, password: string) => Promise<LiveUser>
  logout: () => void
  isStaff: boolean
  isAdmin: boolean
}

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<LiveUser | null>(null)
  const [loading, setLoading] = useState(true)

  const logout = useCallback(() => {
    setToken(null)
    setUser(null)
  }, [])

  useEffect(() => {
    setUnauthorizedHandler(logout)
    if (!getToken()) {
      setLoading(false)
      return
    }
    api<LiveUser>('/auth/me')
      .then(setUser)
      .catch(() => setUser(null))
      .finally(() => setLoading(false))
    return () => setUnauthorizedHandler(null)
  }, [logout])

  // Renovació de la sessió: mentre l'app estigui oberta, la sessió no caduca mai
  const hasUser = user !== null
  useEffect(() => {
    if (!hasUser) return
    let last = Date.now()
    const refresh = async () => {
      try {
        const res = await api<{ access_token: string }>('/auth/refresh', { method: 'POST' })
        setToken(res.access_token)
        last = Date.now()
      } catch {
        /* sense connexió: es reintentarà */
      }
    }
    refresh()
    const t = window.setInterval(refresh, 20 * 60 * 1000)
    const onVis = () => {
      if (document.visibilityState === 'visible' && Date.now() - last > 10 * 60 * 1000) refresh()
    }
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener('online', refresh)
    return () => {
      window.clearInterval(t)
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener('online', refresh)
    }
  }, [hasUser])

  const login = useCallback(async (username: string, password: string) => {
    const res = await api<{ access_token: string; user: LiveUser }>('/auth/login', { body: { username, password } })
    setToken(res.access_token)
    setUser(res.user)
    return res.user
  }, [])

  const isStaff = user?.role === 'admin' || user?.role === 'operator'
  const isAdmin = user?.role === 'admin'

  return <AuthContext.Provider value={{ user, loading, login, logout, isStaff, isAdmin }}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth fora de AuthProvider')
  return ctx
}
