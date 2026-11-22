import { useNavigate } from 'react-router-dom'

import { accountingOfficeRoutes } from '../accounting-workspace.js'
import { Segmented } from './ui.jsx'

/** Queue and Analytics of the Accounting office share one sidebar link; this switch moves between them. */
export default function AccountingOfficeSwitch({ view }) {
  const navigate = useNavigate()
  return <div className="document-scope accounting-office-switch">
    <Segmented label="Office view" value={view} onChange={value => navigate(accountingOfficeRoutes[value])}
      options={[{ value: 'queue', label: 'Queue' }, { value: 'analytics', label: 'Analytics' }]} />
  </div>
}
