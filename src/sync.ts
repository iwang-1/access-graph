// Offline-first field sync: clients queue ops locally, server assigns a total order (rev) and is idempotent per op_id.
// Conflict rule: per (page, field) the op with the highest (hlc, client_id) wins, so every replica converges.
import { pool } from './db'

export type Op = { opId: string; clientId: string; pageId: string; field: string; value: unknown; hlc: number }

export async function push(ops: Op[]): Promise<void> {
  for (const o of ops)
    await pool.query(`INSERT INTO ops(op_id, client_id, page_id, field, value, hlc) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (op_id) DO NOTHING`,
      [o.opId, o.clientId, o.pageId, o.field, JSON.stringify(o.value), o.hlc])
}

export async function pull(sinceRev: number): Promise<{ rev: number; ops: Op[] }> {
  const { rows } = await pool.query(`SELECT rev, op_id, client_id, page_id, field, value, hlc FROM ops WHERE rev > $1 ORDER BY rev`, [sinceRev])
  return { rev: rows.length ? Number(rows[rows.length - 1].rev) : sinceRev,
           ops: rows.map((r) => ({ opId: r.op_id, clientId: r.client_id, pageId: r.page_id, field: r.field, value: r.value, hlc: Number(r.hlc) })) }
}

type Cell = { value: unknown; hlc: number; clientId: string }
const wins = (a: Cell, b: Cell) => a.hlc > b.hlc || (a.hlc === b.hlc && a.clientId > b.clientId)

export class Client {
  state = new Map<string, Cell>()          // key = page/field
  pending: Op[] = []
  rev = 0
  private clock = 0
  private n = 0
  constructor(public id: string) {}
  private apply(o: Op) {
    const k = `${o.pageId}/${o.field}`, c = { value: o.value, hlc: o.hlc, clientId: o.clientId }
    const cur = this.state.get(k)
    if (!cur || wins(c, cur)) this.state.set(k, c)
    this.clock = Math.max(this.clock, o.hlc)             // Lamport-style: never issue a hlc behind anything seen
  }
  edit(pageId: string, field: string, value: unknown) {  // works offline: optimistic apply + queue
    const op = { opId: `${this.id}-${++this.n}`, clientId: this.id, pageId, field, value, hlc: ++this.clock }
    this.apply(op); this.pending.push(op)
  }
  get(pageId: string, field: string) { return this.state.get(`${pageId}/${field}`)?.value }
  async sync() {
    await push(this.pending); this.pending = []
    const { rev, ops } = await pull(this.rev)
    ops.forEach((o) => this.apply(o)); this.rev = rev
  }
}
