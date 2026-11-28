import { randomUUID } from "node:crypto";
import { resolveConnectionAdmin } from "./sourceConnectionService.js";
import { createClosedSourceTestWorker } from "./sourceProviderTestWorker.js";

// The server-owned route switch selects this entry by the database epoch. It has
// no request-controlled selector.
export function createSourceProviderTestEntry(options = {}) {
  if (options.enabled !== true) return async () => ({status:"disabled"});
  const worker = createClosedSourceTestWorker({...options,persistedBasis:true});
  return async req => {
    if (req?.params?.source !== "gpexe" || !req.user || !req.sessionToken) return {status:"missing"};
    const context = await resolveConnectionAdmin(req);
    if (!context) return {status:"missing"};
    return worker({
      context,sessionToken:req.sessionToken,connectionId:req.params.id,attemptId:randomUUID(),
    });
  };
}