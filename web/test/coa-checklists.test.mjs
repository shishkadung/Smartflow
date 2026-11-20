import { test } from 'node:test'
import assert from 'node:assert/strict'
import { COA_DV_TEMPLATES } from '../src/coa-checklists.js'
import { CHECKLIST_NAME_MAX, MAX_ATTACHMENTS, inventoryFromChecklist, readChecklistAttachments } from '../src/folder-checklists.js'

test('every COA draft fits the checklist limits and can be published as is', () => {
  for (const template of COA_DV_TEMPLATES) {
    assert.ok(template.items.length >= 1 && template.items.length <= MAX_ATTACHMENTS, template.id)
    const inventory = inventoryFromChecklist({ items: template.items })
    assert.equal(inventory.items[0].name, 'Main document')
    assert.ok(inventory.items.every(item => item.pages === ''), 'page counts stay blank')
    assert.equal(inventory.count_confirmed, false)
    const result = readChecklistAttachments(inventory)
    assert.equal(result.error, undefined, template.id)
    assert.ok(template.items.every(item => item.name.length <= CHECKLIST_NAME_MAX))
  }
})

test("the Accountant's services, infrastructure and others lists follow their answers", () => {
  const byId = Object.fromEntries(COA_DV_TEMPLATES.map(template => [template.id, template]))
  assert.equal(byId['accountant-services'].items.length, 5)
  assert.equal(byId['accountant-infrastructure'].items.length, 11)
  assert.ok(byId['accountant-infrastructure'].items.some(item => item.name === 'Surety bond'))
  assert.deepEqual(byId['accountant-others'].items.map(item => item.name), ['Statement of Account', 'Travel Order', 'Itinerary of Travel'])
  assert.ok(!COA_DV_TEMPLATES.some(template => template.id === 'goods'), 'the 2023-004 draft (suspended by Circular 2024-004) is gone')
})

test('the two Circular 2012-001 drafts follow the Accountant lists and keep project-dependent papers optional', () => {
  const ids = COA_DV_TEMPLATES.map(template => template.id)
  assert.deepEqual(ids.slice(-2), ['coa-2012-goods', 'coa-2012-final-payment'])
  assert.ok(ids.slice(0, 4).every(id => id.startsWith('accountant-')), 'the Accountant lists stay first')
  const byId = Object.fromEntries(COA_DV_TEMPLATES.map(template => [template.id, template]))
  const required = template => template.items.filter(item => item.required).map(item => item.name)
  const optional = template => template.items.filter(item => !item.required).map(item => item.name)

  const goods = byId['coa-2012-goods']
  assert.deepEqual(required(goods), ['Request for purchase, duly approved', 'Purchase Order, Letter Order or Contract, accepted by the supplier', "Supplier's delivery invoice, signed and showing receipt", 'Inspection and Acceptance Report'])
  assert.deepEqual(optional(goods), ['Property Acknowledgment Receipt (equipment only)', 'Warranty security (when the mode of procurement requires it)'])

  const final = byId['coa-2012-final-payment']
  const progress = byId['accountant-infrastructure']
  assert.deepEqual(final.items.slice(0, progress.items.length), progress.items, 'the final-payment list starts with the Accountant’s eleven papers')
  assert.deepEqual(final.items.slice(progress.items.length).map(item => [item.name, item.required]), [
    ['As-built plans', true],
    ['Clearance that sand and gravel fees were paid', false],
    ['Turn-over documents for the project and its facilities', false],
  ])
  assert.equal(progress.items.length, 11, 'the Accountant’s list itself is not changed')
})

test("the Accountant's own minimum list comes first and has the five papers they named", () => {
  assert.equal(COA_DV_TEMPLATES[0].id, 'accountant-minimum')
  assert.deepEqual(COA_DV_TEMPLATES[0].items.map(item => item.name), ['Purchase Request (PR)', 'Request for Quotation (RFQ)', 'BAC Resolution', 'Purchase Order (PO)', 'Acceptance and Inspection Report'])
})
