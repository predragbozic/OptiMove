// Actual closed Undo schema and safe-default runtime; the positive phase exists only in the disposable worker.
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {parseServerUrl} from './support/disposable-db.mjs';
const execute=promisify(execFile);
test('numbered closed Undo preserves native v88 and privately checks candidate-bound commands',{timeout:180000},async()=>{
 parseServerUrl(process.env.DATABASE_URL);
 try{const {stdout}=await execute(process.execPath,['--test','--test-reporter=tap',fileURLToPath(new URL('./support/imports-undo-mounted-worker.mjs',import.meta.url))],{env:Object.fromEntries(Object.entries(process.env).filter(([key])=>key!=='NODE_TEST_CONTEXT')),timeout:170000,maxBuffer:8*1024*1024});assert.match(stdout,/pass 1/);assert.match(stdout,/fail 0/);}
 catch(error){assert.fail((error.stdout||'')+(error.stderr||'')+'\n'+error.message);}
});
