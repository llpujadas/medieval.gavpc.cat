import { useEffect, useState } from 'react'
import { api } from '../api'
import { Modal } from './Modal'
import { TrackerSetup } from './TrackerSetup'

interface TrackerInfo {
  id: number
  username: string
  full_name: string
  tracker_token: string
}

/** Mostra el QR de configuració del mòbil d'un usuari (operadors i administradors). */
export function TrackerModal({ userId, onClose }: { userId: number; onClose: () => void }) {
  const [info, setInfo] = useState<TrackerInfo | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api<TrackerInfo>(`/users/${userId}/tracker`)
      .then(setInfo)
      .catch((e) => setError((e as Error).message))
  }, [userId])

  return (
    <Modal title={info ? `Configurar el mòbil de ${info.full_name}` : 'Configurar el mòbil'} onClose={onClose} wide>
      {error && <div className="error">{error}</div>}
      {!info && !error && <div className="empty">Carregant…</div>}
      {info && (
        <div className="stack">
          <div className="muted small">Usuari: <span className="mono">{info.username}</span></div>
          <TrackerSetup token={info.tracker_token} username={info.username} fullName={info.full_name} />
        </div>
      )}
    </Modal>
  )
}
