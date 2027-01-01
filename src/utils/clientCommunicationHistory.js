import {makeClientIdentityResolver} from "./clientLifecycle.js";
const hasId = value => value !== null && value !== undefined && String(value).trim() !== "";

// Historical messages may store the profile link at either level. Never fall
// back to a name when an explicit ID is present or conflicts with another ID.
export function getClientCommunicationHistory(log = [], clients = [], clientId) {
  if (!hasId(clientId)) return [];
  const resolver = makeClientIdentityResolver(clients);
  return log.filter(entry => {
    const top = entry.clientId;
    const nested = entry.payload?.clientId;
    if (hasId(top) && hasId(nested) && String(top) !== String(nested)) return false;
    const id = hasId(top) ? top : nested;
    if (hasId(id)) return String(id) === String(clientId);
    return resolver({clientName:entry.clientName ?? entry.payload?.clientName}) === `id:${clientId}`;
  });
}
