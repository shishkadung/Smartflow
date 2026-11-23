import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
after(() => server.close())
const { needsDelayReasonBeforeReceive, needsDelayReasonBeforeSend } = await server.ssrLoadModule('/src/components/DelayReason.jsx')

const base = { id: 'DOC-1', is_overdue: true, can_record_delay_reason: true, last_movement_id: 7, delay_reasons: [] }

test('an overdue folder asks for a reason before it is sent', () => {
  assert.equal(needsDelayReasonBeforeSend(base), true)
})
test('no question when the folder is on time, the user cannot record a reason, or details are missing', () => {
  assert.equal(needsDelayReasonBeforeSend({ ...base, is_overdue: false }), false)
  assert.equal(needsDelayReasonBeforeSend({ ...base, can_record_delay_reason: false }), false)
  assert.equal(needsDelayReasonBeforeSend({ ...base, can_record_delay_reason: undefined }), false)
  assert.equal(needsDelayReasonBeforeSend(null), false)
})
test('a reason already saved for this movement is not asked again, an older movement does not count', () => {
  assert.equal(needsDelayReasonBeforeSend({ ...base, delay_reasons: [{ id: 1, movement_id: 7 }] }), false)
  assert.equal(needsDelayReasonBeforeSend({ ...base, delay_reasons: [{ id: 1, movement_id: 3 }] }), true)
})

test('an overdue folder asks the receiving office for a reason before it is received, only when the server says so', () => {
  assert.equal(needsDelayReasonBeforeReceive({ ...base, delay_reason_needed_before_receive: true }), true)
  assert.equal(needsDelayReasonBeforeReceive({ ...base, delay_reason_needed_before_receive: false }), false)
  assert.equal(needsDelayReasonBeforeReceive({ ...base }), false)
  assert.equal(needsDelayReasonBeforeReceive(null), false)
})
