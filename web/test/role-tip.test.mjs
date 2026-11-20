import { after, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { hasSeenRoleTip, markRoleTipSeen, resetRoleTip, roleTipFor } from '../src/help.js'

// Revision 2.0, step S8 (REVISION-TODO A8). The first-login tip stays: it opens once for an account, its dialog says where to
// open it again, and a browser that cannot remember (private window, blocked storage) never shows it at all.

const base = { id: 1, name: 'Sample user', username: 'sample.tip', office_id: 1, office_code: 'ENG', office_name: 'Engineering Office' }
const users = {
  staff: { ...base, role: 'staff' },
  head: { ...base, role: 'head' },
  admin: { ...base, role: 'admin' },
  'accounting admin': { ...base, role: 'admin', office_id: 4, office_code: 'ACC', office_name: 'Accounting Office' },
}

const originalStorage = globalThis.localStorage
after(() => {
  if (originalStorage === undefined) delete globalThis.localStorage
  else globalThis.localStorage = originalStorage
})
let store
beforeEach(() => {
  store = new Map()
  globalThis.localStorage = {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => { store.set(key, String(value)) },
    removeItem: key => { store.delete(key) },
  }
})

test('every role gets a short tip with a plain title and no second copy of where to open it again', () => {
  for (const [label, user] of Object.entries(users)) {
    const tip = roleTipFor(user)
    assert.match(tip.title, /^Your account: /, label)
    assert.ok(tip.purpose.length > 20, `${label} purpose`)
    assert.ok(tip.bullets.length >= 2 && tip.bullets.length <= 4, `${label} has ${tip.bullets.length} bullets`)
    for (const bullet of tip.bullets) assert.match(bullet, /\.$/, `${label}: ${bullet}`)
    assert.doesNotMatch(tip.bullets.join(' '), /reopen/i, `${label}: the dialog footnote already says it`)
  }
})

test('the first-login dialog says once where to open the tips again, and closing it marks them seen', async () => {
  const source = await readFile(new URL('../src/components/Help.jsx', import.meta.url), 'utf8')
  assert.equal(source.match(/You can reopen this from Account &amp; security\./g)?.length, 1)
  assert.match(source, /function close\(\) \{\s*if \(user\?\.username\) markRoleTipSeen\(user\.username\)/)
  assert.match(source, /<strong>Show getting-started tips<\/strong>/)
})

test('the tip is new for an account, seen after it is closed, and again new after Show getting-started tips', () => {
  assert.equal(hasSeenRoleTip('sample.tip'), false)
  markRoleTipSeen('sample.tip')
  assert.equal(hasSeenRoleTip('sample.tip'), true)
  assert.equal(hasSeenRoleTip('sample.other'), false, 'another account still sees it once')
  resetRoleTip('sample.tip')
  assert.equal(hasSeenRoleTip('sample.tip'), false)
})

test('the account name is matched without regard to capitals or spaces', () => {
  markRoleTipSeen('  Sample.Tip ')
  assert.equal(hasSeenRoleTip('sample.tip'), true)
  assert.equal(hasSeenRoleTip('SAMPLE.TIP'), true)
})

test('when the browser cannot remember, the tip is not shown and nothing throws', () => {
  const blocked = () => { throw new Error('storage blocked') }
  globalThis.localStorage = { getItem: blocked, setItem: blocked, removeItem: blocked }
  assert.equal(hasSeenRoleTip('sample.tip'), true)
  assert.doesNotThrow(() => markRoleTipSeen('sample.tip'))
  assert.doesNotThrow(() => resetRoleTip('sample.tip'))
})
