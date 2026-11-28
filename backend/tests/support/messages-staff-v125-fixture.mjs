import { readFile } from "node:fs/promises";
import { runMigrations } from "../../src/migrate.js";
import { migrationsWithout } from "./permission-roles-world.mjs";

export const messagesV125Previous = "202612261000_training_load_v124_sources_closed_participants.sql";
const migration = "202612271000_messages_v125_closed_send.sql";

export async function applyMessagesV125(databaseUrl) {
  const files = migrationsWithout([], migration);
  try {
    await runMigrations({ databaseUrl, migrationsRoot: files.dir });
  } finally {
    files.cleanup();
  }
}

export async function checkMessagesV125(client, step) {
  return client.query(await readFile(
    new URL("../../../docs/runbooks/messages-v125-" + step + ".sql", import.meta.url), "utf8",
  ));
}
