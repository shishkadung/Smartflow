import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { createServer } from 'vite'
import { HELP_PAGES, roleTipFor } from '../src/help.js'

// Revision 2.0, step S8 (REVISION-TODO A5). The desktop sidebar keeps the layout approved on 17 October 2026, with the two changes
// approved since: Custody reports right below Dashboard; the QR monitor right after Alerts (18 November 2026: it used to sit at
// the bottom, out of view on a laptop-height window for the Accounting Head sidebar); and Users, Offices and System as plain
// visible links after one divider, with no "Administration" heading and no dropdown. Thresholds has no link of its own since
// 20 November 2026: the Offices page only lists each office's limits and opens Thresholds, so Offices stays highlighted there.
// Folding these pages into a Settings page with tabs would replace that layout: change this test only when the project user
// chooses that.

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

function desktopNav(role, office = engineering, path = '/') {
  const user = { id: 1, role, name: 'Sample user', username: 'sample.nav', ...office }
  const stored = new Map([['sf_token', 'synthetic-navigation-session'], ['sf_user', JSON.stringify(user)]])
  globalThis.localStorage = { getItem: key => stored.get(key) ?? null }
  globalThis.fetch = () => { throw new Error('Navigation rendering must not call the API') }
  const html = renderToStaticMarkup(React.createElement(AuthProvider, null, React.createElement(MemoryRouter, { initialEntries: [path] }, React.createElement(Layout))))
  const nav = html.match(/<nav class="nav nav--desktop"[^>]*>([\s\S]*?)<\/nav>/)?.[1] || ''
  const links = [...nav.matchAll(/<a\b([^>]*)href="([^"]*)"([^>]*)>([\s\S]*?)<\/a>/g)].map(([, before, href, after, content]) => ({
    href,
    label: content.replace(/<[^>]*>/g, '').trim(),
    active: /class="[^"]*\bactive\b/.test(before + after),
    current: (before + after).match(/aria-current="([^"]*)"/)?.[1],
  }))
  return { nav, links, user }
}
const hrefAndLabel = ({ href, label }) => ({ href, label })

const administrators = [['administrator', 'admin', engineering], ['Accounting Head / Admin', 'admin', accounting]]
const administrationPages = [['/admin/users', 'Users'], ['/admin/offices', 'Offices'], ['/admin/system', 'System']]
const thresholds = '/admin/thresholds'
const qrMonitor = '/admin/qr-monitor'

test('Custody reports sits immediately below Dashboard in both administrator sidebars', () => {
  for (const [label, role, office] of administrators) {
    const { links } = desktopNav(role, office)
    assert.deepEqual(links.slice(0, 2).map(hrefAndLabel), [{ href: '/admin', label: 'Dashboard' }, { href: '/admin/reports', label: 'Custody reports' }], label)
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

test('Users, Offices and System are the last three links, plain and visible after one divider', () => {
  for (const [label, role, office] of administrators) {
    const { nav, links } = desktopNav(role, office)
    assert.deepEqual(links.slice(-3).map(link => [link.href, link.label]), administrationPages, label)
    const block = nav.match(/<div class="nav-administration">([\s\S]*?)<\/div>/)?.[1]
    assert.ok(block, `${label}: the three links share one divided block`)
    assert.deepEqual([...block.matchAll(/href="([^"]*)"/g)].map(match => match[1]), administrationPages.map(([href]) => href), label)
    assert.doesNotMatch(block, /qr-monitor/, `${label}: the QR monitor is no longer in the divided block`)
    assert.doesNotMatch(nav, /<details|<summary|aria-haspopup|aria-expanded/, `${label}: no dropdown or fold`)
    assert.doesNotMatch(nav, /Administration|Settings/, `${label}: no group heading`)
  }
})

// 22 November 2026: Documents and Office documents were one page with two links, so the Accounting Head's Documents has an All offices / Accounting Office switch instead.
test('the sidebars have 11 links for the administrator and 13 for the Accounting Head', () => {
  assert.equal(desktopNav('admin', engineering).links.length, 11)
  assert.equal(desktopNav('admin', accounting).links.length, 13)
})

test('Documents is one link for the Accounting Head, with no Office documents link, and it stays highlighted in both views', () => {
  const { links, nav } = desktopNav('admin', accounting)
  assert.deepEqual(links.filter(link => link.href.startsWith('/documents')).map(hrefAndLabel), [{ href: '/documents', label: 'Documents' }])
  assert.doesNotMatch(nav, /Office documents|scope=office/)
  for (const path of ['/documents', '/documents?tray=forwarded', '/documents?scope=office', '/documents?scope=office&id=DOC-2026-000001']) {
    const onPage = desktopNav('admin', accounting, path).links
    assert.deepEqual(onPage.filter(link => link.active).map(link => link.href), ['/documents'], path)
  }
  assert.ok(desktopNav('admin', engineering).links.some(link => link.href === '/documents' && link.label === 'Documents'), 'the other administrator keeps Documents')
})

test('the Accounting office group is the queue (with its analytics switch), folder lookup, Requests and Office checklists', () => {
  const group = desktopNav('admin', accounting).nav.match(/<div class="nav-accounting-office"[^>]*>([\s\S]*?)<\/div>/)?.[1] || ''
  assert.deepEqual([...group.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/g)].map(match => match[1].replace(/<[^>]*>/g, '').trim()),
    ['Office queue', 'Folder lookup', 'Requests', 'Office checklists'])
})

test('each Accounting office link is highlighted on its own page and no other link is; Office queue stays highlighted on the analytics page', () => {
  assert.deepEqual(desktopNav('admin', accounting, '/admin/accounting/analytics').links.filter(link => link.active).map(hrefAndLabel), [{ href: '/admin/accounting/queue', label: 'Office queue' }])
  for (const [href, label] of [['/admin/accounting/queue', 'Office queue'], ['/admin/accounting/lookup', 'Folder lookup'], ['/requests', 'Requests'], ['/checklists', 'Office checklists']]) {
    assert.deepEqual(desktopNav('admin', accounting, href).links.filter(link => link.active).map(hrefAndLabel), [{ href, label }], href)
  }
})

test('the Accounting Head tip describes the Documents switch and no longer lists Office documents as a page', () => {
  const tip = roleTipFor(desktopNav('admin', accounting).user).bullets.join(' ')
  assert.match(tip, /Accounting office groups your queue, analytics, folder lookup, Requests and Office checklists\./)
  assert.match(tip, /Documents has a switch at the top: All offices, or Accounting Office, which also shows Incoming\./)
  assert.doesNotMatch(tip, /Office documents/)
  assert.match(HELP_PAGES.documents.steps.join(' '), /The Accounting Head can use the switch at the top to see all offices or only the Accounting Office\./)
})

test('Offices is the one link for office time limits: no separate Thresholds link and no Alert time limits label', () => {
  for (const [label, role, office] of administrators) {
    const { links, nav } = desktopNav(role, office)
    const labels = links.map(link => link.label)
    assert.ok(labels.includes('Offices'), label)
    assert.ok(!labels.includes('Thresholds'), `${label}: Thresholds is opened from Offices`)
    assert.ok(!labels.includes('Alert time limits'), label)
    assert.ok(!links.some(link => link.href === thresholds), `${label}: nothing in the sidebar points at ${thresholds}`)
    assert.doesNotMatch(nav, /href="\/admin\/thresholds/, label)
  }
})

test('Offices stays highlighted on the Thresholds page it opens, with aria-current "true" there and "page" on its own page', () => {
  for (const [label, role, office] of administrators) {
    const onThresholds = desktopNav(role, office, thresholds).links
    assert.deepEqual(onThresholds.filter(link => link.active).map(link => link.href), ['/admin/offices'], `${label}: only Offices is highlighted on Thresholds`)
    assert.equal(onThresholds.find(link => link.href === '/admin/offices').current, 'true', label)
    assert.deepEqual(onThresholds.filter(link => link.current).map(link => link.href), ['/admin/offices'], `${label}: no other link claims to be current`)

    const onOffices = desktopNav(role, office, '/admin/offices').links
    assert.deepEqual(onOffices.filter(link => link.active).map(link => link.href), ['/admin/offices'], label)
    assert.equal(onOffices.find(link => link.href === '/admin/offices').current, 'page', label)

    for (const path of ['/admin/users', '/admin/system', '/documents']) {
      assert.ok(!desktopNav(role, office, path).links.find(link => link.href === '/admin/offices').active, `${label}: Offices is not highlighted on ${path}`)
    }
  }
})

test('Users and System keep their own highlight, with aria-current "page"', () => {
  for (const [label, role, office] of administrators) {
    for (const [href] of [['/admin/users'], ['/admin/system']]) {
      const links = desktopNav(role, office, href).links
      assert.deepEqual(links.filter(link => link.active).map(link => link.href), [href], `${label}: ${href}`)
      assert.equal(links.find(link => link.href === href).current, 'page', `${label}: ${href}`)
    }
  }
})

test('staff and heads never see the administration links, Thresholds, the QR monitor or Custody reports', () => {
  for (const role of ['staff', 'head']) {
    const hrefs = desktopNav(role).links.map(link => link.href)
    for (const [href] of [...administrationPages, [thresholds], [qrMonitor], ['/admin/reports']]) assert.ok(!hrefs.includes(href), `${role} must not see ${href}`)
  }
})

test('the Accounting Head tip puts the QR monitor with the pages for looking at every office, and Users, Offices and System under administration', () => {
  const { links, user } = desktopNav('admin', accounting)
  const bullets = roleTipFor(user).bullets
  const oversight = bullets.find(bullet => bullet.includes('see every office'))
  const administration = bullets.find(bullet => /administration/i.test(bullet))
  assert.ok(oversight && administration)
  const labelOf = href => links.find(link => link.href === href).label
  assert.ok(oversight.includes(labelOf(qrMonitor)), 'the QR monitor is named with the pages for every office')
  assert.ok(!administration.includes(labelOf(qrMonitor)), 'the QR monitor is not named under administration')
  for (const [href] of administrationPages) assert.ok(administration.includes(labelOf(href)), `${labelOf(href)} is named under administration`)
  assert.match(administration, /Offices also opens Thresholds/, 'the tip says where Thresholds went')
})

test('the administrator tip and the Admin Home help say that Offices opens Thresholds', () => {
  const tip = roleTipFor({ id: 1, role: 'admin', ...engineering }).bullets.join(' ')
  assert.match(tip, /Offices opens Thresholds/)
  assert.doesNotMatch(tip, /account management and Thresholds/)
  assert.match(HELP_PAGES.adminHome.steps.join(' '), /Offices opens Thresholds/)
  assert.match(HELP_PAGES.adminThresholds.steps.join(' '), /Open Offices/)
})
