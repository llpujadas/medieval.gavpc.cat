import { STATUS } from '../constants'
import type { UnitStatus } from '../types'

export function StatusBadge({ status }: { status: UnitStatus }) {
  const s = STATUS[status]
  return (
    <span className="badge" style={{ ['--c' as string]: s.color }}>
      <span className="badge-dot" />
      {s.label}
    </span>
  )
}

export function SignalDot({ signal, title }: { signal: 'ok' | 'stale' | 'offline' | 'none'; title?: string }) {
  return <span className={`sig sig-${signal}`} title={title} />
}
