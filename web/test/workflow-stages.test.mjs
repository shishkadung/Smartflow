import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { routeKindForType, workflowStages } from '../src/workflow-stages.js'

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
after(() => server.close())
const { WorkflowStages } = await server.ssrLoadModule('/src/components/DocumentJourney.jsx')

const step = (id, status, code, extra = {}) => ({ id, status, office_code: code, office_name: `${code} Office`, scanned_at: `2026-11-1${id} 09:00:00`, user_name: 'Staff', ...extra })
const dv = journey => ({ type: 'Disbursement Voucher', tray: 'in_office', journey })
const states = view => view.stages.map(stage => stage.state)

test('route kinds follow the same names as the API; named Others has none', () => {
  assert.equal(routeKindForType('Disbursement Voucher'), 'dv')
  assert.equal(routeKindForType('Approved Budget'), 'budget')
  assert.equal(routeKindForType('Collection Receipt'), 'collection')
  assert.equal(routeKindForType('Others: Disbursement memo'), null)
  assert.equal(routeKindForType('Others'), null)
  assert.equal(workflowStages({ type: 'Others', journey: [step(1, 'IN', 'ENG')] }), null)
  assert.equal(workflowStages({ type: 'Disbursement Voucher', journey: [] }), null)
})

test('a DV at Accounting shows earlier stages done, Accounting now, the rest not yet', () => {
  const view = workflowStages(dv([step(1, 'IN', 'ENG'), step(2, 'OUT', 'ENG', { destination_office_code: 'BUD' }), step(3, 'IN', 'BUD'), step(4, 'OUT', 'BUD', { destination_office_code: 'ACC' }), step(5, 'IN', 'ACC')]))
  assert.deepEqual(states(view), ['done', 'done', 'current', 'pending', 'pending', 'pending'])
  assert.equal(view.doneCount, 2)
  assert.equal(view.outsideRoute, false)
})

test('a folder sent but not received marks the destination stage as awaiting receipt', () => {
  const view = workflowStages(dv([step(1, 'IN', 'ENG'), step(2, 'OUT', 'ENG', { destination_office_code: 'BUD', destination_office_name: 'Budget Office' })]))
  assert.deepEqual(states(view), ['done', 'current', 'pending', 'pending', 'pending', 'pending'])
  assert.match(view.stages[1].detail, /awaiting receipt at Budget Office/)
})

test('a skipped office is not recorded rather than treated as an error', () => {
  const view = workflowStages(dv([step(1, 'IN', 'ENG'), step(2, 'OUT', 'ENG', { destination_office_code: 'ACC' }), step(3, 'IN', 'ACC')]))
  assert.deepEqual(states(view), ['done', 'skipped', 'current', 'pending', 'pending', 'pending'])
})

test('Treasury appears twice: processing before the Mayor, release after', () => {
  const journey = [step(1, 'IN', 'ENG'), step(2, 'IN', 'BUD'), step(3, 'IN', 'ACC'), step(4, 'IN', 'TRE'), step(5, 'IN', 'MAY'), step(6, 'IN', 'TRE')]
  const view = workflowStages({ type: 'Disbursement Voucher', tray: 'completed', journey })
  assert.deepEqual(states(view), ['done', 'done', 'done', 'done', 'done', 'done'])
  assert.equal(view.doneCount, 6)
})

test('an office outside the route is mentioned, not hidden; the registering office is not', () => {
  const view = workflowStages(dv([step(1, 'IN', 'ENG'), step(2, 'IN', 'HR')]))
  assert.equal(view.outsideRoute, true)
  const budget = workflowStages({ type: 'Approved Budget', tray: 'in_office', journey: [step(1, 'IN', 'ENG'), step(2, 'IN', 'BUD')] })
  assert.equal(budget.outsideRoute, false, 'a first receipt at the registering office is not a detour')
  assert.deepEqual(budget.stages.map(stage => stage.state), ['current', 'pending'])
})

test('a DV that starts at the end-user office has no Engineering stage', () => {
  const view = workflowStages(dv([step(1, 'IN', 'MPDC'), step(2, 'OUT', 'MPDC', { destination_office_code: 'BUD' }), step(3, 'IN', 'BUD')]))
  assert.deepEqual(view.stages.map(stage => stage.code), ['BUD', 'ACC', 'TRE', 'MAY', 'TRE'])
  assert.deepEqual(states(view), ['current', 'pending', 'pending', 'pending', 'pending'])
  assert.equal(view.total, 5)
  assert.equal(view.outsideRoute, false)
  assert.match(view.startNote, /started at MPDC Office.*construction projects/)
  const html = renderToStaticMarkup(React.createElement(WorkflowStages, { document: dv([step(1, 'IN', 'MPDC'), step(2, 'IN', 'BUD')]) }))
  assert.match(html, /started at MPDC Office/)
  assert.doesNotMatch(html, /Engineering prepares/)
})

test('a DV that starts at Engineering keeps all six stages and no note', () => {
  const view = workflowStages(dv([step(1, 'IN', 'ENG')]))
  assert.equal(view.total, 6)
  assert.equal(view.startNote, '')
})

test('the Approved Budget says offices handle it at the same time, with no fixed order', () => {
  const doc = { type: 'Approved Budget', tray: 'in_office', journey: [step(1, 'IN', 'BUD'), step(2, 'IN', 'TRE')] }
  const view = workflowStages(doc)
  assert.equal(view.kind, 'budget')
  assert.equal(view.outsideRoute, true, 'the data is kept; only the wording changes')
  const html = renderToStaticMarkup(React.createElement(WorkflowStages, { document: doc }))
  assert.match(html, /no fixed order/)
  assert.match(html, /also received at other offices/)
  assert.doesNotMatch(html, /outside the usual route/)
})

test('the stage list uses text marks and states the route is only a guide', () => {
  const html = renderToStaticMarkup(React.createElement(WorkflowStages, { document: dv([step(1, 'IN', 'ENG'), step(2, 'IN', 'BUD')]) }))
  assert.match(html, /1 of 6 stages done/)
  assert.match(html, /✓ Done/)
  assert.match(html, /● Now/)
  assert.match(html, /○ Not yet/)
  assert.match(html, /route is a guide/)
  assert.equal(renderToStaticMarkup(React.createElement(WorkflowStages, { document: { type: 'Others', journey: [step(1, 'IN', 'ENG')] } })), '')
})
