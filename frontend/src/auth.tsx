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
