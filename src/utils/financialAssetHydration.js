// Display normalization only. Ledger amounts, IDs, discounts and balances stay
// exactly as returned by the financial API.
const label = (value) => typeof value === "string" ? value.trim() : typeof value?.name === "string" ? value.name.trim() : "";
const firstLabel = (...values) => values.map(label).find(Boolean) || "";
const byId = (rows) => new Map((rows || []).filter(row => row?.id != null).map(row => [String(row.id), row]));
const match = (map, id) => id == null ? undefined : map.get(String(id));

export function normalizeFinancialAssets({packages = [], clientPackages = [], certificates = [], clients = []}) {
  const people = byId(clients);
  const catalog = byId(packages);
  return {
    clientPackages: clientPackages.map(item => {
      const clientName = firstLabel(item.clientName, item.client, item.payload?.clientName,
        item.payload?.client, match(people, item.clientId));
      const pkg = match(catalog, item.packageId);
      return {
        ...item,
        client: clientName,
        clientName: clientName || item.clientName,
        packageName: firstLabel(item.packageName, item.name, item.payload?.packageName, item.payload?.name, pkg),
        service: firstLabel(item.service, item.payload?.service, pkg?.service),
      };
    }),
    certificates: certificates.map(item => {
      const clientName = firstLabel(item.clientName, item.client, item.payload?.clientName,
        item.payload?.client, match(people, item.clientId));
      const recipientName = firstLabel(item.recipientName, item.recipient, item.payload?.recipientName,
        item.payload?.recipient, match(people, item.recipientId));
      return {...item, client:clientName, clientName:clientName || item.clientName, recipient:recipientName, recipientName:recipientName || item.recipientName};
    }),
  };
}

export function fillMissingAssetClientNames(records, clients, {certificate = false} = {}) {
  const people = byId(clients);
  let changed = false;
  const next = records.map(item => {
    const clientName = firstLabel(item.clientName, item.client, match(people, item.clientId));
    const recipientName = certificate ? firstLabel(item.recipientName, item.recipient, match(people, item.recipientId)) : "";
    const clientMissing = Boolean(clientName && !label(item.clientName) && !label(item.client));
    const recipientMissing = Boolean(certificate && recipientName && !label(item.recipientName) && !label(item.recipient));
    if (!clientMissing && !recipientMissing) return item;
    changed = true;
    return {...item, ...(clientMissing ? {client:clientName,clientName} : {}),
      ...(recipientMissing ? {recipient:recipientName,recipientName} : {})};
  });
  return changed ? next : records;
}
