import { useEffect, useState } from 'react'
import { api } from '../api'
import { Layout } from '../components/Layout'
import { TrackerModal } from '../components/TrackerModal'
import { ROLES } from '../constants'
import type { LiveUser, Unit } from '../types'
import { normalize } from '../utils'

/** Llistat d'usuaris per tornar a configurar mòbils (QR) des de la sala. */
export default function Mobiles() {
  const [users, setUsers] = useState<LiveUser[]>([])
  const [units, setUnits] = useState<Record<number, Unit>>({})
  const [search, setSearch] = useState('')
  const [qrFor, setQrFor] = useState<number | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    Promise.all([api<LiveUser[]>('/users'), api<Unit[]>('/units')])
      .then(([u, un]) => {
        setUsers(u.filter((x) => x.is_active))
        setUnits(Object.fromEntries(un.map((x) => [x.id, x])))
      })
      .catch((e) => setError((e as Error).message))
  }, [])

  const q = normalize(search)
  const filtered = users.filter((u) => !q || normalize(`${u.full_name} ${u.username}`).includes(q))

  return (
    <Layout>
      <div className="page">
        <div className="page-head">
          <div>
            <h1>Mòbils</h1>
            <p className="muted">Codis QR per configurar o tornar a configurar Traccar / OwnTracks al mòbil de cada persona.</p>
          </div>
          <input className="search" placeholder="Cerca persona…" value={search} onChange={(e) => setSearch(e.target.value)} autoFocus />
        </div>
        {error && <div className="error">{error}</div>}
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>Nom</th><th>Usuari</th><th>Rol</th><th>Unitat</th><th>Estat</th><th /></tr>
            </thead>
            <tbody>
              {filtered.map((u) => {
                const unit = u.unit_id ? units[u.unit_id] : null
                return (
                  <tr key={u.id}>
                    <td><strong>{u.full_name}</strong></td>
                    <td className="mono">{u.username}</td>
                    <td>{ROLES[u.role]}</td>
                    <td>{unit ? <span className="unit-chip" style={{ ['--c' as string]: unit.color }}>{unit.callsign}</span> : <span className="muted">—</span>}</td>
                    <td>{u.on_duty ? <span className="ok-text">En servei</span> : <span className="muted">Fora de servei</span>}</td>
                    <td className="actions"><button className="btn btn-small btn-primary" onClick={() => setQrFor(u.id)}>Mostrar QR</button></td>
                  </tr>
                )
              })}
              {filtered.length === 0 && <tr><td colSpan={6} className="empty">Cap usuari</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
      {qrFor != null && <TrackerModal userId={qrFor} onClose={() => setQrFor(null)} />}
    </Layout>
  )
}
