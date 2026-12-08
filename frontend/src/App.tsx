import type { ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from './auth'
import AdminUnits from './pages/AdminUnits'
import AdminUsers from './pages/AdminUsers'
import Layers from './pages/Layers'
import Login from './pages/Login'
import Mobiles from './pages/Mobiles'
import Sala from './pages/Sala'
import Volunteer from './pages/Volunteer'

function Guard({ children, staff, admin }: { children: ReactNode; staff?: boolean; admin?: boolean }) {
  const { user, loading, isStaff, isAdmin } = useAuth()
  if (loading) return <div className="splash">Carregant…</div>
  if (!user) return <Navigate to="/login" replace />
  if ((staff && !isStaff) || (admin && !isAdmin)) return <Navigate to="/" replace />
  return <>{children}</>
}

function Home() {
  const { user, loading, isStaff } = useAuth()
  if (loading) return <div className="splash">Carregant…</div>
  if (!user) return <Navigate to="/login" replace />
  return <Navigate to={isStaff ? '/sala' : '/app'} replace />
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/sala" element={<Guard staff><Sala /></Guard>} />
      <Route path="/admin/unitats" element={<Guard staff><AdminUnits /></Guard>} />
      <Route path="/capes" element={<Guard staff><Layers /></Guard>} />
      <Route path="/mobils" element={<Guard staff><Mobiles /></Guard>} />
      <Route path="/admin/usuaris" element={<Guard admin><AdminUsers /></Guard>} />
      <Route path="/app" element={<Guard><Volunteer /></Guard>} />
      <Route path="*" element={<Home />} />
    </Routes>
  )
}
