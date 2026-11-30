import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";

const previous = "messages_staff.send(uuid,text,text,uuid,uuid,uuid,text,uuid)";
const replacement = "messages_staff.send_v2(uuid,text,text,uuid,uuid,uuid,text,uuid)";
const delivery = "messages_staff.deliver_next()";

test("Messages closed stage retires legacy commands in place and keeps admission and delivery held", async () => {
  const db = await createPagesDatabase({ through: "202701061000", label: "messages_held_closed" });
  const { client } = db;
  const one = async (query, args) => (await client.query(query, args)).rows[0];
  const command = (signature) => one("select oid::text, md5(prosrc) as body from pg_proc where oid=to_regprocedure($1)", [signature]);
  const closed = () => one(`select a.enabled, a.epoch,
    (select pg_get_constraintdef(oid) from pg_constraint where conrelid='messages_staff.admission'::regclass
      and conname='messages_staff_admission_closed' and convalidated) as constraint_definition,
    (select count(*)::int from messages_staff.scope) as scopes,
    (select count(*)::int from messages_staff.send_receipt) as receipts,
    (select count(*)::int from messages_staff.send_delivery) as intents
    from messages_staff.admission a where a.singleton`);
  try {
    const previousSend = await command(previous);
    const previousDelivery = await command(delivery);
    const before = await closed();
    assert.equal(before.enabled, false);
    assert.equal(before.epoch, "0");
    assert.ok(before.constraint_definition);
    const check = async (file) => {
      const sql = await readFile(new URL("../../docs/runbooks/messages-held-closed/" + file, import.meta.url), "utf8");
      return (await client.query(sql)).find((result) => result.command === "SELECT").rows[0];
    };
    assert.deepEqual(await check("preflight.sql"), { closed_predecessor_ready: true });
    await db.applyThrough("202701071000");
    const postcheck = await check("postcheck.sql");
    assert.equal(Object.keys(postcheck).length, 5);
    for (const [name, value] of Object.entries(postcheck)) assert.equal(value, true, name);
    assert.deepEqual(await closed(), before);
    assert.equal((await command(previous)).oid, previousSend.oid);
    assert.equal((await command(delivery)).oid, previousDelivery.oid);
    assert.equal((await command(replacement)).body, previousSend.body);
    assert.deepEqual((await client.query("select * from messages_staff.deliver_next()")).rows, []);
    await assert.rejects(client.query("select messages_staff.send(null,null,null,null,null,null,null,null)"), { code: "55000" });
    await assert.rejects(client.query("select messages_staff.send_v2(null,null,null,null,null,null,null,null)"), { code: "55000" });
    await assert.rejects(client.query(
      "insert into messages_staff.send_delivery(message_id,outcome,decided_at) values($1,'suppressed',now())",
      [randomUUID()]), { code: "55000", message: "Scoped Messages delivery is held" });
    assert.equal((await one(`select count(*)::int as unexpected from pg_proc p
      cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      where p.oid=to_regprocedure($1) and a.grantee<>p.proowner`, [replacement])).unexpected, 0);
    assert.deepEqual(await closed(), before);
  } finally {
    await db.drop();
  }
});
