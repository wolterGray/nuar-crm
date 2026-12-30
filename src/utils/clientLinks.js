export const normalizeClientName = (value) =>
  String(value ?? "")
    .trim()
    .toLowerCase()
    .replaceAll("ё", "е");

export const findClientById = (clients = [], clientId) => {
  if (clientId === undefined || clientId === null || clientId === "") {
    return null;
  }

  return (
    clients.find((client) => String(client.id) === String(clientId)) ?? null
  );
};

export const findClientByName = (clients = [], name) => {
  const normalizedName = normalizeClientName(name);

  if (!normalizedName) {
    return null;
  }

  const matches = clients.filter(client => normalizeClientName(client.name) === normalizedName);
  return matches.length === 1 ? matches[0] : null;
};

export const resolveClientName = (clients = [], record = {}) => {
  const linkedClient = findClientById(clients, record.clientId);

  if (linkedClient) {
    return linkedClient.name;
  }

  return String(record.client ?? record.clientName ?? "").trim();
};

export const resolveClientId = (clients = [], record = {}) => {
  const linkedClient = record.clientId !== undefined && record.clientId !== null && record.clientId !== ""
    ? findClientById(clients, record.clientId)
    : findClientByName(clients, record.client ?? record.clientName);

  return linkedClient ? linkedClient.id : "";
};

export const attachClientLink = (clients = [], record = {}) => {
  const clientName = resolveClientName(clients, record);
  const clientId = resolveClientId(clients, {...record, client: clientName});

  return {
    ...record,
    client: clientName,
    ...(clientId ? {clientId} : {}),
  };
};

export const linkRecordToClient = (record, client) => {
  if (!client) {
    return record;
  }

  return {
    ...record,
    client: client.name,
    clientId: client.id,
  };
};

export const matchesClientRecord = (record, clients = [], clientRef) => {
  const client =
    typeof clientRef === "object" && clientRef !== null
      ? clientRef
      : findClientByName(clients, clientRef);
  const clientName =
    typeof clientRef === "string"
      ? clientRef
      : client?.name ?? record?.client ?? "";

  if (client?.id && record?.clientId !== undefined && record?.clientId !== null && record?.clientId !== "") {
    return String(record.clientId) === String(client.id);
  }
  // With no explicit ID, an ambiguous shared name must not transfer assets/history.
  if (clients.filter(item=>normalizeClientName(item.name)===normalizeClientName(clientName)).length>1) return false;

  return (
    normalizeClientName(record?.client) === normalizeClientName(clientName)
  );
};

export const migrateClientLinks = (
  clients = [],
  {
    visits = [],
    calendarEntries = [],
    clientPackages = [],
    certificates = [],
  } = {},
) => ({
  visits: visits.map((visit) => attachClientLink(clients, visit)),
  calendarEntries: calendarEntries.map((entry) =>
    entry.kind === "visit" ? attachClientLink(clients, entry) : entry,
  ),
  clientPackages: clientPackages.map((packageItem) =>
    attachClientLink(clients, packageItem),
  ),
  certificates: certificates.map((certificate) => {
    const linkedBuyer = attachClientLink(clients, {
      client: certificate.client,
      clientId: certificate.clientId,
    });
    const linkedRecipient = certificate.recipient
      ? attachClientLink(clients, {
          client: certificate.recipient,
          clientId: certificate.recipientId,
        })
      : linkedBuyer;

    return {
      ...certificate,
      client: linkedBuyer.client,
      ...(linkedBuyer.clientId ? {clientId: linkedBuyer.clientId} : {}),
      recipient: linkedRecipient.client,
      ...(linkedRecipient.clientId
        ? {recipientId: linkedRecipient.clientId}
        : {}),
    };
  }),
});

export const migrateCrmSnapshot = (snapshot = {}) => {
  const clients = Array.isArray(snapshot.clients) ? snapshot.clients : [];
  const visits = Array.isArray(snapshot.visits) ? snapshot.visits : [];
  const calendarEntries = Array.isArray(snapshot.calendarEntries)
    ? snapshot.calendarEntries
    : [];
  const clientPackages = Array.isArray(snapshot.clientPackages)
    ? snapshot.clientPackages
    : [];
  const certificates = Array.isArray(snapshot.certificates)
    ? snapshot.certificates
    : [];
  const migrated = migrateClientLinks(clients, {
    visits,
    calendarEntries,
    clientPackages,
    certificates,
  });

  return {
    ...snapshot,
    clients,
    ...migrated,
  };
};

export const remapClientRecords = (
  records = [],
  clients = [],
  previousClient,
  nextClient,
  {visitOnly = false} = {},
) =>
  records.map((record) => {
    if (visitOnly && record.kind && record.kind !== "visit") {
      return record;
    }

    if (!matchesClientRecord(record, clients, previousClient ?? nextClient)) {
      return record;
    }

    return linkRecordToClient(record, nextClient);
  });
