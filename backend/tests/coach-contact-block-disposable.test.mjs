import assert from "node:assert/strict";
import { test } from "node:test";
import pg from "pg";
import { buildDatabase, fixtures, startServer } from "./support/permission-roles-world.mjs";

const route = "/api/messages";
test("contact acceptance preserves legacy reuse and an active exact-pair block", async () => {
  const originalUrl = process.env.DATABASE_URL;
  const db = await buildDatabase({ label: "contact_block", upTo: "all" });
  const k = new pg.Client({ connectionString: db.url });
  let server;
  try {
    await k.connect();
    const f = fixtures(k);
    server = await startServer(db.url);
    const post = (cookie, path, body) => server.api(cookie, path, { method: "POST", body });
    const coach = await f.user("contactCoach");
    const requester = await f.user("contactRequester");
    const coachSession = await server.cookieFor(coach);
    const requesterSession = await server.cookieFor(requester);
    const {id:profile} = await f.one(
      "insert into public.coach_profiles(user_id,visibility) values($1,'public') returning id", [coach],
    );
    const createContact = async message => {
      const posted = await post(requesterSession, `/api/coaches/${profile}/contact`, { message });
      assert.equal(posted.status, 201, posted.text);
      return (await f.one(
        "select id from public.coach_contact_requests where coach_profile_id=$1 and message=$2", [profile,message],
      )).id;
    };
    const acceptContact = id => server.api(coachSession, `/api/coaches/contact-requests/${id}`, {
      method: "PATCH", body: {status:"accepted"},
    });
    const firstRequest = await createContact("First contact");
    const first = await acceptContact(firstRequest);
    assert.equal(first.status, 200, first.text);
    const current = first.body.conversationId;
    assert.ok(current);
    const repeated = await acceptContact(firstRequest);
    assert.equal(repeated.status, 200, repeated.text);
    assert.equal(repeated.body.conversationId, current);
    assert.deepEqual(await f.one(`
      select (select count(*)::int from public.messages where conversation_id=$1) as messages,
        (select count(*)::int from public.app_notifications where recipient_user_id=$2 and type='coach_contact_accepted') as notices
    `,[current,requester]),{messages:1,notices:1});
    const second = await acceptContact(await createContact("Reuse contact thread"));
    assert.equal(second.status, 200, second.text);
    assert.equal(second.body.conversationId, current);
    const {id:direct} = await f.one(
      "insert into public.message_conversations(conversation_type,created_by_user_id) values('direct',$1) returning id", [requester],
    );
    await k.query(`insert into public.message_participants(conversation_id,user_id,participant_role)
      values($1,$2,'owner'),($1,$3,'member')`, [direct,requester,coach]);
    const blocked = await post(requesterSession, `${route}/${direct}/block`, { blocked:true });
    assert.equal(blocked.status, 200, blocked.text);
    const third = await createContact("Blocked contact");
    const contactSnapshot = () => f.one(`
      select (select to_jsonb(r) from public.coach_contact_requests r where id=$1) as request,
        (select jsonb_agg(to_jsonb(m) order by id) from public.messages m where conversation_id=$2) as messages,
        (select jsonb_agg(to_jsonb(p) order by user_id) from public.message_participants p where conversation_id=$3) as participants,
        (select count(*)::int from public.app_notifications where recipient_user_id=$4 and type='coach_contact_accepted') as notices
    `, [third,current,direct,requester]);
    const before = await contactSnapshot();
    const refused = await acceptContact(third);
    assert.equal(refused.status, 403, refused.text);
    assert.deepEqual(await contactSnapshot(), before);
    assert.equal(before.request.status, "new");
    assert.equal(before.request.conversation_id, null);
    assert.deepEqual(before.messages.map(message => message.body).sort(), ["First contact", "Reuse contact thread"]);

    // A block that commits while acceptance is queued must be just as decisive.
    assert.equal((await post(requesterSession, `${route}/${direct}/block`, {blocked:false})).status, 200);
    const holder = new pg.Client({ connectionString: db.url });
    await holder.connect();
    try {
      await holder.query("begin");
      await holder.query("update public.message_participants set blocked_at=now(), blocked_by_user_id=$2 where conversation_id=$1 and user_id=$2", [direct,requester]);
      const waitingAccept = acceptContact(third);
      let waiting = false;
      for (let i=0; i<80; i++) {
        const row = await f.one(
          "select exists(select 1 from pg_stat_activity where datname=current_database() and $1::int=any(pg_blocking_pids(pid))) as waiting",
          [holder.processID],
        );
        if (row.waiting) { waiting = true; break; }
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      assert.equal(waiting,true);
      await holder.query("commit");
      assert.equal((await waitingAccept).status,403);
      assert.equal((await f.one("select status from public.coach_contact_requests where id=$1",[third])).status,"new");
    } finally {
      await holder.query("rollback");
      await holder.end();
    }
  } finally {
    try {
      await server?.stop();
    } finally {
      await k.end().catch(() => {});
      await db.drop();
      process.env.DATABASE_URL = originalUrl;
    }
  }
});
