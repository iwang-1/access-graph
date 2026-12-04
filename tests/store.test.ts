import { beforeAll, beforeEach, expect, test } from 'vitest'
import { init, reset, pool } from '../src/db'
import { check, write, remove, ref, filterAllowed } from '../src/perms'
import { descendants, visibleSubtree } from '../src/graph'
import { Client, push, pull } from '../src/sync'

const u = (id: string) => ref('user', id)
beforeAll(init)
beforeEach(reset)

test('direct, group, and inherited-through-folder access; editor implies viewer', async () => {
  await write(ref('group', 'eng'), 'member', u('ann'))
  await write(ref('folder', 'root'), 'viewer', ref('group', 'eng'), 'member')
  await write(ref('folder', 'sub'), 'parent', ref('folder', 'root'))
  await write(ref('doc', 'd1'), 'parent', ref('folder', 'sub'))
  await write(ref('doc', 'd2'), 'editor', u('bob'))
  expect(await check(ref('doc', 'd1'), 'viewer', u('ann'))).toBe(true)     // group -> folder -> subfolder -> doc
  expect(await check(ref('doc', 'd1'), 'editor', u('ann'))).toBe(false)    // viewer grant does not give edit
  expect(await check(ref('doc', 'd2'), 'viewer', u('bob'))).toBe(true)     // editor => viewer
  expect(await check(ref('doc', 'd2'), 'viewer', u('ann'))).toBe(false)
})

test('revocation takes effect and parent cycles terminate', async () => {
  await write(ref('folder', 'a'), 'parent', ref('folder', 'b'))
  await write(ref('folder', 'b'), 'parent', ref('folder', 'a'))            // cycle
  await write(ref('doc', 'x'), 'parent', ref('folder', 'a'))
  expect(await check(ref('doc', 'x'), 'viewer', u('eve'))).toBe(false)
  await write(ref('folder', 'b'), 'viewer', u('eve'))
  expect(await check(ref('doc', 'x'), 'viewer', u('eve'))).toBe(true)
  await remove(ref('folder', 'b'), 'viewer', u('eve'))
  expect(await check(ref('doc', 'x'), 'viewer', u('eve'))).toBe(false)
})

test('unknown relations are an error, not a silent deny', async () => {
  await expect(check(ref('doc', 'x'), 'owner', u('a'))).rejects.toThrow(/unknown relation/)
})

test('subtree traversal is permission filtered (and survives a cycle)', async () => {
  await write(ref('folder', 'sub'), 'parent', ref('folder', 'root'))
  await write(ref('doc', 'public'), 'parent', ref('folder', 'sub'))
  await write(ref('doc', 'secret'), 'parent', ref('folder', 'root'))
  await write(ref('folder', 'root'), 'parent', ref('folder', 'sub'))      // cycle back
  await write(ref('doc', 'public'), 'viewer', u('ann'))
  const all = await descendants(ref('folder', 'root'))
  expect(all.map((r) => r.id).sort()).toEqual(['public', 'root', 'secret', 'sub'])
  expect((await visibleSubtree(ref('folder', 'root'), u('ann'))).map((r) => r.id)).toEqual(['public'])
})

test('offline clients converge: disjoint fields merge, same-field conflict resolves identically', async () => {
  const a = new Client('A'), b = new Client('B')
  a.edit('p1', 'title', 'Plan'); await a.sync(); await b.sync()
  // both go offline and edit
  a.edit('p1', 'title', 'Plan v2 (A)'); a.edit('p1', 'icon', '📘')
  b.edit('p1', 'title', 'Plan v2 (B)'); b.edit('p1', 'owner', 'bob')
  await a.sync(); await b.sync(); await a.sync()
  for (const c of [a, b]) {
    expect(c.get('p1', 'icon')).toBe('📘'); expect(c.get('p1', 'owner')).toBe('bob')
  }
  expect(a.get('p1', 'title')).toBe(b.get('p1', 'title'))
  expect(a.get('p1', 'title')).toBe('Plan v2 (B)')                         // equal hlc -> higher client id wins, deterministically
})

test('pushing the same ops twice is idempotent and pull is incremental', async () => {
  const op = { opId: 'X-1', clientId: 'X', pageId: 'p', field: 'f', value: 1, hlc: 1 }
  await push([op]); await push([op])
  const first = await pull(0)
  expect(first.ops).toHaveLength(1)
  await push([{ ...op, opId: 'X-2', value: 2, hlc: 2 }])
  expect((await pull(first.rev)).ops.map((o) => o.value)).toEqual([2])
})

test('a late edit with an older clock cannot clobber a newer one', async () => {
  const a = new Client('A'), b = new Client('B')
  b.edit('p', 't', 'old'); a.edit('p', 't', 'x'); a.edit('p', 't', 'newer')   // a's clock is 2, b's is 1
  await a.sync(); await b.sync()                                              // b pushes the old edit after a's newer one
  await a.sync()
  expect(a.get('p', 't')).toBe('newer'); expect(b.get('p', 't')).toBe('newer')
})
