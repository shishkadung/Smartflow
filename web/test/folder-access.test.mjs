import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { loadDocumentDetail } from '../src/document-detail.js'
import { isRestrictedFolder } from '../src/folder-access.js'

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
after(() => server.close())
const { default: DocumentSummary } = await server.ssrLoadModule('/src/components/DocumentSummary.jsx')
const base = { id: 'DOC-2026-000001', title: 'Sample folder', tray: 'elsewhere', current_status: 'IN', current_office_name: 'Budget Office', type: null }
const html = (extra) => renderToStaticMarkup(React.createElement(DocumentSummary, { document: { ...base, ...extra } }))

test('only a level other than full is treated as restricted, so older server answers keep working', () => {
  assert.equal(isRestrictedFolder({ access_level: 'limited' }), true)
  assert.equal(isRestrictedFolder({ access_level: 'related' }), true)
  assert.equal(isRestrictedFolder({ access_level: 'full' }), false)
  assert.equal(isRestrictedFolder({}), false)
})

test('a limited folder shows title, location and a plain note, with no empty detail list', () => {
  const text = html({ access_level: 'limited' })
  assert.match(text, /Sample folder/)
  assert.match(text, /At Budget Office/)
  assert.match(text, /belongs to another office/)
  assert.doesNotMatch(text, /Folder details|Reference|Origin/)
  assert.match(html({ access_level: 'related' }), /linked to a request/)
  assert.match(html({ access_level: 'full', type: 'Others: Sample' }), /Folder details/)
})

test('history is never requested for a restricted folder', async () => {
  const result = await loadDocumentDetail(base.id, false, {
    officeDocuments: async () => { throw Object.assign(new Error('Outside tray'), { status: 404 }) },
    documentShow: async () => ({ document: { ...base, access_level: 'limited' } }),
    documentMovements: async () => { assert.fail('Must not ask for refused history') },
  })
  assert.equal(result.read_only, true)
  assert.deepEqual(result.document.journey, [])
})
