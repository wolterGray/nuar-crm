// Scope, status and segment are independent criteria; each is controlled once.
export function matchesClientListFilters(client, {statusFilter = "all", segmentFilter = "all", isReactivation = false, lastMasterFilter = ""} = {}) {
  // Status
  if (statusFilter !== "all" && client.autoStatus !== statusFilter) {
    return false;
  }

  if (isReactivation && (!client.reactivationEligible || (lastMasterFilter && !client.lastMasters.includes(lastMasterFilter)))) return false;

  // Segment
  if (segmentFilter === "vip" && !client.isVip) return false;
  if (segmentFilter === "note" && !client.hasNote) return false;
  if (segmentFilter === "debt" && !client.hasDebt) return false;
  if (segmentFilter === "packages" && client.packagesCount <= 0) return false;
  if (segmentFilter === "certificates" && client.activeCertificates.length <= 0) return false;
  if (segmentFilter === "inactive_30" && (client.daysAbsent === null || client.daysAbsent <= 30)) return false;
  if (segmentFilter === "inactive_90" && (client.daysAbsent === null || client.daysAbsent <= 90)) return false;
  if (segmentFilter === "new" && client.visitsCount > 0) return false;

  return true;
}
