import { readFile } from "node:fs/promises";

export const readBasisRunbook = name => readFile(new URL(
  `../../../docs/runbooks/sources-provider-v122-${name}.sql`,import.meta.url,
),"utf8");
