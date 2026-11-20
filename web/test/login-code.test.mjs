import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')

test('the client sends the challenge and code to the verify endpoint without a session token', () => {
  const api = read('../src/api.js')
  assert.match(api, /verifyLoginCode:[\s\S]*auth-login-verify\.php[\s\S]*auth: false[\s\S]*challenge_id: challengeId, code/)
})

test('login returns an mfa challenge instead of installing a session', () => {
  const auth = read('../src/auth.jsx')
  const start = auth.indexOf('const login = async')
  const end = auth.indexOf('const verifyLogin')
  const body = auth.slice(start, end)
  assert.match(body, /if \(data\.mfa_required\)/)
  assert.ok(body.indexOf('mfa_required') < body.indexOf('finishLogin'), 'challenge is handled before a token is stored')
  assert.match(body, /challengeId: data\.challenge_id/)
})

test('the code step accepts six digits only and offers a way back', () => {
  const page = read('../src/pages/LoginPage.jsx')
  assert.match(page, /replace\(\/\\D\/g, ''\)\.slice\(0, 6\)/)
  assert.match(page, /code\.length !== 6/)
  assert.match(page, /Back to sign in/)
  assert.match(page, /autoComplete="one-time-code"/)
})
