import { Navigate } from 'react-router-dom'
import { useAuth } from '../auth.jsx'
import { homePath } from '../tracking.js'
import { isAccountingAdmin } from '../accounting-workspace.js'

export default function AccountingOfficeRoute({ children }) {
  const { user } = useAuth()
  return isAccountingAdmin(user) ? children : <Navigate to={homePath(user?.role)} replace />
}
