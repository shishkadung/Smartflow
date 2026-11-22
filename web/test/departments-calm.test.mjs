import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// 21 November 2026 (the project user, after the Overview was calmed: "Departments part" still felt heavy).
// The Departments part of Custody reports is calmer: each office is one flat row with its chart and month table in a closed "Month by month" row,
// "All offices" is a plain row, the two rejection figures are plain rows, the lists are flat rows and the Month field is the report's own field.
// Presentation only: no figure, counting rule, state or request changed. These tests guard the style and source rules; the markup is guarded in
// department-performance.test.mjs and workflow-monitoring.test.mjs.
const read = path => readFile(new URL(`../src/${path}`, import.meta.url), 'utf8')
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** The declarations of every rule that starts with exactly this selector, joined. */
const rules = (css, selector) => [...css.matchAll(new RegExp(`(?:^|\\n)[ \\t]*${escape(selector)} \\{([^}]*)\\}`, 'g'))].map(match => match[1]).join(' ')
/** The text of a media block, from its header to the closing brace at the start of a line. */
const block = (css, header) => {
  const start = css.indexOf(header)
  assert.ok(start > -1, `${header} is missing`)
  return css.slice(start, css.indexOf('\n}', start))
}
/** The style sheet without its media blocks, so a base rule is not confused with the same selector inside a media query. */
const withoutMedia = css => css.replace(/@media[^{]*\{[\s\S]*?\n\}/g, '')
const px = (declarations, property) => Number(new RegExp(`(?:^|[\\s;])${property}: (\\d+(?:\\.\\d+)?)px`).exec(declarations)?.[1])

test('the boxed tiles, the 200 px month box and the side-by-side bars are gone from the sources', async () => {
  const jsx = await read('components/WorkflowMonitoring.jsx')
  const css = await read('components/department-performance.css')
  const layout = await read('page-layout.css')
  for (const [name, text] of [['WorkflowMonitoring.jsx', jsx], ['department-performance.css', css], ['page-layout.css', layout]]) {
    assert.doesNotMatch(text, /workflow-monitoring__pair|workflow-monitoring__stat/, name)
  }
  assert.doesNotMatch(layout, /workflow-monitoring__month \{/, 'the month field is no longer limited to a 200 px box')
  assert.doesNotMatch(await read('components/DepartmentPerformance.jsx'), /list-item--static/, 'All offices is not a boxed row')
  assert.doesNotMatch(css, /department-performance__row > \.department-performance__bars/, 'the bars no longer sit beside the figures')
})

test('the lists in Workflow monitoring are flat rows with a hairline between them, with no box and no fill', async () => {
  const css = await read('components/department-performance.css')
  const row = rules(css, '.app-shell .workflow-monitoring__reasons li')
  assert.match(row, /border-top: 1px solid var\(--sf-border/)
  assert.doesNotMatch(row, /border-radius|background|border: /, 'no rounded box and no fill')
  assert.match(row, /justify-content: space-between;/, 'the name on the left and its count on the right')
  assert.match(rules(css, '.app-shell .workflow-monitoring__reasons li:first-child'), /border-top: 0;/, 'the first row has no line above it')
  assert.doesNotMatch(rules(css, '.app-shell .workflow-monitoring__reasons'), /display: grid|gap:/, 'the rows are not spaced apart like separate boxes')
})

test('an office is one flat row, with its name, average time and trend on one line only on a wide desktop', async () => {
  const css = await read('components/department-performance.css')
  assert.match(rules(css, '.app-shell .department-performance__list > .department-performance__row'), /border-top: 1px solid var\(--sf-border/, 'a hairline between offices, no box')
  assert.doesNotMatch(rules(css, '.app-shell .department-performance__row'), /border: |background|border-radius/)
  const wide = block(css, '@media (min-width: 1280px)')
  assert.match(wide, /\.app-shell \.department-performance__summary \{ display: grid; grid-template-columns: minmax\(240px, 320px\) minmax\(0, 440px\) minmax\(200px, 1fr\);/, 'the trend stays close to the figures instead of drifting to the far edge')
  assert.match(wide, /\.app-shell \.department-performance__summary p \{ margin: 0; \}/)
  assert.doesNotMatch(rules(withoutMedia(css), '.app-shell .department-performance__summary'), /display: grid/, 'below 1280 px the three lines stack')
})

test('the text of the part is readable: the average time 16 px, the table cells 16 px, their headings 14 px, the office code 13 px', async () => {
  const css = await read('components/department-performance.css')
  assert.equal(px(rules(css, '.app-shell .department-performance__visits'), 'font-size'), 16)
  assert.equal(px(rules(css, '.app-shell .department-performance__trend'), 'font-size'), 14)
  assert.equal(px(rules(css, '.app-shell .department-performance__code'), 'font-size'), 13)
  assert.equal(px(rules(css, '.app-shell :is(.department-performance, .workflow-monitoring) :is(th, td)'), 'font-size'), 16)
  assert.equal(px(rules(css, '.app-shell :is(.department-performance, .workflow-monitoring) thead th'), 'font-size'), 14)
  assert.equal(px(rules(css, '.app-shell .department-performance__legend'), 'font-size'), 14)
  assert.equal(px(rules(css, '.app-shell .department-performance__types'), 'font-size'), 14)
})

test('the chart labels are 13 px, with room above the tallest bar for its number, and a 12 month chart on a phone keeps 11 px so its labels do not touch', async () => {
  const css = await read('components/department-performance.css')
  const bars = rules(css, '.app-shell .department-performance__bars')
  const number = rules(css, '.app-shell .department-performance__track b')
  assert.equal(px(number, 'font-size'), 13)
  assert.equal(px(rules(css, '.app-shell .department-performance__bar small'), 'font-size'), 13)
  assert.equal(px(rules(css, '.app-shell .department-performance__limit em'), 'font-size'), 13)
  const room = px(bars, '--top-pad')
  assert.ok(room >= px(number, 'line-height') + 2, `the headroom (${room}px) holds the number above the tallest bar`)
  assert.ok(px(bars, 'height') >= 124, 'the chart is tall enough for its bars to differ')
  assert.ok(px(rules(css, '.app-shell .department-performance__limit em'), 'width') + 4 <= px(rules(css, '.app-shell .department-performance__bars.has-limit'), 'padding-right'), 'the limit label fits beside the last bar')
  const phone = block(css, '@media (max-width: 767px)')
  assert.match(phone, /\.app-shell \.department-performance__bars\.is-dense :is\(b, small\) \{ font-size: 11px; \}/)
  assert.match(phone, /\.app-shell \.department-performance__bars\.is-dense \{ gap: 4px; \}/)
})

test('the bar animation and the height that comes from the data are untouched by the calmer layout', async () => {
  const css = await read('components/department-performance.css')
  assert.match(css, /__track i \{ transform-origin: bottom; animation: sf-bar-grow 480ms /)
  assert.match(css, /height: calc\(\(100% - var\(--top-pad\)\) \* var\(--v, 0\)\)/)
  assert.match(css, /\.app-shell \.department-performance__limit \{ position: absolute; left: 0; right: 0; bottom: calc\(var\(--label-h\) \+ \(100% - var\(--label-h\) - var\(--top-pad\)\) \* var\(--limit, 0\)\);/, 'the dashed line still sits at its true height')
})

test('the Month field of Workflow monitoring is the report period field: labelled, 44 px high and full width on a phone', async () => {
  const report = await read('components/report-register.css')
  assert.match(rules(report, '.app-shell .report-period__picker :is(input, select)'), /min-height: 44px;/)
  assert.match(await read('readable.css'), /:is\(\.report-period__picker, \.workflow-monitoring__month, \.report-register__search\) input \{ min-height: 44px; \}/)
  assert.match(block(report, '@media (max-width: 767px)'), /\.app-shell \.report-period__picker \{ width: 100%; \}/)
  assert.match(await read('components/WorkflowMonitoring.jsx'), /import '\.\/report-register\.css'/, 'the styles of the shared rows and field travel with the component')
})

test('the Workflow monitoring tables still fit a phone screen without a sideways scroll, and the month table keeps its own scroll box', async () => {
  const css = await read('components/department-performance.css')
  const phone = block(css, '@media (max-width: 767px)')
  assert.match(phone, /\.app-shell \.workflow-monitoring table \{ min-width: 0; \}/)
  assert.match(rules(css, '.app-shell .department-performance__scroll'), /overflow-x: auto;/)
  assert.match(rules(css, '.app-shell :is(.department-performance, .workflow-monitoring) table'), /min-width: 440px;/)
})

test('on a wide desktop the tables, the plain rows and the lists stop at a readable width, so a number stays close to its name', async () => {
  const css = await read('components/department-performance.css')
  assert.match(rules(css, '.app-shell :is(.department-performance, .workflow-monitoring) table'), /max-width: 60rem;/)
  assert.match(rules(css, '.app-shell .department-performance table'), /max-width: 52rem;/, 'the six column month table is narrower still')
  assert.match(rules(css, '.app-shell .workflow-monitoring :is(.report-facts, .workflow-monitoring__reasons)'), /max-width: 60rem;/)
})

test('on a phone the six column month table uses 14 px text and no minimum width, so most of it fits, and the rest scrolls inside its own box', async () => {
  const css = await read('components/department-performance.css')
  const phone = block(css, '@media (max-width: 767px)')
  assert.match(phone, /\.app-shell \.department-performance table \{ min-width: 0; \}/)
  assert.match(phone, /\.app-shell \.department-performance :is\(th, td\) \{ padding: 8px 6px 8px 0; font-size: 14px; \}/)
  assert.match(rules(css, '.app-shell .department-performance__scroll'), /overflow-x: auto;/, 'what does not fit scrolls inside the table, never the page')
})

test('on the narrowest phones the Workflow monitoring tables get 15 px text and 13 px headings so they still fit, and a 12 month chart names every second month in 13 px', async () => {
  const css = await read('components/department-performance.css')
  const narrow = block(css, '@media (max-width: 359px)')
  assert.match(narrow, /\.app-shell \.workflow-monitoring :is\(th, td\) \{ padding: 8px 4px 8px 0; font-size: 15px; \}/)
  assert.match(narrow, /\.app-shell \.workflow-monitoring thead th \{ font-size: 13px; \}/)
  const small = block(css, '@media (max-width: 399px)')
  assert.match(small, /\.app-shell \.department-performance__bars\.is-dense small \{ font-size: 13px; \}/)
  assert.match(small, /\.app-shell \.department-performance__bars\.is-dense small\.is-minor \{ visibility: hidden; \}/)
})
