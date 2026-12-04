import { pool } from './db'
import { Ref, filterAllowed } from './perms'

/** All descendants of a folder through `parent` tuples (recursive CTE; UNION dedups so cycles terminate). */
export async function descendants(root: Ref): Promise<Ref[]> {
  const { rows } = await pool.query(`
    WITH RECURSIVE sub(obj_type, obj_id) AS (
      SELECT obj_type, obj_id FROM tuples WHERE relation='parent' AND subj_type=$1 AND subj_id=$2
      UNION
      SELECT t.obj_type, t.obj_id FROM tuples t JOIN sub s ON t.relation='parent' AND t.subj_type=s.obj_type AND t.subj_id=s.obj_id)
    SELECT obj_type, obj_id FROM sub ORDER BY obj_type, obj_id`, [root.type, root.id])
  return rows.map((r) => ({ type: r.obj_type, id: r.obj_id }))
}

/** Subtree the user may view: traversal and permission checks composed in one call. */
export async function visibleSubtree(root: Ref, user: Ref): Promise<Ref[]> {
  return filterAllowed(user, 'viewer', await descendants(root))
}
