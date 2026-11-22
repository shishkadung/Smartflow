import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { createServer } from 'vite'

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
after(() => server.close())
const { default: AccountingOfficeSwitch } = await server.ssrLoadModule('/src/components/AccountingOfficeSwitch.jsx')
const render = view => renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(AccountingOfficeSwitch, { view })))

test('the Office queue and Office analytics pages share a Queue / Analytics switch', () => {
  for (const view of ['queue', 'analytics']) {
    const html = render(view)
    assert.ok(html.includes('aria-label="Office view"'))
    assert.ok(html.includes('>Queue<') && html.includes('>Analytics<'))
  }
  assert.match(render('analytics'), /is-active[^>]*>Analytics</)
  assert.match(render('queue'), /is-active[^>]*>Queue</)
})
