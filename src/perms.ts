// Zanzibar-style relationship-based access control over a Postgres tuple table.
import { pool } from './db'

export type Rewrite = { kind: 'this' } | { kind: 'computed'; relation: string } | { kind: 'ttu'; via: string; relation: string }
export type Schema = Record<string, Record<string, Rewrite[]>>
export type Ref = { type: string; id: string }

/** Typed ids so a doc id can't be passed where a user id is expected. */
export const ref = (type: string, id: string): Ref => ({ type, id })

export const defaultSchema: Schema = {
  group: { member: [{ kind: 'this' }] },
  folder: {
    parent: [{ kind: 'this' }],
    editor: [{ kind: 'this' }, { kind: 'ttu', via: 'parent', relation: 'editor' }],
    viewer: [{ kind: 'this' }, { kind: 'computed', relation: 'editor' }, { kind: 'ttu', via: 'parent', relation: 'viewer' }],
  },
  doc: {
    parent: [{ kind: 'this' }],
    editor: [{ kind: 'this' }, { kind: 'ttu', via: 'parent', relation: 'editor' }],
    viewer: [{ kind: 'this' }, { kind: 'computed', relation: 'editor' }, { kind: 'ttu', via: 'parent', relation: 'viewer' }],
  },
}

export async function write(obj: Ref, relation: string, subj: Ref, subjRelation = '') {
  await pool.query(`INSERT INTO tuples VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`, [obj.type, obj.id, relation, subj.type, subj.id, subjRelation])
}
export async function remove(obj: Ref, relation: string, subj: Ref, subjRelation = '') {
  await pool.query(`DELETE FROM tuples WHERE obj_type=$1 AND obj_id=$2 AND relation=$3 AND subj_type=$4 AND subj_id=$5 AND subj_relation=$6`, [obj.type, obj.id, relation, subj.type, subj.id, subjRelation])
}

const MAX_DEPTH = 25

/** Is `user` related to `obj` by `relation`? Cycles are cut with a visited set; depth is capped. */
export async function check(obj: Ref, relation: string, user: Ref, schema: Schema = defaultSchema): Promise<boolean> {
  const visited = new Set<string>()
  const memo = new Map<string, Promise<boolean>>()
  const go = (o: Ref, rel: string, depth: number): Promise<boolean> => {
    const key = `${o.type}:${o.id}#${rel}`
    if (depth > MAX_DEPTH || visited.has(key)) return Promise.resolve(false)
    const hit = memo.get(key)
    if (hit) return hit
    visited.add(key)
    const p = (async () => {
      const rules = schema[o.type]?.[rel]
      if (!rules) throw new Error(`unknown relation ${o.type}#${rel}`)
      const { rows } = await pool.query(`SELECT relation, subj_type, subj_id, subj_relation FROM tuples WHERE obj_type=$1 AND obj_id=$2 AND relation = ANY($3)`,
        [o.type, o.id, [rel, ...rules.filter((r) => r.kind === 'ttu').map((r) => (r as any).via)]])
      for (const r of rules) {
        if (r.kind === 'this') {
          for (const t of rows.filter((x) => x.relation === rel)) {
            if (t.subj_type === user.type && t.subj_id === user.id && !t.subj_relation) return true
            if (t.subj_relation && (await go({ type: t.subj_type, id: t.subj_id }, t.subj_relation, depth + 1))) return true
          }
        } else if (r.kind === 'computed') {
          if (await go(o, r.relation, depth + 1)) return true
        } else {
          for (const t of rows.filter((x) => x.relation === r.via)) if (await go({ type: t.subj_type, id: t.subj_id }, r.relation, depth + 1)) return true
        }
      }
      return false
    })()
    memo.set(key, p)
    return p
  }
  return go(obj, relation, 0)
}

/** Permission-filtered listing: which of the candidate objects can `user` see? Checks run concurrently. */
export async function filterAllowed(user: Ref, relation: string, candidates: Ref[]): Promise<Ref[]> {
  const ok = await Promise.all(candidates.map((c) => check(c, relation, user)))
  return candidates.filter((_, i) => ok[i])
}
