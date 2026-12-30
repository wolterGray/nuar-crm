// Couples services have a client price and a separate payroll basis. The basis
// is the individual classic massage of the same duration in the CRM catalogue.
// Never derive it from a split of the couple's bill or from a website fallback.
const normalize = (value) => String(value ?? '').trim().toLowerCase()
  .normalize('NFD').replace(/\p{Diacritic}/gu, '').replaceAll('ł', 'l').replace(/\s+/g, ' ');
const list = (value) => Array.isArray(value) ? value : [];
const payloadOf = (record) => record?.payload && typeof record.payload === 'object' && !Array.isArray(record.payload) ? record.payload : {};
const positiveMoney = (value) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number * 100) / 100 : null;
};
const conflict = (message) => Object.assign(new Error(message), {status: 422});

const classicService = (service) => {
  const payload = payloadOf(service);
  if (['архив', 'архивирован', 'удален', 'пауза', 'archived', 'deleted', 'inactive', 'paused'].includes(normalize(service.status ?? payload.status))) return false;
  if (payload.archived === true || payload.isArchived === true || payload.active === false || payload.isParallel === true || Number(payload.parallelParticipants) > 1) return false;
  if (list(payload.comboItems).length) return false;
  const name = normalize(service.name ?? payload.name);
  // Match the exact basic service, not children's massage, rituals or packages.
  return /^(masaz klasyczny|classic(?:al)? massage|классическии массаж|класичнии масаж)(?:\s*\((?:top[- ]?)?master\))?$/.test(name);
};

const assignmentPriority = (service, employee) => {
  const payload = payloadOf(service);
  const ids = list(payload.assignedEmployeeIds ?? payload.employeeIds).map(String);
  const names = list(payload.assignedEmployeeNames ?? payload.employeeNames).map(normalize);
  const employeeNames = [employee.name, ...list(payloadOf(employee).aliases)].map(normalize);
  // Explicit catalogue assignments take precedence over names and legacy lists.
  if (ids.length) return ids.includes(String(employee.id)) ? 2 : 0;
  if (names.length) return names.some((name) => employeeNames.includes(name)) ? 2 : 0;
  const employeeServices = list(employee.services ?? payloadOf(employee).serviceIds).map(String);
  if (employeeServices.includes(String(service.id))) return 2;
  // Unassigned services are available to everyone, but an unassigned Top Master
  // tariff must not be used for a regular therapist, or vice versa.
  const isTopService = /\(top[- ]?master\)$/.test(normalize(service.name));
  const isTopEmployee = /\btop\b/.test(normalize(`${employee.name} ${employee.role ?? ''}`));
  return isTopService === isTopEmployee ? 1 : 0;
};

const pricesForDuration = (service, duration) => {
  const payload = payloadOf(service);
  const variants = Array.isArray(service.variants) ? service.variants : list(payload.variants);
  if (variants.length) return variants.filter((variant) => Number(variant.duration) === duration)
    .map((variant) => positiveMoney(variant.price)).filter((price) => price !== null);
  if (Number(service.durationMin ?? payload.durationMin ?? payload.duration) === duration) {
    const price = positiveMoney(service.price ?? payload.price);
    return price === null ? [] : [price];
  }
  return [];
};

const resolvePairPayrollBasis = (services, employee, rawDuration) => {
  const duration = Number(rawDuration);
  if (!Number.isInteger(duration) || duration <= 0) throw conflict('Укажите длительность парного массажа для расчёта мастеров.');
  const matches = services.filter(classicService).map((service) => ({
    priority: assignmentPriority(service, employee),
    prices: pricesForDuration(service, duration),
  })).filter((candidate) => candidate.priority > 0);
  const priority = Math.max(0, ...matches.map((candidate) => candidate.priority));
  const prices = [...new Set(matches.filter((candidate) => candidate.priority === priority).flatMap((candidate) => candidate.prices))];
  if (prices.length !== 1) throw conflict(
    `Не удалось однозначно определить обычный тариф мастера ${employee.name} на ${duration} мин. Проверьте назначение и цену классического массажа в каталоге услуг.`,
  );
  return prices[0];
};

module.exports = {resolvePairPayrollBasis};
