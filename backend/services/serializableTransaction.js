const {setTimeout: delay} = require('node:timers/promises');
const {Prisma} = require('@prisma/client');
const {prisma} = require('./prismaClient');

async function runSerializableTransaction(callback) {
  const attempts = 5;
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await prisma.$transaction(callback, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      });
    } catch (error) {
      if (error?.code !== 'P2034' || attempt >= attempts) throw error;
      await delay(10 * 2 ** (attempt - 1) + Math.random() * 10);
    }
  }
}

module.exports = {runSerializableTransaction};
