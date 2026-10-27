export const accountingOfficeRoutes = {
  queue: '/admin/accounting/queue',
  analytics: '/admin/accounting/analytics',
  lookup: '/admin/accounting/lookup',
}

export function isAccountingAdmin(user) {
  const officeId = Number(user?.office_id)
  return user?.role === 'admin' && String(user.office_code || '').trim().toUpperCase() === 'ACC'
    && Number.isInteger(officeId) && officeId > 0
}

export function canUseFolderLookup(user) {
  return user?.role === 'staff' || user?.role === 'head' || isAccountingAdmin(user)
}

export function isAccountingOfficeView(user, params) {
  return isAccountingAdmin(user) && params.get('scope') === 'office'
}

// Office scope is resolved from the authenticated account by the API, never a URL office ID.
export function officeWorkspaceDocumentsPath(user, filters = {}) {
  const params = new URLSearchParams()
  if (isAccountingAdmin(user)) params.set('scope', 'office')
  for (const [key, value] of Object.entries(filters)) {
    if (key !== 'scope' && key !== 'office_id' && value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  return `/documents${params.size ? `?${params}` : ''}`
}
