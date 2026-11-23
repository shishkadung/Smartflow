import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

// The public download page (web/public/download). It is static, so these checks read its source: it must stay safe to
// serve (no HTML injection from version.json, a download link limited to /download/*.apk) and keep its honest fallback.
const here = path.dirname(fileURLToPath(import.meta.url))
const page = readFileSync(path.join(here, '../public/download/index.html'), 'utf8')
const htaccess = readFileSync(path.join(here, '../public/download/.htaccess'), 'utf8')
const releases = JSON.parse(readFileSync(path.join(here, '../../scripts/download-releases.json'), 'utf8'))
const pubspec = readFileSync(path.join(here, '../../mobile/flutter/pubspec.yaml'), 'utf8')

test('version details are written with textContent only, never as HTML', () => {
  assert.doesNotMatch(page, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/)
  assert.match(page, /textContent/)
})

test('the download link can only point at an APK in /download/', () => {
  assert.match(page, /\^\\\/download\\\/\[A-Za-z0-9\._-\]\+\\\.apk\$/)
  assert.match(page, /return typeof path === 'string' && .*\? path : '\/download\/SmartFlow-\d+\.\d+\.\d+\.apk'/)
})

test('the fallback download names the version in pubspec, so a release cannot leave it pointing at an older file', () => {
  const v = pubspec.match(/^version:\s*(\d+\.\d+\.\d+)\+/m)[1]
  const named = [...page.matchAll(/\/download\/SmartFlow-([\d.]+)\.apk/g)].map((m) => m[1])
  assert.ok(named.length >= 3, 'button, script fallback and no-script link')
  assert.ok(named.every((n) => n === v), 'every fallback link is SmartFlow-' + v + '.apk')
  assert.doesNotMatch(page, /\/download\/SmartFlow\.apk/)
})

test('the button works and an honest notice shows when the version file cannot be read', () => {
  assert.match(page, /id="dl" href="\/download\/SmartFlow-[\d.]+\.apk"/)
  assert.match(page, /id="error" hidden/)
  assert.match(page, /could not be loaded/)
  assert.match(page, /cache: 'no-store'/)
})

test('the page is not offered to search engines and keeps readable sizes', () => {
  assert.match(page, /<meta name="robots" content="noindex">/)
  assert.match(page, /font: 18px\//)
  assert.ok(Number(page.match(/\.download \{[^}]*min-height: (\d+)px/)[1]) >= 60, 'the download button is at least 60 px high')
  assert.match(page, /outline: 3px solid/)
  assert.match(page, /prefers-color-scheme: dark/)
})

test('the page tells people how to install and how to update, in plain words', () => {
  assert.match(page, /How to install/)
  assert.match(page, /How to update/)
  assert.match(page, /Install unknown apps/)
  assert.match(page, /press <strong>Allow<\/strong>/)
  assert.doesNotMatch(page, /\b(handoff|IN\/OUT|scan-IN)\b/i)
})

test('the version file and the page are never cached, a numbered APK is', () => {
  assert.match(htaccess, /\^\(index\\\.html\|version\\\.json\)\$[\s\S]*no-cache/)
  assert.match(htaccess, /SmartFlow-\[0-9\.\]\+\\\.apk[\s\S]*immutable/)
  assert.match(htaccess, /application\/vnd\.android\.package-archive/)
})

test('the release list starts with the version in pubspec and has notes for each release', () => {
  const m = pubspec.match(/^version:\s*(\d+\.\d+\.\d+)\+(\d+)\s*$/m)
  assert.ok(m, 'pubspec has a version')
  assert.equal(releases[0].version, m[1])
  assert.equal(releases[0].build, Number(m[2]))
  const builds = releases.map((r) => r.build)
  assert.deepEqual([...builds].sort((a, b) => b - a), builds, 'newest first')
  assert.equal(new Set(builds).size, builds.length, 'build numbers are unique')
  for (const r of releases) {
    assert.match(r.date, /^\d{4}-\d{2}-\d{2}$/)
    assert.ok(Array.isArray(r.notes) && r.notes.length > 0 && r.notes.every((n) => typeof n === 'string' && n.length > 10))
    assert.doesNotMatch(r.notes.join(' '), /\b(IN\/OUT|handoff|ticket)\b/i)
  }
})
