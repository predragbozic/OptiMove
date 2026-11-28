import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { startServer } from "./support/permission-roles-world.mjs";

const predecessor = "55760e899d31f2610403e10c7af5a75ae92ab460";

test("the real pool tags each new connection while the archived pool preserves its explicit name",async () => {
  const lab = await createPagesDatabase({ through:"202612271000",label:"db_pool_build_tag" });
  const priorEnvironment = Object.fromEntries([
    "DATABASE_URL","PGAPPNAME","PGOPTIONS","OPTIMOVE_DB_BUILD_TAGS","RENDER_GIT_COMMIT",
  ].map(key=>[key,process.env[key]]));
  let current;
  let archived;
  try {
    delete process.env.PGAPPNAME;
    delete process.env.PGOPTIONS;
    process.env.OPTIMOVE_DB_BUILD_TAGS="true";
    const build=execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim();
    process.env.RENDER_GIT_COMMIT=build;
    const tag="optimove-sources-build:"+build;
    current=await startServer(lab.url);
    const health=await current.api(null,"/api/health");
    assert.equal(health.status,200);
    assert.equal(health.body.commit,build);
    const borrowers=[];
    try {
      borrowers.push(await current.pool.connect());
      borrowers.push(await current.pool.connect());
      for(const borrower of borrowers) {
        const {rows:[row]}=await borrower.query("select current_setting('application_name') as name,pg_backend_pid() as pid");
        assert.equal(row.name,tag);
        assert.equal((await lab.client.query("select application_name from pg_stat_activity where pid=$1",[row.pid])).rows[0].application_name,tag);
      }
    } finally {
      for(const borrower of borrowers) borrower.release();
    }
    assert.equal((await current.api(null,"/api/training-load/sources/gpexe/connections")).status,401);

    const location=process.env.OPTIMOVE_POOL_BUILD_TAGS_PREVIOUS_SERVER;
    if (location) {
      assert.equal(execFileSync("git",["-C",location,"rev-parse","HEAD"],{encoding:"utf8"}).trim(),predecessor);
      const {startServer:startPrevious}=await import(pathToFileURL(path.join(location,"backend/tests/support/permission-roles-world.mjs")).href);
      process.env.RENDER_GIT_COMMIT=predecessor;
      const explicit=new URL(lab.url);
      explicit.searchParams.set("application_name","existing-operator-name");
      archived=await startPrevious(explicit.href);
      assert.equal((await archived.pool.query("select current_setting('application_name') as name")).rows[0].name,"existing-operator-name");
      assert.equal((await archived.api(null,"/api/training-load/sources/gpexe/connections")).status,401);
    }
  } finally {
    await archived?.stop();
    await current?.stop();
    for (const [key,value] of Object.entries(priorEnvironment)) {
      if (value === undefined) delete process.env[key];
      else process.env[key]=value;
    }
    await lab.drop();
  }
});
