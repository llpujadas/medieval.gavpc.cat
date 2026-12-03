import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { Layout } from '../components/Layout'
import { Modal } from '../components/Modal'
import { StatusBadge } from '../components/StatusBadge'
import { KINDS, STATUS, STATUS_ORDER, UNIT_COLORS } from '../constants'
import type { LiveUser, Unit, UnitKind, UnitStatus } from '../types'
import { normalize } from '../utils'

export default function AdminUnits() {
  const [units, setUnits] = useState<Unit[]>([])
  const [users, setUsers] = useState<LiveUser[]>([])
  const [editing, setEditing] = useState<Unit | 'new' | null>(null)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      const [un, us] = await Promise.all([api<Unit[]>('/units'), api<LiveUser[]>('/users')])
      setUnits(un)
      setUsers(us.filter((u) => u.is_active))
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])
  useEffect(() => void load(), [load])

  const membersOf = (id: number) => users.filter((u) => u.unit_id === id).sort((a, b) => Number(b.is_unit_leader) - Number(a.is_unit_leader))
  const unassigned = users.filter((u) => !u.unit_id && u.role !== 'admin')

  const remove = async (u: Unit) => {
    if (!confirm(`Eliminar la unitat ${u.callsign}? Els membres quedaran sense unitat.`)) return
    try {
      await api(`/units/${u.id}`, { method: 'DELETE' })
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
            <h1>Unitats</h1>
            <p className="muted">Binomis, equips i vehicles. Els canvis es veuen a la sala a l'instant.</p>
          </div>
          <button className="btn btn-primary" onClick={() => setEditing('new')}>+ Nova unitat</button>
        </div>
        {error && <div className="error">{error}</div>}

        <div className="cards">
          {units.map((u) => {
            const members = membersOf(u.id)
            return (
              <div key={u.id} className={`card unit-admin ${!u.is_active ? 'row-off' : ''}`} style={{ ['--c' as string]: u.color }}>
                <div className="card-head">
                  <div>
                    <div className="callsign big">{u.callsign}</div>
                    <div className="muted small">{u.name || KINDS[u.kind]} · {KINDS[u.kind]}</div>
                  </div>
                  <StatusBadge status={u.status} />
                </div>
                <ul className="plain">
                  {members.length === 0 && <li className="muted small">Sense membres</li>}
                  {members.map((m) => (
                    <li key={m.id}>
                      <span className={`sig ${m.on_duty ? 'sig-ok' : 'sig-none'}`} /> {m.full_name}
                      {m.is_unit_leader && <span className="tag">Cap</span>}
                    </li>
                  ))}
                </ul>
                {u.notes && <div className="unit-notes">{u.notes}</div>}
                <div className="card-foot">
                  {!u.is_active && <span className="muted small">Inactiva</span>}
                  <button className="btn btn-small" onClick={() => setEditing(u)}>Editar</button>
                  <button className="btn btn-small btn-danger" onClick={() => remove(u)}>Eliminar</button>
                </div>
              </div>
            )
          })}
          {units.length === 0 && <div className="empty">Encara no hi ha unitats. Crea'n una amb «Nova unitat».</div>}
        </div>

        {unassigned.length > 0 && (
          <div className="card mt">
            <div className="card-head"><strong>Personal sense unitat ({unassigned.length})</strong></div>
            <div className="chips">
              {unassigned.map((u) => (
                <span key={u.id} className="chip"><span className={`sig ${u.on_duty ? 'sig-ok' : 'sig-none'}`} /> {u.full_name}</span>
              ))}
            </div>
          </div>
        )}
      </div>
      {editing && (
        <UnitModal
          unit={editing === 'new' ? null : editing}
          users={users}
          units={units}
          nextColor={UNIT_COLORS[units.length % UNIT_COLORS.length]!}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            load()
          }}
        />
      )}
    </Layout>
  )
}

function UnitModal({ unit, users, units, nextColor, onClose, onSaved }: { unit: Unit | null; users: LiveUser[]; units: Unit[]; nextColor: string; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({
    callsign: unit?.callsign || '',
    name: unit?.name || '',
    kind: (unit?.kind || 'binomi') as UnitKind,
    color: unit?.color || nextColor,
    status: (unit?.status || 'disponible') as UnitStatus,
    notes: unit?.notes || '',
    sort_order: unit?.sort_order ?? 0,
    is_active: unit?.is_active ?? true,
  })
  const initialMembers = unit ? users.filter((u) => u.unit_id === unit.id) : []
  const [memberIds, setMemberIds] = useState<Set<number>>(new Set(initialMembers.map((u) => u.id)))
  const [leaderId, setLeaderId] = useState<number | null>(initialMembers.find((u) => u.is_unit_leader)?.id ?? null)
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }))

  const unitName = useMemo(() => Object.fromEntries(units.map((u) => [u.id, u.callsign])), [units])
  const q = normalize(search)
  const candidates = users
    .filter((u) => !q || normalize(u.full_name + ' ' + u.username).includes(q))
    .sort((a, b) => Number(memberIds.has(b.id)) - Number(memberIds.has(a.id)) || a.full_name.localeCompare(b.full_name, 'ca'))

  const toggle = (id: number) => {
    setMemberIds((s) => {
      const n = new Set(s)
      if (n.has(id)) {
        n.delete(id)
        if (leaderId === id) setLeaderId(null)
      } else n.add(id)
      return n
    })
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setBusy(true)
    const body = { ...form, name: form.name || null, notes: form.notes || null }
    try {
      const saved = unit ? await api<Unit>(`/units/${unit.id}`, { method: 'PATCH', body }) : await api<Unit>('/units', { body })
      await api(`/units/${saved.id}/members`, { method: 'PUT', body: { user_ids: [...memberIds], leader_id: leaderId } })
      onSaved()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      wide
      title={unit ? `Editar ${unit.callsign}` : 'Nova unitat'}
      onClose={onClose}
      footer={
        <>
          <button className="btn" type="button" onClick={onClose}>Cancel·lar</button>
          <button className="btn btn-primary" form="unit-form" disabled={busy}>{busy ? 'Desant…' : 'Desar'}</button>
        </>
      }
    >
      <form id="unit-form" className="unit-form" onSubmit={submit}>
        <div className="form grid2">
          <label>Indicatiu<input value={form.callsign} onChange={(e) => set('callsign', e.target.value)} placeholder="B-01" required maxLength={32} /></label>
          <label>Nom / descripció<input value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Binomi Plaça Major" /></label>
          <label>
            Tipus
            <select value={form.kind} onChange={(e) => set('kind', e.target.value as UnitKind)}>
              {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label>
            Estat
            <select value={form.status} onChange={(e) => set('status', e.target.value as UnitStatus)}>
              {STATUS_ORDER.map((s) => <option key={s} value={s}>{STATUS[s].label}</option>)}
            </select>
          </label>
          <div className="span2">
            <div className="label">Color al mapa</div>
            <div className="swatches">
              {UNIT_COLORS.map((c) => (
                <button type="button" key={c} className={`swatch ${form.color === c ? 'swatch-on' : ''}`} style={{ background: c }} onClick={() => set('color', c)} aria-label={c} />
              ))}
              <input type="color" value={form.color} onChange={(e) => set('color', e.target.value)} />
            </div>
          </div>
          <label className="span2">Notes / zona assignada<textarea rows={2} value={form.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Ex.: Control accés c/ Major – Pl. Església" /></label>
          <label>Ordre<input type="number" value={form.sort_order} onChange={(e) => set('sort_order', Number(e.target.value))} /></label>
          <label className="check"><input type="checkbox" checked={form.is_active} onChange={(e) => set('is_active', e.target.checked)} /> Unitat activa</label>
        </div>

        <div className="members-pick">
          <div className="label">Membres ({memberIds.size})</div>
          <input className="search" placeholder="Cerca persona…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <ul className="pick-list">
            {candidates.map((u) => {
              const on = memberIds.has(u.id)
              const other = u.unit_id && u.unit_id !== unit?.id ? unitName[u.unit_id] : null
              return (
                <li key={u.id} className={on ? 'on' : ''}>
                  <label className="check">
                    <input type="checkbox" checked={on} onChange={() => toggle(u.id)} />
                    <span>{u.full_name}</span>
                    {other && <span className="muted small">(ara a {other})</span>}
                  </label>
                  {on && (
                    <label className="check small">
                      <input type="radio" name="leader" checked={leaderId === u.id} onChange={() => setLeaderId(u.id)} /> Cap
                    </label>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
        {error && <div className="error">{error}</div>}
      </form>
    </Modal>
  )
}
