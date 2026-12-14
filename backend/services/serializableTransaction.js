const {setTimeout: delay} = require('node:timers/promises');
const {Prisma} = require('@prisma/client');
const {prisma} = require('./prismaClient');

async function runSerializableTransaction(callback, database = prisma) {
  const attempts = 7;
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await database.$transaction(callback, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      });
    } catch (error) {
      if (error?.code !== 'P2034' || attempt >= attempts) throw error;
      const backoff = Math.min(20 * 2 ** (attempt - 1), 250);
      await delay(backoff / 2 + Math.random() * backoff / 2);
    }
  }
}

module.exports = {runSerializableTransaction};
