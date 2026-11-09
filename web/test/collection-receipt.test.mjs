import { test } from 'node:test'
import assert from 'node:assert/strict'
import { documentTypesForOffice, OTHER_DOCUMENT_TYPE } from '../src/tracking.js'

test('Treasury can register a Collection Receipt; other offices cannot', () => {
  assert.deepEqual(documentTypesForOffice('TRE'), ['Disbursement Voucher', 'Collection Receipt', OTHER_DOCUMENT_TYPE])
  for (const office of ['ENG', 'HR', 'BUD', 'ACC', 'MAY']) {
    assert.ok(!documentTypesForOffice(office).includes('Collection Receipt'), `${office} must not offer Collection Receipt`)
  }
})

test('existing office document types are unchanged', () => {
  assert.deepEqual(documentTypesForOffice('ACC'), ['Disbursement Voucher', 'Approved Budget', OTHER_DOCUMENT_TYPE])
  assert.deepEqual(documentTypesForOffice('BUD'), ['Approved Budget', OTHER_DOCUMENT_TYPE])
  assert.deepEqual(documentTypesForOffice('ENG'), ['Disbursement Voucher', OTHER_DOCUMENT_TYPE])
})
