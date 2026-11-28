import { randomUUID } from "node:crypto";
import { resolveConnectionAdmin } from "./sourceConnectionService.js";
import { createClosedSourceTestWorker } from "./sourceProviderTestWorker.js";

// The mounted router still uses its legacy handler. This internal entry has
// no caller in the app and cannot be selected with a request field or header.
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