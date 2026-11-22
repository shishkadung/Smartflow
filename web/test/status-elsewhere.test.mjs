import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
after(() => server.close())
const { DocumentStatus } = await server.ssrLoadModule('/src/components/DocumentSummary.jsx')
const html = (document) => renderToStaticMarkup(React.createElement(DocumentStatus, { document }))

test('a folder held by another office says which office, not "In office"', () => {
  const text = html({ current_status: 'IN', tray: 'elsewhere', current_office_name: 'Budget Office' })
  assert.match(text, /At Budget Office/)
  assert.doesNotMatch(text, /In office/)
})

test('a folder at the viewer\'s own office still says "In office"', () => {
  assert.match(html({ current_status: 'IN', tray: 'in_office', current_office_name: 'Budget Office' }), /In office/)
  assert.match(html({ current_status: 'IN', tray: 'elsewhere' }), /In office/)
})
