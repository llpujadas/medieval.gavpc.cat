import { useEffect, useReducer, useRef } from 'react'
import { getToken } from '../api'
import type { AppConfig, LiveUser, Unit } from '../types'

export type ConnState = 'connecting' | 'online' | 'offline'

interface State {
  units: Record<number, Unit>
  users: Record<number, LiveUser>
  config: AppConfig | null
  conn: ConnState
  loaded: boolean
  /** diferència (ms) entre el rellotge del servidor i el local */
  clockOffset: number
  /** s'incrementa quan canvien les capes de zones (per tornar-les a carregar) */
  layersVersion: number
}

type Msg =
  | { type: 'snapshot'; units: Unit[]; users: LiveUser[]; config: AppConfig; server_time: string }
  | { type: 'user'; user: LiveUser }
  | { type: 'user_deleted'; id: number }
  | { type: 'unit'; unit: Unit }
  | { type: 'unit_deleted'; id: number }
  | { type: 'pong' }
  | { type: 'layers' }

type Action = Msg | { type: 'conn'; conn: ConnState }

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'conn':
      return { ...state, conn: action.conn }
    case 'snapshot':
      return {
        ...state,
        loaded: true,
        config: action.config,
        clockOffset: new Date(action.server_time).getTime() - Date.now(),
        units: Object.fromEntries(action.units.map((u) => [u.id, u])),
        users: Object.fromEntries(action.users.map((u) => [u.id, u])),
      }
    case 'user': {
      if (!action.user.is_active) {
        const { [action.user.id]: _, ...rest } = state.users
        return { ...state, users: rest }
      }
      return { ...state, users: { ...state.users, [action.user.id]: action.user } }
    }
    case 'user_deleted': {
      const { [action.id]: _, ...rest } = state.users
      return { ...state, users: rest }
    }
    case 'unit':
      return { ...state, units: { ...state.units, [action.unit.id]: action.unit } }
    case 'layers':
      return { ...state, layersVersion: state.layersVersion + 1 }
    case 'unit_deleted': {
      const { [action.id]: _, ...rest } = state.units
      return { ...state, units: rest }
    }
    default:
      return state
  }
}

const initial: State = { units: {}, users: {}, config: null, conn: 'connecting', loaded: false, clockOffset: 0, layersVersion: 0 }

/** Connexió WebSocket amb reconnexió automàtica i detecció de connexions mortes. */
export function useLive(onAuthError?: () => void) {
  const [state, dispatch] = useReducer(reducer, initial)
  const authErrRef = useRef(onAuthError)
  authErrRef.current = onAuthError

  useEffect(() => {
    let ws: WebSocket | null = null
    let closed = false
    let retry = 0
    let reconnectTimer: number | undefined
    let pingTimer: number | undefined
    let lastMessage = Date.now()

    const connect = () => {
      const token = getToken()
      if (!token) return
      dispatch({ type: 'conn', conn: 'connecting' })
      const proto = location.protocol === 'https:' ? 'wss' : 'ws'
      ws = new WebSocket(`${proto}://${location.host}/api/ws?token=${encodeURIComponent(token)}`)

      ws.onopen = () => {
        retry = 0
        lastMessage = Date.now()
      }
      ws.onmessage = (ev) => {
        lastMessage = Date.now()
        try {
          const msg = JSON.parse(ev.data) as Msg
          if (msg.type === 'snapshot') dispatch({ type: 'conn', conn: 'online' })
          dispatch(msg)
        } catch {
          /* missatge no vàlid */
        }
      }
      ws.onclose = (ev) => {
        ws = null
        if (closed) return
        dispatch({ type: 'conn', conn: 'offline' })
        if (ev.code === 4401 || ev.code === 4403) {
          authErrRef.current?.()
          return
        }
        const delay = Math.min(10000, 1000 * 2 ** retry)
        retry++
        reconnectTimer = window.setTimeout(connect, delay)
      }
      ws.onerror = () => ws?.close()
    }

    connect()

    let ticks = 0
    pingTimer = window.setInterval(() => {
      if (!ws || ws.readyState !== WebSocket.OPEN) return
      if (Date.now() - lastMessage > 45000) {
        ws.close() // connexió morta: força reconnexió
        return
      }
      ticks++
      // Cada 60 s, estat complet (corregeix qualsevol actualització perduda)
      ws.send(ticks % 4 === 0 ? 'resync' : 'ping')
    }, 15000)

    const onOnline = () => {
      if (!ws) {
        window.clearTimeout(reconnectTimer)
        retry = 0
        connect()
      } else if (ws.readyState === WebSocket.OPEN) ws.send('resync')
    }
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      // En tornar a la pestanya (o despertar l'ordinador) comprova la connexió i resincronitza
      if (!ws || Date.now() - lastMessage > 30000) {
        ws?.close()
        if (!ws) onOnline()
      } else if (ws.readyState === WebSocket.OPEN) ws.send('resync')
    }
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      closed = true
      window.clearTimeout(reconnectTimer)
      window.clearInterval(pingTimer)
      window.removeEventListener('online', onOnline)
      document.removeEventListener('visibilitychange', onVisible)
      ws?.close()
    }
  }, [])

  return state
}
