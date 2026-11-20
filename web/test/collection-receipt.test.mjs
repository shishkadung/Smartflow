import { test } from 'node:test'
import assert from 'node:assert/strict'
import { documentTypesForOffice, OTHER_DOCUMENT_TYPE } from '../src/tracking.js'

test('Treasury can register a Collection Receipt; other offices cannot', () => {
  assert.deepEqual(documentTypesForOffice('TRE'), ['Disbursement Voucher', 'Collection Receipt', OTHER_DOCUMENT_TYPE])
  for (const office of ['ENG', 'HR', 'BUD', 'ACC', 'MAY']) {
    assert.ok(!documentTypesForOffice(office).includes('Collection Receipt'), `${office} must not offer Collection Receipt`)
  }
})

test('only Budget registers an Approved Budget; Accounting receives it', () => {
  assert.deepEqual(documentTypesForOffice('ACC'), ['Disbursement Voucher', OTHER_DOCUMENT_TYPE])
  for (const office of ['ENG', 'HR', 'ACC', 'TRE', 'MAY']) {
    assert.ok(!documentTypesForOffice(office).includes('Approved Budget'), `${office} must not offer Approved Budget`)
  }
  assert.deepEqual(documentTypesForOffice('BUD'), ['Approved Budget', OTHER_DOCUMENT_TYPE])
  assert.deepEqual(documentTypesForOffice('ENG'), ['Disbursement Voucher', OTHER_DOCUMENT_TYPE])
})
