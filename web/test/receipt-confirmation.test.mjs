import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { transformWithOxc } from 'vite'
import { recordConfirmedReceipt } from '../src/custody-actions.js'

// Revision 2.0, step S6. The receipt dialog is the one confirmation of a Receive: the clerk counts the pages, reads the
// statement above the button and presses it once. There is no tick box to find first and no disabled button to explain.
// These tests run the actual useFolderReceipt hook with synthetic folders; a real browser and screen reader are separate.

async function receiptHook() {
  const source = await readFile(new URL('../src/components/FolderContents.jsx', import.meta.url), 'utf8')
  const slots = []
  let cursor = 0
  const context = {
    h: (type, props, ...children) => ({ type, props: { ...props, children } }), Fragment: 'Fragment', Modal: 'Modal',
    useState: initial => {
      const at = cursor++
      if (!(at in slots)) slots[at] = typeof initial === 'function' ? initial() : initial
      return [slots[at], value => { slots[at] = typeof value === 'function' ? value(slots[at]) : value }]
    },
    useRef: initial => {
      const at = cursor++
      if (!(at in slots)) slots[at] = { current: initial }
      return slots[at]
    },
    useEffect: () => { cursor++ },
  }
  const local = source.replace(/^import .*\r?\n/gm, '').replace(/^export (function|const) /gm, '$1 ')
  const transformed = await transformWithOxc(`${local}\nglobalThis.useFolderReceipt = useFolderReceipt`, 'FolderContents.jsx', { jsx: { runtime: 'classic', pragma: 'h', pragmaFrag: 'Fragment' } })
  vm.createContext(context)
  vm.runInContext(transformed.code, context)
  return { render() { cursor = 0; return context.useFolderReceipt() } }
}

const children = node => [node?.props?.children].flat(Infinity)
function find(node, predicate, found = []) {
  if (!node || typeof node !== 'object') return found
  if (predicate(node)) found.push(node)
  for (const child of children(node)) find(child, predicate, found)
  return found
}
function text(node) {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node !== 'object') return String(node)
  return children(node).map(text).join('')
}
// The module runs in its own realm, so compare plain data rather than objects with another prototype.
const plain = value => JSON.parse(JSON.stringify(value))
const submitEvent = { preventDefault() {} }

const counted = {
  id: 'DOC-2026-000001',
  folder_inventory: { total_pages: 5, items: [{ id: 'main', name: 'Main document', pages: 2, required: true }, { id: 'invoice', name: 'Invoice', pages: 3, required: true }] },
}

async function openReceipt(document = counted) {
  const hook = await receiptHook()
  const outcome = hook.render().requestReceipt(document)
  const state = { settled: false, value: undefined }
  outcome.then(value => { state.settled = true; state.value = value })
  const view = () => hook.render().receiptDialog
  const countInputs = () => find(view(), node => node.type === 'input' && node.props.type === 'number')
  const enter = (index, value) => countInputs()[index].props.onChange({ target: { value } })
  const press = () => find(view(), node => node.type === 'form')[0].props.onSubmit(submitEvent)
  const button = () => find(view(), node => node.type === 'button' && node.props.type === 'submit')[0]
  const pending = async () => { await new Promise(resolve => setImmediate(resolve)); return !state.settled }
  const alertText = () => text(find(view(), node => node.props?.role === 'alert')[0])
  return { view, enter, press, button, outcome, pending, alertText, state }
}

test('the receipt dialog has no tick box: one statement and one button that is never disabled', async () => {
  const receipt = await openReceipt()
  const dialog = receipt.view()
  assert.equal(dialog.props.open, true)
  assert.equal(find(dialog, node => node.type === 'input' && node.props.type === 'checkbox').length, 0)
  assert.match(text(find(dialog, node => node.props?.className === 'receipt-statement')[0]),
    /By pressing the button below, you confirm that you physically received this folder and checked its reference and contents\./)
  assert.equal(text(receipt.button()), 'Confirm receipt')
  assert.notEqual(receipt.button().props.disabled, true)
})

test('pressing the button with the actual counts records one confirmed receipt with those counts', async () => {
  const receipt = await openReceipt()
  receipt.enter(0, '2')
  receipt.enter(1, '3')
  assert.equal(text(receipt.button()), 'Confirm receipt')
  receipt.press()
  assert.deepEqual(plain(await receipt.outcome), { confirmed: true, items: [{ id: 'main', pages: 2 }, { id: 'invoice', pages: 3 }], reason: '' })
  assert.equal(receipt.view().props.open, false)
})

test('the one button does not skip the count: blank or invalid counts are refused and nothing is confirmed', async () => {
  const receipt = await openReceipt()
  receipt.press()
  assert.match(receipt.alertText(), /Enter actual whole page counts/)
  receipt.enter(0, '2')
  receipt.enter(1, '1000')
  receipt.press()
  assert.match(receipt.alertText(), /Enter actual whole page counts/)
  assert.equal(await receipt.pending(), true)
  assert.equal(receipt.view().props.open, true)
})

test('a count that differs changes the button label and still needs details before it confirms', async () => {
  const receipt = await openReceipt()
  receipt.enter(0, '2')
  receipt.enter(1, '1')
  assert.equal(text(receipt.button()), 'Receive incomplete folder')
  receipt.press()
  assert.match(receipt.alertText(), /Describe the discrepancy in at least 5 characters/)
  assert.equal(await receipt.pending(), true)
  find(receipt.view(), node => node.type === 'textarea')[0].props.onChange({ target: { value: 'Two invoice pages did not arrive' } })
  receipt.press()
  assert.deepEqual(plain(await receipt.outcome), { confirmed: true, items: [{ id: 'main', pages: 2 }, { id: 'invoice', pages: 1 }], reason: 'Two invoice pages did not arrive' })
})

test('extra pages are a discrepancy too, with their own button label', async () => {
  const receipt = await openReceipt()
  receipt.enter(0, '3')
  receipt.enter(1, '3')
  assert.equal(text(receipt.button()), 'Receive with discrepancy')
})

test('an older folder with no recorded contents is confirmed with one press', async () => {
  const receipt = await openReceipt({ id: 'DOC-2026-000002' })
  assert.equal(find(receipt.view(), node => node.type === 'input').length, 0)
  assert.equal(text(find(receipt.view(), node => node.props?.className === 'receipt-statement')[0]).includes('physically received this folder'), true)
  receipt.press()
  assert.deepEqual(plain(await receipt.outcome), { confirmed: true, items: [], reason: '' })
})

test('cancelling confirms nothing', async () => {
  const receipt = await openReceipt()
  receipt.enter(0, '2')
  receipt.enter(1, '3')
  find(receipt.view(), node => node.type === 'button' && text(node) === 'Cancel')[0].props.onClick()
  assert.equal(await receipt.outcome, null)
  assert.equal(receipt.view().props.open, false)
})

test('the confirmed result still reaches the server as receipt_confirmed with the counted contents', async () => {
  const sent = []
  const result = await recordConfirmedReceipt(counted, async () => ({ confirmed: true, items: [{ id: 'main', pages: 2 }], reason: '' }), async body => { sent.push(body); return { ok: true } }, { document_id: counted.id, status: 'IN', expected_movement_id: 4 })
  assert.deepEqual(result, { ok: true })
  assert.equal(sent.length, 1)
  assert.equal(sent[0].receipt_confirmed, true)
  assert.deepEqual(sent[0].contents_receipt, { confirmed: true, items: [{ id: 'main', pages: 2 }], reason: '' })
  assert.equal(sent[0].expected_movement_id, 4)
  const refused = []
  assert.equal(await recordConfirmedReceipt(counted, async () => null, async body => { refused.push(body) }, { status: 'IN' }), null)
  assert.deepEqual(refused, [])
})

test('Register keeps its own holder-office tick box; only the Receive dialog lost one', async () => {
  const source = await readFile(new URL('../src/components/FolderContents.jsx', import.meta.url), 'utf8')
  assert.match(source, /I physically hold this folder and counted its contents\./)
  assert.match(source, /Confirm you hold this folder and counted its contents\./)
  assert.doesNotMatch(source, /Confirm physical receipt first\./)
  assert.doesNotMatch(source, /I physically received this folder/)
})
