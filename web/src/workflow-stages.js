// Stage-by-stage view of a folder's usual route, built only from the custody events already recorded.
// The route is guidance, not a rule: an office that was skipped shows as "not recorded", never as blocked or wrong.
// Mirrors backend routing-helper.php (DV route, Approved Budget, Collection Receipt).

const OFFICE_LABELS = { ENG: 'Engineering', BUD: 'Budget', ACC: 'Accounting', TRE: 'Treasury', MAY: 'Mayor' }

const ROUTES = {
  dv: [
    { code: 'ENG', label: 'Engineering prepares' },
    { code: 'BUD', label: 'Budget checks funds' },
    { code: 'ACC', label: 'Accounting checks papers' },
    { code: 'TRE', label: 'Treasury processes' },
    { code: 'MAY', label: 'Mayor signs' },
    { code: 'TRE', label: 'Treasury releases payment' },
  ],
  budget: [
    { code: 'BUD', label: 'Budget' },
    { code: 'ACC', label: 'Accounting' },
  ],
  collection: [
    { code: 'TRE', label: 'Treasury records collection' },
    { code: 'ACC', label: 'Accounting journals it' },
  ],
}

export function routeKindForType(type) {
  const value = String(type || '').trim().toLowerCase()
  if (!value || value.startsWith('others:')) return null
  if (value.includes('disbursement') || value.includes('voucher')) return 'dv'
  if (value.includes('approved budget') || value === 'budget') return 'budget'
  if (value.includes('collection receipt')) return 'collection'
  return null
}

/**
 * @returns {null | {stages: {label: string, code: string, state: 'done'|'current'|'pending'|'skipped', detail: string, at?: string, by?: string}[], doneCount: number, total: number, outsideRoute: boolean, kind: string, startNote: string}}
 */
export function workflowStages(doc) {
  const kind = routeKindForType(doc?.type)
  const journey = Array.isArray(doc?.journey) ? doc.journey : []
  if (!kind || journey.length === 0) return null
  // A DV starts in Engineering only for a construction project; otherwise it starts at the end-user office
  // (Municipal Accountant, 17 November 2026). Presentation only: the API's route and completion rules are unchanged.
  const firstIn = journey.find(step => step.status === 'IN')
  const startCode = String(firstIn?.office_code || '').toUpperCase()
  const startedElsewhere = kind === 'dv' && Boolean(firstIn) && startCode !== 'ENG'
  const route = startedElsewhere ? ROUTES.dv.filter(stage => stage.code !== 'ENG') : ROUTES[kind]
  const matched = route.map(() => null)
  const skipped = route.map(() => false)
  let next = 0
  let outsideRoute = false

  let registration = true
  for (const step of journey) {
    if (step.status !== 'IN') continue
    // The first receipt is the registering office; it may legitimately sit before the usual route.
    const isRegistration = registration
    registration = false
    const code = String(step.office_code || '').toUpperCase()
    const ahead = route.findIndex((stage, index) => index >= next && stage.code === code)
    if (ahead >= 0) {
      for (let i = next; i < ahead; i += 1) skipped[i] = true
      matched[ahead] = step
      next = ahead + 1
    } else if (!isRegistration && !(next > 0 && route[next - 1].code === code)) {
      outsideRoute = true
    }
  }

  const last = journey[journey.length - 1]
  const completed = doc.tray === 'completed'
  const stages = route.map((stage, index) => {
    const base = { label: stage.label, code: stage.code }
    const step = matched[index]
    if (step) return { ...base, state: 'done', detail: `Received at ${step.office_name || OFFICE_LABELS[stage.code] || stage.code}`, at: step.scanned_at, by: step.user_name }
    if (skipped[index]) return { ...base, state: 'skipped', detail: 'No receipt recorded here' }
    return { ...base, state: 'pending', detail: 'Not reached yet' }
  })

  if (!completed) {
    if (last.status === 'IN') {
      const index = matched.lastIndexOf(last)
      if (index >= 0) stages[index] = { ...stages[index], state: 'current', detail: `In the hands of ${last.office_name || OFFICE_LABELS[stages[index].code]}` }
    } else {
      const code = String(last.destination_office_code || '').toUpperCase()
      const target = stages.findIndex((stage, index) => stage.state === 'pending' && stage.code === code && index >= next)
      if (target >= 0) stages[target] = { ...stages[target], state: 'current', detail: `Sent, awaiting receipt at ${last.destination_office_name || OFFICE_LABELS[code] || code}` }
    }
  }

  const doneCount = stages.filter(stage => stage.state === 'done' || (stage.state === 'current' && completed)).length
  const startNote = startedElsewhere ? `This voucher started at ${firstIn.office_name || OFFICE_LABELS[startCode] || startCode}. Engineering is on the route only for construction projects.` : ''
  return { stages, doneCount, total: stages.length, outsideRoute, kind, startNote }
}
