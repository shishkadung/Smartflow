// The folder trail on the History page puts each day under one date heading, so a row only needs its time of day.

/** "2026-10-01 09:05:00" -> the day, the clock and a machine-readable value; anything unreadable is kept as written. */
export function splitWhen(raw) {
  const text = String(raw ?? '').trim()
  const date = text ? new Date(text.replace(' ', 'T')) : null
  if (!date || Number.isNaN(date.getTime())) return { key: '', day: 'Date not recorded', clock: text, iso: '' }
  const pad = (value) => String(value).padStart(2, '0')
  return {
    key: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    day: date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }),
    clock: date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }),
    iso: text.replace(' ', 'T'),
  }
}

/**
 * Registering a folder also receives it at the office that holds it: one act by one person at one moment, so the
 * system records a "Registered" step and a first "Received" step together. They read as one step, "Registered and
 * received". Only that exact pair is joined: neighbours in the trail, the same office, the same person and the same
 * displayed minute. Anything else (a request made in between, a different clerk, a later minute) keeps both steps, so
 * nothing the page shows today is hidden. Steps before the registration, such as a request made earlier, stay where
 * they are. The joined step keeps the receipt's note and counts.
 */
export function joinRegistration(events) {
  const at = events.findIndex((event) => event.kind === 'registered')
  const first = events[at]
  const second = events[at + 1]
  if (at < 0 || second?.kind !== 'in') return events
  if (!first.office || first.office !== second.office || !first.name || first.name !== second.name) return events
  const registered = splitWhen(first.at)
  const received = splitWhen(second.at)
  if (!registered.key || registered.key !== received.key || registered.clock !== received.clock) return events
  return [
    ...events.slice(0, at),
    {
      ...second,
      key: first.key,
      at: first.at,
      kind: 'registered',
      title: `Registered and received at ${first.office}`,
      avatar: first.avatar || second.avatar,
    },
    ...events.slice(at + 2),
  ]
}

/** Events are already in time order; neighbours on the same day share one heading. A day is never split or reordered. */
export function groupByDay(events) {
  const days = []
  for (const event of events) {
    const when = splitWhen(event.at)
    let day = days[days.length - 1]
    if (!day || day.key !== when.key) {
      day = { key: when.key, label: when.day, events: [] }
      days.push(day)
    }
    day.events.push({ ...event, when })
  }
  return days
}

/**
 * The offices a folder has been through, in order, for the short route line above the trail. A stop is an office that
 * received the folder (registering counts, because it also receives it); neighbours at the same office are one stop.
 * The last stop is "here" when the folder was last received, or the office it was sent to is added as "on the way" when
 * the last recorded step is a send nobody has received yet. Fewer than two stops say nothing the summary does not.
 */
export function routeStops(document, movements) {
  const stops = []
  const add = (office, state) => {
    const name = String(office || '').trim()
    if (!name) return
    if (stops.length && stops[stops.length - 1].office === name && state !== 'way') return
    stops.push({ office: name, state })
  }
  add(document?.registered_by?.office_name, 'past')
  let last = null
  for (const movement of movements || []) {
    const status = String(movement?.status || '').toUpperCase()
    if (status === 'IN') add(movement.office_name, 'past')
    if (status === 'IN' || status === 'OUT') last = movement
  }
  if (!stops.length) return []
  const sentLast = last && String(last.status || '').toUpperCase() === 'OUT' && String(last.destination_office_name || '').trim()
  if (sentLast) add(last.destination_office_name, 'way')
  else stops[stops.length - 1].state = 'here'
  return stops.length >= 2 ? stops : []
}
