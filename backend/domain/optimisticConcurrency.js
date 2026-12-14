const getExpectedUpdatedAt = (payload) => {
  const value = payload?.expectedUpdatedAt ?? payload?.updatedAt;
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const staleWriteError = () => {
  const error = new Error(
    'Запись уже была изменена на другом устройстве. Обновите данные и повторите действие.',
  );
  error.code = 'STALE_WRITE';
  error.status = 409;
  return error;
};

const assertRecordVersion = (record, expectedUpdatedAt) => {
  if (!expectedUpdatedAt) return;
  if (!record || new Date(record.updatedAt).getTime() !== expectedUpdatedAt.getTime()) {
    throw staleWriteError();
  }
};

const parseRecordVersion = (value, fieldName = 'expectedUpdatedAt') => {
  if (value === null || value === undefined || value === '') return null;
  const version = (typeof value === 'string' || value instanceof Date)
    ? getExpectedUpdatedAt({expectedUpdatedAt: value})
    : null;
  if (version) return version;
  const error = new Error(`Invalid ${fieldName}`);
  error.status = 400;
  throw error;
};

const getRequestVersion = (req, header = 'x-expected-updated-at') =>
  parseRecordVersion(req?.headers?.[header], `${header} header`);

const assertUpsertRecordVersion = (record, expectedUpdatedAt) => {
  if (expectedUpdatedAt === undefined) return;
  if (expectedUpdatedAt === null) {
    if (record) throw staleWriteError();
    return;
  }
  if (expectedUpdatedAt === '') {
    const error = new Error('Invalid expectedUpdatedAt');
    error.status = 400;
    throw error;
  }
  assertRecordVersion(record, parseRecordVersion(expectedUpdatedAt));
};

async function deleteWithVersion(model, { expectedUpdatedAt, id }) {
  const before = await model.findUnique({ where: { id } });
  if (!before) {
    const error = new Error('Record not found');
    error.status = 404;
    throw error;
  }
  assertRecordVersion(before, expectedUpdatedAt);
  if (!expectedUpdatedAt) return model.delete({where: {id}});

  const deleted = await model.deleteMany({where: {id, updatedAt: expectedUpdatedAt}});
  if (deleted.count !== 1) throw staleWriteError();
  return before;
}

async function updateWithVersion(model, { data, id, payload }) {
  const expectedUpdatedAt = parseRecordVersion(payload?.expectedUpdatedAt ?? payload?.updatedAt);
  if (!expectedUpdatedAt) return model.update({ where: { id }, data });

  const updated = await model.updateMany({
    where: { id, updatedAt: expectedUpdatedAt },
    data,
  });
  if (updated.count !== 1) throw staleWriteError();
  return model.findUnique({ where: { id } });
}

module.exports = {
  assertRecordVersion,
  assertUpsertRecordVersion,
  deleteWithVersion,
  getExpectedUpdatedAt,
  getRequestVersion,
  parseRecordVersion,
  staleWriteError,
  updateWithVersion,
};
