import { pool } from "./db.js";
import { createProgramCoverStore } from "./programCoverStorage.js";

export async function cleanProgramCovers({ store = createProgramCoverStore(), database = pool } = {}) {
  if (!store) return 0;
  const client = await database.connect();
  try {
    await client.query("begin");
    const { rows } = await client.query(
      `select object_key
       from plans.builder_cover_objects object
       where delete_after <= now() and not exists (
         select 1 from plans.plans where builder_cover_key = object.object_key
       )
       order by delete_after, object_key
       limit 20 for update skip locked`,
    );
    for (const { object_key: key } of rows) {
      // Recheck after the lock. The FK prevents any new reference between
      // retiring the row and deletion from storage.
      await client.query(
        `with retired as (
           delete from plans.builder_cover_objects object where object_key = $1
           and not exists (select 1 from plans.plans where builder_cover_key = object.object_key)
           returning object_key
         )
         insert into plans.builder_cover_delete_queue (object_key) select object_key from retired
         on conflict do nothing`,
        [key],
      );
    }
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => {});
    // With an uncertain commit, leave physical deletion to a later run
    // that can observe the durable committed queue.
    throw error;
  } finally {
    client.release();
  }

  const { rows } = await database.query(
    "select object_key from plans.builder_cover_delete_queue where retry_after <= now() order by retry_after, object_key limit 20",
  );
  let removed = 0;
  for (const { object_key: key } of rows) {
    try {
      await store.remove(key);
      await database.query("delete from plans.builder_cover_delete_queue where object_key = $1", [key]);
      removed++;
    } catch {
      await database.query("update plans.builder_cover_delete_queue set retry_after=now() + interval '2 hours' where object_key=$1", [key]).catch(() => {});
      console.warn("Builder cover object cleanup will retry", key);
    }
  }
  return removed;
}

export function startProgramCoverCleanup() {
  const store = createProgramCoverStore();
  if (!store) return () => {};
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try { await cleanProgramCovers({ store }); }
    catch { console.warn("Builder cover cleanup deferred"); }
    finally { running = false; }
  }, 60 * 60 * 1000);
  timer.unref();
  return () => clearInterval(timer);
}
