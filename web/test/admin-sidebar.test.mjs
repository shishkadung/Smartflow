import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { createServer } from 'vite'
import { roleTipFor } from '../src/help.js'

// Revision 2.0, step S8 (REVISION-TODO A5). The desktop sidebar keeps the layout approved on 17 October 2026, with the one change
// approved on 18 November 2026: Custody reports right below Dashboard; the QR monitor right after Alerts (it used to sit at the
// bottom, out of view on a laptop-height window for the 16-link Accounting Head sidebar); and Users, Offices, Thresholds and
// System as plain visible links after one divider, with no "Administration" heading and no dropdown. Folding these pages into a
// Settings page with tabs would replace that layout: change this test only when the project user chooses that.

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
const originalStorage = globalThis.localStorage
const originalFetch = globalThis.fetch
after(async () => {
  await server.close()
  if (originalStorage === undefined) delete globalThis.localStorage
  else globalThis.localStorage = originalStorage
  globalThis.fetch = originalFetch
})
const { AuthProvider } = await server.ssrLoadModule('/src/auth.jsx')
const { default: Layout } = await server.ssrLoadModule('/src/components/Layout.jsx')

const engineering = { office_id: 1, office_code: 'ENG', office_name: 'Engineering Office' }
const accounting = { office_id: 4, office_code: 'ACC', office_name: 'Accounting Office' }

function desktopNav(role, office = engineering) {
  const user = { id: 1, role, name: 'Sample user', username: 'sample.nav', ...office }
  const stored = new Map([['sf_token', 'synthetic-navigation-session'], ['sf_user', JSON.stringify(user)]])
  globalThis.localStorage = { getItem: key => stored.get(key) ?? null }
  globalThis.fetch = () => { throw new Error('Navigation rendering must not call the API') }
  const html = renderToStaticMarkup(React.createElement(AuthProvider, null, React.createElement(MemoryRouter, { initialEntries: ['/'] }, React.createElement(Layout))))
  const nav = html.match(/<nav class="nav nav--desktop"[^>]*>([\s\S]*?)<\/nav>/)?.[1] || ''
  const links = [...nav.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map(([, href, content]) => ({ href, label: content.replace(/<[^>]*>/g, '').trim() }))
  return { nav, links, user }
}

const administrators = [['administrator', 'admin', engineering], ['Accounting Head / Admin', 'admin', accounting]]
const administrationPages = [['/admin/users', 'Users'], ['/admin/offices', 'Offices'], ['/admin/thresholds', 'Thresholds'], ['/admin/system', 'System']]
const qrMonitor = '/admin/qr-monitor'

test('Custody reports sits immediately below Dashboard in both administrator sidebars', () => {
  for (const [label, role, office] of administrators) {
    const { links } = desktopNav(role, office)
    assert.deepEqual(links.slice(0, 2), [{ href: '/admin', label: 'Dashboard' }, { href: '/admin/reports', label: 'Custody reports' }], label)
  }
})

test('the QR monitor sits right after Alerts, above the Accounting office group and the divided block', () => {
  for (const [label, role, office] of administrators) {
    const { nav, links } = desktopNav(role, office)
    const hrefs = links.map(link => link.href)
    assert.equal(hrefs[hrefs.indexOf('/alerts') + 1], qrMonitor, `${label}: the link after Alerts`)
    assert.equal(links.find(link => link.href === qrMonitor)?.label, 'QR monitor', label)
    assert.equal(hrefs.filter(href => href === qrMonitor).length, 1, `${label}: it appears once`)
    assert.ok(nav.indexOf(`href="${qrMonitor}"`) < nav.indexOf('nav-administration'), `${label}: above the divided block`)
    if (nav.includes('nav-accounting-office')) assert.ok(nav.indexOf(`href="${qrMonitor}"`) < nav.indexOf('nav-accounting-office'), `${label}: above the Accounting office group`)
  }
})

test('Users, Offices, Thresholds and System are the last four links, plain and visible after one divider', () => {
  for (const [label, role, office] of administrators) {
    const { nav, links } = desktopNav(role, office)
    assert.deepEqual(links.slice(-4).map(link => [link.href, link.label]), administrationPages, label)
    const block = nav.match(/<div class="nav-administration">([\s\S]*?)<\/div>/)?.[1]
    assert.ok(block, `${label}: the four links share one divided block`)
    assert.deepEqual([...block.matchAll(/href="([^"]*)"/g)].map(match => match[1]), administrationPages.map(([href]) => href), label)
    assert.doesNotMatch(block, /qr-monitor/, `${label}: the QR monitor is no longer in the divided block`)
    assert.doesNotMatch(nav, /<details|<summary|aria-haspopup|aria-expanded/, `${label}: no dropdown or fold`)
    assert.doesNotMatch(nav, /Administration|Settings/, `${label}: no group heading`)
  }
})

test('the sidebars have as many links as before: 12 for the administrator, 16 for the Accounting Head', () => {
  assert.equal(desktopNav('admin', engineering).links.length, 12)
  assert.equal(desktopNav('admin', accounting).links.length, 16)
})

test('the web sidebar says Thresholds, not Alert time limits', () => {
  for (const [label, role, office] of administrators) {
    const labels = desktopNav(role, office).links.map(link => link.label)
    assert.ok(labels.includes('Thresholds'), label)
    assert.ok(!labels.includes('Alert time limits'), label)
  }
})

test('staff and heads never see the administration links, the QR monitor or Custody reports', () => {
  for (const role of ['staff', 'head']) {
    const hrefs = desktopNav(role).links.map(link => link.href)
    for (const [href] of [...administrationPages, [qrMonitor], ['/admin/reports']]) assert.ok(!hrefs.includes(href), `${role} must not see ${href}`)
  }
})

test('the Accounting Head tip puts the QR monitor with the pages for looking at every office, and the four divided links under administration', () => {
  const { links, user } = desktopNav('admin', accounting)
  const bullets = roleTipFor(user).bullets
  const oversight = bullets.find(bullet => bullet.includes('see every office'))
  const administration = bullets.find(bullet => /administration/i.test(bullet))
  assert.ok(oversight && administration)
  const labelOf = href => links.find(link => link.href === href).label
  assert.ok(oversight.includes(labelOf(qrMonitor)), 'the QR monitor is named with the pages for every office')
  assert.ok(!administration.includes(labelOf(qrMonitor)), 'the QR monitor is not named under administration')
  for (const [href] of administrationPages) assert.ok(administration.includes(labelOf(href)), `${labelOf(href)} is named under administration`)
})
