// How many PostgreSQL connections one server process may hold at once.
// Every server process (each Render service, and both instances of one
// service for the minute a deploy overlaps them) shares the database's own
// connection limit - on Supabase the pooler's Pool Size, 15 in session mode
// (owner, 2026-10-17: two services hit it). PG_POOL_MAX sets the size per
// process; without it the pool keeps pg's own default of 10.
//
// At least 3: the Builder admits floor((max - 1) / 2) group-plan writes at
// once (routes/builder.js, each holds two connections and one stays spare),
// so 1 or 2 would refuse every such write as builderBusy. Each admitted one
// more needs two more connections: 3-4 admit one, 5-6 two, 10 four.
export const DEFAULT_POOL_MAX = 10;
export const MIN_POOL_MAX = 3;
export const MAX_POOL_MAX = 50;

export function poolMaxFromEnv(env = process.env) {
  const raw = env.PG_POOL_MAX;
  if (raw === undefined || raw === "") return DEFAULT_POOL_MAX;
  // Digits only: no sign, space, exponent or hex spelling.
  const value = /^[0-9]{1,2}$/.test(raw) ? Number(raw) : NaN;
  if (!(value >= MIN_POOL_MAX && value <= MAX_POOL_MAX)) {
    throw new Error("PG_POOL_MAX must be an integer between 3 and 50.");
  }
  return value;
}

// An opt-in deployment tag for operational pool inventory. PostgreSQL stores
// up to 63 bytes in application_name, exactly this prefix plus a full SHA.
export function poolApplicationNameFromEnv(env = process.env) {
  const setting = env.OPTIMOVE_DB_BUILD_TAGS;
  if (setting === undefined || setting === "" || setting === "false") return undefined;
  if (setting !== "true") throw new Error("OPTIMOVE_DB_BUILD_TAGS must be true or false.");

  const build = env.RENDER_GIT_COMMIT;
  if (typeof build !== "string" || !/^[0-9a-f]{40}$/.test(build)) {
    throw new Error("Database build tagging requires the full lowercase Render build SHA.");
  }
  const name = "optimove-sources-build:" + build;
  let url;
  try {
    url = new URL(env.DATABASE_URL);
    if (!["postgres:","postgresql:"].includes(url.protocol)) throw new Error();
  } catch {
    // Do not attach the URL or its parse error to a startup message.
    throw new Error("Database build tagging requires a PostgreSQL connection URL.");
  }

  const configured = url.searchParams.getAll("application_name");
  if (configured.length === 0 && env.PGAPPNAME) configured.push(env.PGAPPNAME);
  configured.push(...url.searchParams.getAll("fallback_application_name"));
  const startupOptions = url.searchParams.getAll("options");
  if (startupOptions.length === 0 && env.PGOPTIONS) startupOptions.push(env.PGOPTIONS);
  if (configured.some(value => value !== name) || startupOptions.some(value => /application[_-]name\s*=/i.test(value))) {
    throw new Error("Database build tagging conflicts with an existing application_name setting.");
  }
  return name;
}
