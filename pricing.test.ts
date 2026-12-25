import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CATALOGUE,
  assertLockedQuote,
  catalogueForDisplay,
  getPackage,
  recommendPackage,
  resolveQuantity,
} from '../lib/engine/pricing'
import { dispatchAction } from '../lib/engine/actions'
import { buildSnapshot } from '../lib/engine/snapshot'
import { makeApp, db } from './helpers'

test('locked catalogue contains exactly the four approved packages and prices', () => {
  const rows = CATALOGUE.map((p) => [p.sku, p.name, p.priceUsd, p.profilesLabel, p.deadlineLabel])
  assert.deepEqual(rows, [
    ['SAMPLE-10', 'Free Sample', 0, '10 profiles', 'Under 4 hours'],
    ['PILOT-50', 'Guided Pilot', 299, '50 profiles', '3–5 business days'],
    ['PILOT-100', 'Guided Pilot Plus', 499, '100 profiles', '3–5 business days'],
    ['SPRINT-150', 'DFY Research Sprint', 1500, '100–150 profiles', '7 business days'],
  ])
  assert.equal(CATALOGUE.length, 4)
})

test('pricing is frozen and read-only — no discount or price change is possible', async () => {
  assert.ok(Object.isFrozen(CATALOGUE))
  assert.ok(Object.isFrozen(getPackage('PILOT-50')))
  assert.throws(() => {
    // @ts-expect-error deliberate runtime mutation attempt
    CATALOGUE[0].priceUsd = 1
  }, TypeError)
  assert.throws(() => assertLockedQuote('PILOT-50', 250), /Locked pricing violation/)
  assert.throws(() => assertLockedQuote('SPRINT-150', 1200), /Locked pricing violation/)
  assert.equal(assertLockedQuote('PILOT-100', 499).priceUsd, 499)

  const display = catalogueForDisplay()
  assert.equal(display.locked, true)
  assert.equal(display.packages.length, 4)

  const app = await makeApp()
  const d = await db(app)
  const snap = await buildSnapshot(app, d)
  assert.equal(snap.pricing.locked, true)
  assert.deepEqual(snap.pricing.packages.map((p) => p.priceUsd), [0, 299, 499, 1500])

  await assert.rejects(() => dispatchAction(app, 'settings.setPrice', { sku: 'PILOT-50', price: 1 }), /Unknown action/)
})

test('package recommendation never invents a package outside the catalogue', () => {
  assert.equal(recommendPackage(5)?.sku, 'SAMPLE-10')
  assert.equal(recommendPackage(10)?.sku, 'SAMPLE-10')
  assert.equal(recommendPackage(11)?.sku, 'PILOT-50')
  assert.equal(recommendPackage(50)?.sku, 'PILOT-50')
  assert.equal(recommendPackage(51)?.sku, 'PILOT-100')
  assert.equal(recommendPackage(100)?.sku, 'PILOT-100')
  assert.equal(recommendPackage(101)?.sku, 'SPRINT-150')
  assert.equal(recommendPackage(150)?.sku, 'SPRINT-150')
  assert.equal(recommendPackage(151), null)
  assert.equal(resolveQuantity('SPRINT-150', 120), 120)
  assert.equal(resolveQuantity('PILOT-50', 50), 50)
})
