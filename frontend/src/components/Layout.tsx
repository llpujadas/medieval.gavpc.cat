import { useState, type ReactNode } from 'react'
import { NavLink } from 'react-router-dom'
import { api } from '../api'
import { useBranding } from '../appName'
import { useAuth } from '../auth'
import { ROLES } from '../constants'
import { useTheme } from '../theme'
import { initials } from '../utils'
import { BrandLogo, Icon } from './Icon'
import { Modal } from './Modal'

export function Layout({ children, right }: { children: ReactNode; right?: ReactNode }) {
  const { user, logout, isAdmin } = useAuth()
  const { name: appName, subtitle, logo } = useBranding()
  const [theme, toggleTheme] = useTheme()
  const [pwdOpen, setPwdOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <BrandLogo src={logo} size={34} alt={appName} />
          <div className="brand-text">
            <div className="brand-title" title={appName}>{appName}</div>
            {subtitle && <div className="brand-sub">{subtitle}</div>}
          </div>
        </div>
        <nav className="nav">
          <NavLink to="/sala"><Icon name="map" /> <span>Mapa</span></NavLink>
          <NavLink to="/admin/unitats"><Icon name="units" /> <span>Unitats</span></NavLink>
          <NavLink to="/capes"><Icon name="layers" /> <span>Capes</span></NavLink>
          <NavLink to="/mobils"><Icon name="phone" /> <span>Mòbils</span></NavLink>
          {isAdmin && <NavLink to="/admin/usuaris"><Icon name="users" /> <span>Usuaris</span></NavLink>}
        </nav>
        <div className="topbar-right">
          {right}
          <button className="icon-btn" onClick={toggleTheme} title={theme === 'dark' ? 'Tema clar' : 'Tema fosc'} aria-label="Canviar tema">
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
          </button>
          <div className="user-menu">
            <button className="user-btn" onClick={() => setMenuOpen((o) => !o)} aria-expanded={menuOpen}>
              <span className="avatar sm">{user ? initials(user.full_name) : ''}</span>
              <span className="user-text">
                <span className="user-name">{user?.full_name}</span>
                <span className="user-role">{user ? ROLES[user.role] : ''}</span>
              </span>
            </button>
            {menuOpen && (
              <div className="dropdown" onMouseLeave={() => setMenuOpen(false)}>
                <button onClick={() => { setPwdOpen(true); setMenuOpen(false) }}><Icon name="key" /> Canviar contrasenya</button>
                <button onClick={logout}><Icon name="logout" /> Tancar sessió</button>
              </div>
            )}
          </div>
        </div>
      </header>
      <main className="main">{children}</main>
      {pwdOpen && <ChangePasswordModal onClose={() => setPwdOpen(false)} />}
    </div>
  )
}

export function ChangePasswordModal({ onClose }: { onClose: () => void }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [repeat, setRepeat] = useState('')
  const [error, setError] = useState('')
  const [ok, setOk] = useState(false)
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (next !== repeat) return setError('Les contrasenyes noves no coincideixen')
    setBusy(true)
    try {
      await api('/auth/change-password', { body: { current_password: current, new_password: next } })
      setOk(true)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="Canviar contrasenya" onClose={onClose}>
      {ok ? (
        <div className="stack">
          <p className="ok-text">Contrasenya actualitzada correctament.</p>
          <button className="btn btn-primary" onClick={onClose}>Tancar</button>
        </div>
      ) : (
        <form className="form" onSubmit={submit}>
          <label>Contrasenya actual<input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} required autoComplete="current-password" /></label>
          <label>Nova contrasenya<input type="password" value={next} onChange={(e) => setNext(e.target.value)} required autoComplete="new-password" /></label>
          <label>Repeteix la nova contrasenya<input type="password" value={repeat} onChange={(e) => setRepeat(e.target.value)} required autoComplete="new-password" /></label>
          {error && <div className="error">{error}</div>}
          <button className="btn btn-primary" disabled={busy}>Desar</button>
        </form>
      )}
    </Modal>
  )
}
