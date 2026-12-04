import { useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { useBranding } from '../appName'
import { useAuth } from '../auth'
import { BrandLogo } from '../components/Icon'

export default function Login() {
  const { user, login } = useAuth()
  const nav = useNavigate()
  const { name: appName, subtitle, logo } = useBranding()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  if (user) return <Navigate to="/" replace />

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      const u = await login(username, password)
      nav(u.role === 'volunteer' ? '/app' : '/sala', { replace: true })
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={submit}>
        <BrandLogo src={logo} size={72} alt={appName} />
        <h1>{appName}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
        <label>
          Usuari
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" autoCorrect="off" required autoFocus />
        </label>
        <label>
          Contrasenya
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </label>
        {error && <div className="error">{error}</div>}
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Entrant…' : 'Entrar'}</button>
      </form>
    </div>
  )
}
