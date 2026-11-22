import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { transformWithOxc } from 'vite'
import { documentTypesForOffice, OTHER_DOCUMENT_TYPE } from '../src/tracking.js'
import { folderTypeForRequest, requestsWaitingForFolder } from '../src/register-waiting.js'

const request = (over = {}) => ({ id: 1, request_code: 'REQ-2026-0001', status: 'approved', document_category: 'budget',
  purpose: 'Budget file', required_by: '2026-11-20', related_document_id: null, handler_office: { office_id: 3 }, ...over })

test('request categories map to the folder type the handler registers', () => {
  assert.equal(folderTypeForRequest({ document_category: 'budget' }), 'Approved Budget')
  assert.equal(folderTypeForRequest({ document_category: 'disbursement' }), 'Disbursement Voucher')
  assert.equal(folderTypeForRequest({ document_category: 'other' }), OTHER_DOCUMENT_TYPE)
  assert.equal(folderTypeForRequest({ document_category: 'general' }), OTHER_DOCUMENT_TYPE)
})

test('only accepted, unlinked requests handled by this office and registrable by it are listed', () => {
  const bud = documentTypesForOffice('BUD')
  const rows = [
    request({ id: 1, required_by: '2026-11-25' }),
    request({ id: 2, required_by: '2026-11-18' }),
    request({ id: 3, status: 'pending' }),
    request({ id: 4, related_document_id: 'DOC-2026-000009' }),
    request({ id: 5, handler_office: { office_id: 4 } }),
    request({ id: 6, document_category: 'disbursement' }), // BUD cannot register a DV
    request({ id: 7, required_by: null }),
  ]
  assert.deepEqual(requestsWaitingForFolder(rows, 3, bud).map((row) => row.id), [2, 1, 7])
  assert.deepEqual(requestsWaitingForFolder(undefined, 3, bud), [])
})

test('Treasury sees the accepted DV payment-release ticket but cannot register it for Accounting', () => {
  const tre = documentTypesForOffice('TRE')
  const acceptedDv = request({ id: 9, document_category: 'disbursement', handler_office: { office_id: 4 } })
  assert.deepEqual(requestsWaitingForFolder([acceptedDv], 5, tre), [])
})

async function page(waiting) {
  const source = await readFile(new URL('../src/pages/RegisterPage.jsx', import.meta.url), 'utf8')
  const slots = []
  let cursor = 0
  const context = {
    Date, Object, Number, String, Boolean, Math, Array,
    h: (type, props, ...children) => ({ type, props: { ...props, children } }),
    Fragment: 'Fragment',
    useState: initial => {
      const index = cursor++
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial
      if (slots[index] && slots[index].status === 'idle' && Array.isArray(slots[index].requests)) slots[index] = waiting
      return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value }]
    },
    useMemo: create => create(), useEffect() {},
    useSearchParams: () => [new URLSearchParams(), () => {}],
    useAuth: () => ({ user: { id: 1, role: 'staff', office_id: 3, office_code: 'BUD', office_name: 'Budget Office' }, smartflow: {} }),
    documentTypesForOffice, OTHER_DOCUMENT_TYPE, folderTypeForRequest, requestsWaitingForFolder,
    draftIsDirty: () => false, registrationDraftKey: () => 'k',
    useRegistrationDraft: () => ({ note: '', alert: false }),
    emptyInventory: () => ({ count_confirmed: false, items: [{ name: 'Main document', pages: '', required: true }] }),
  }
  for (const match of source.matchAll(/^import \{([^}]+)\} from /gm)) for (const name of match[1].split(',').map(value => value.trim())) if (!(name in context)) context[name] = name
  for (const match of source.matchAll(/^import (\w+) from /gm)) if (!(match[1] in context)) context[match[1]] = match[1]
  const local = source.replace(/^import .*\r?\n/gm, '').replace('export default function ', 'function ')
  const result = await transformWithOxc(`${local}\nglobalThis.Page=RegisterPage`, 'RegisterPage.jsx', { jsx: { runtime: 'classic', pragma: 'h', pragmaFrag: 'Fragment' } })
  vm.createContext(context)
  vm.runInContext(result.code, context)
  return context.Page()
}

function text(node) {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(text).join('')
  return text(node.props?.children)
}

test('Register lists accepted requests waiting for a folder with a link into the existing linked flow', async () => {
  const tree = await page({ status: 'ready', total: 1, requests: [request({ id: 12 })] })
  const out = text(tree)
  assert.match(out, /Accepted requests waiting for a folder/)
  assert.match(out, /REQ-2026-0001/)
  assert.match(out, /Approved Budget/)
  assert.match(out, /stays Accepted until it is closed/)
  assert.match(JSON.stringify(tree, (key, value) => (typeof value === 'function' ? undefined : value)), /\/register\?request_id=12/)
})

test('Register shows nothing extra when no accepted request is waiting, and says so honestly when the check fails', async () => {
  assert.doesNotMatch(text(await page({ status: 'ready', total: 0, requests: [] })), /waiting for a folder/)
  assert.match(text(await page({ status: 'error', total: 0, requests: [] })), /Could not check accepted requests/)
})

test('Register folder is offered after Accept only to handling-office staff with no folder linked', async () => {
  const { offerRegisterAfterAccept } = await import('../src/register-waiting.js')
  const request = { id: 7, document_category: 'budget', handler_office: { office_id: 2 }, related_document_id: null }
  const staff = { role: 'staff', office_id: 2 }
  const types = ['Disbursement Voucher', 'Approved Budget']
  assert.equal(offerRegisterAfterAccept(request, staff, types), true)
  assert.equal(offerRegisterAfterAccept(request, { ...staff, role: 'head' }, types), false)
  assert.equal(offerRegisterAfterAccept(request, { ...staff, role: 'admin' }, types), false)
  assert.equal(offerRegisterAfterAccept(request, { ...staff, office_id: 3 }, types), false)
  assert.equal(offerRegisterAfterAccept({ ...request, related_document_id: 'DOC-2026-000001' }, staff, types), false)
  assert.equal(offerRegisterAfterAccept(request, staff, ['Disbursement Voucher']), false)
  assert.equal(offerRegisterAfterAccept(null, staff, types), false)
})
