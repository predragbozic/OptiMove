import { readFile } from "node:fs/promises";

const migration = new URL("../../../migrations_v2/202701051000_training_load_v134_import_undo_roles_closed.sql", import.meta.url);

export async function undoV134Section(start, end) {
  const sql = await readFile(migration, "utf8");
  const open = `-- ${start}\n`;
  const close = `-- ${end}\n`;
  const startAt = sql.indexOf(open);
  const endAt = sql.indexOf(close, startAt + open.length);
  if (startAt < 0 || endAt < 0) throw new Error("Missing v134 rehearsal section");
  return sql.slice(startAt + open.length, endAt);
}
