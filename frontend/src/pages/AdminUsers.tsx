import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { useAuth } from '../auth'
import { Layout } from '../components/Layout'
import { Modal } from '../components/Modal'
import { TrackerSetup } from '../components/TrackerSetup'
import { ROLES } from '../constants'
import type { AdminUser, Role, Unit } from '../types'
import { normalize } from '../utils'

export default function AdminUsers() {
  const { user: me } = useAuth()
  const [users, setUsers] = useState<AdminUser[]>([])
  const [units, setUnits] = useState<Unit[]>([])
  const [editing, setEditing] = useState<AdminUser | 'new' | null>(null)
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      const [u, un] = await Promise.all([api<AdminUser[]>('/users'), api<Unit[]>('/units')])
      setUsers(u)
      setUnits(un)
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])
  useEffect(() => void load(), [load])

  const unitById = useMemo(() => Object.fromEntries(units.map((u) => [u.id, u])), [units])
  const q = normalize(search)
  const filtered = users.filter((u) => !q || normalize(`${u.full_name} ${u.username} ${u.phone || ''}`).includes(q))

  const remove = async (u: AdminUser) => {
    if (!confirm(`Segur que vols eliminar ${u.full_name}? També s'esborrarà el seu historial de posicions.`)) return
    try {
      await api(`/users/${u.id}`, { method: 'DELETE' })
      load()
    } catch (e) {
      alert((e as Error).message)
    }
  }

  return (
    <Layout>
      <div className="page">
        <div className="page-head">
          <div>
            <h1>Usuaris</h1>
            <p className="muted">{users.length} usuaris · {users.filter((u) => u.on_duty).length} en servei ara</p>
          </div>
          <div className="row">
            <input className="search" placeholder="Cerca…" value={search} onChange={(e) => setSearch(e.target.value)} />
            <button className="btn btn-primary" onClick={() => setEditing('new')}>+ Nou usuari</button>
          </div>
        </div>
        {error && <div className="error">{error}</div>}
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Nom</th>
                <th>Usuari</th>
                <th>Rol</th>
                <th>Unitat</th>
                <th>Estat</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {filtered.map((u) => {
                const unit = u.unit_id ? unitById[u.unit_id] : null
                return (
                  <tr key={u.id} className={!u.is_active ? 'row-off' : ''}>
                    <td><strong>{u.full_name}</strong>{u.is_unit_leader && <span className="tag">Cap</span>}</td>
                    <td className="mono">{u.username}</td>
                    <td>{ROLES[u.role]}</td>
                    <td>{unit ? <span className="unit-chip" style={{ ['--c' as string]: unit.color }}>{unit.callsign}</span> : <span className="muted">—</span>}</td>
                    <td>
                      {!u.is_active ? <span className="muted">Desactivat</span> : u.on_duty ? <span className="ok-text">En servei</span> : <span className="muted">Fora de servei</span>}
                    </td>
                    <td className="actions">
                      <button className="btn btn-small" onClick={() => setEditing(u)}>Editar</button>
                      {u.id !== me?.id && <button className="btn btn-small btn-danger" onClick={() => remove(u)}>Eliminar</button>}
                    </td>
                  </tr>
                )
              })}
              {filtered.length === 0 && (
                <tr><td colSpan={6} className="empty">Cap usuari</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      {editing && (
        <UserModal
          user={editing === 'new' ? null : editing}
          isSelf={editing !== 'new' && editing.id === me?.id}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            load()
          }}
          onTokenChanged={(u) => {
            setUsers((list) => list.map((x) => (x.id === u.id ? u : x)))
            setEditing(u)
          }}
        />
      )}
    </Layout>
  )
}

function UserModal({ user, isSelf, onClose, onSaved, onTokenChanged }: { user: AdminUser | null; isSelf: boolean; onClose: () => void; onSaved: () => void; onTokenChanged: (u: AdminUser) => void }) {
  const [form, setForm] = useState({
    username: user?.username || '',
    full_name: user?.full_name || '',
    role: (user?.role || 'volunteer') as Role,
    is_active: user?.is_active ?? true,
    password: '',
  })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }))

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setBusy(true)
    const body: Record<string, unknown> = { ...form }
    if (!form.password) delete body.password
    try {
      if (user) await api(`/users/${user.id}`, { method: 'PATCH', body })
      else await api('/users', { body })
      onSaved()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const regenerate = async () => {
    if (!user || !confirm("Es generarà un token nou i l'anterior deixarà de funcionar a Traccar/OwnTracks. Continuar?")) return
    try {
      onTokenChanged(await api<AdminUser>(`/users/${user.id}/regenerate-tracker-token`, { method: 'POST' }))
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <Modal
      title={user ? `Editar ${user.full_name}` : 'Nou usuari'}
      onClose={onClose}
      footer={
        <>
          <button className="btn" type="button" onClick={onClose}>Cancel·lar</button>
          <button className="btn btn-primary" form="user-form" disabled={busy}>{busy ? 'Desant…' : 'Desar'}</button>
        </>
      }
    >
      <form id="user-form" className="form grid2" onSubmit={submit}>
        <label>Nom complet<input value={form.full_name} onChange={(e) => set('full_name', e.target.value)} required /></label>
        <label>Usuari (login)<input value={form.username} onChange={(e) => set('username', e.target.value)} required pattern="[A-Za-z0-9._@\-]+" autoCapitalize="none" /></label>
        <label>
          Rol
          <select value={form.role} onChange={(e) => set('role', e.target.value as Role)} disabled={isSelf}>
            {Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label>
          {user ? 'Nova contrasenya (deixa-ho buit per no canviar-la)' : 'Contrasenya'}
          <input type="password" value={form.password} onChange={(e) => set('password', e.target.value)} required={!user} autoComplete="new-password" />
        </label>
        <label className="check"><input type="checkbox" checked={form.is_active} disabled={isSelf} onChange={(e) => set('is_active', e.target.checked)} /> Usuari actiu</label>
        {error && <div className="error span2">{error}</div>}
      </form>
      {user && (
        <div className="tracker-box">
          <div className="row tracker-head">
            <div className="tracker-title">Configurar el mòbil de {user.full_name} (Traccar Client / OwnTracks)</div>
            <button className="btn btn-small btn-danger" type="button" onClick={regenerate} title="Invalida la configuració actual del mòbil">Regenerar token</button>
          </div>
          <TrackerSetup token={user.tracker_token} username={user.username} fullName={user.full_name} />
        </div>
      )}
    </Modal>
  )
}
