import { readFile } from "node:fs/promises";

const dir = new URL("../../../docs/runbooks/sources-raw-participants-draft/", import.meta.url);

export async function runRawParticipantsSql(client, phase) {
  const sql = await readFile(new URL(phase + ".sql", dir), "utf8");
  if (phase === "preflight" || phase === "postcheck") return (await client.query(sql)).rows[0];
  await client.query("begin");
  try {
    await client.query(sql);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}
