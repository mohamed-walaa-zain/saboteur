import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fromQuery, toQuery } from './api.ts'

test('a plan survives the trip through the address bar', () => {
  const plan = {
    seed: 7,
    patches: ['check_first', 'idempotency'] as const,
    faults: { 3: 'lost_ack', 4: 'stale' } as const,
  }
  const query = toQuery({ ...plan, patches: [...plan.patches] })
  assert.equal(query, 'seed=7&patch=check_first&patch=idempotency&fault=3:lost_ack&fault=4:stale')
  assert.deepEqual(fromQuery(`?${query}`), { ...plan, patches: [...plan.patches] })
})

test('an address with nonsense in it falls back to something valid', () => {
  assert.equal(fromQuery('?utm_source=x'), null)
  assert.deepEqual(fromQuery('?seed=-4&patch=nope&fault=0:drop&fault=3:nope&fault=abc'), {
    seed: 1,
    patches: [],
    faults: {},
  })
  assert.equal(fromQuery('?seed=100')?.seed, 1)
})
