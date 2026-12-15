const {spawnSync} = require('child_process');
const fs = require('fs');
const path = require('path');
require('dotenv').config({path: path.join(__dirname, '..', '.env')});

const {
  fileSha256,
  inspectDumpTOC,
  isSafeTestDatabase,
  readBackupManifest,
  recordRestoreDrillSuccess,
  sanitizePostgresUrlForCli,
} = require('../services/backupService');
const {checkDataIntegrity} = require('../services/dataIntegrityService');

const args = process.argv.slice(2);
const explicitFile = args.find((arg) => arg.startsWith('--file='))?.slice(7).trim();
const testDbUrl = args.find((arg) => arg.startsWith('--test-db='))?.slice(10).trim() ?? process.env.TEST_DATABASE_URL;
const backupDir = path.resolve(process.env.BACKUP_DIR || 'backups');
const pgRestoreBin = process.env.PGRESTORE_PATH || 'pg_restore';

const findDump = () => {
  if (explicitFile) return path.resolve(explicitFile);
  if (!fs.existsSync(backupDir)) return null;
  return fs.readdirSync(backupDir)
    .filter((name) => name.startsWith('nuar-crm-') && name.endsWith('.dump'))
    .map((name) => path.join(backupDir, name))
    .sort((left, right) => fs.statSync(right).mtimeMs - fs.statSync(left).mtimeMs)[0];
};

const runRestoreDrill = async (targetDump) => {
  const safety = isSafeTestDatabase(testDbUrl, process.env.DATABASE_URL);
  if (!safety.safe) throw new Error(safety.error);

  const {PrismaClient} = require('@prisma/client');
  const prisma = new PrismaClient({datasources: {db: {url: testDbUrl}}});
  try {
    const [target] = await prisma.$queryRaw`
      SELECT current_database()::text AS name,
        EXISTS (
          SELECT 1 FROM pg_namespace
          WHERE nspname NOT IN ('pg_catalog', 'information_schema', 'public')
            AND nspname NOT LIKE 'pg_%'
        ) OR EXISTS (
          SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public'
        ) OR EXISTS (
          SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public'
        ) AS occupied
    `;
    if (target.name !== safety.databaseName || target.occupied) {
      throw new Error('Restore drill requires an empty database that matches the approved test target');
    }

    console.log(`Restoring into empty test database: ${safety.databaseName}`);
    const restore = spawnSync(pgRestoreBin, [
      '--dbname', sanitizePostgresUrlForCli(testDbUrl),
      '--single-transaction', '--no-owner', '--no-acl', '--exit-on-error', targetDump,
    ], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']});
    if (restore.error || restore.status !== 0) {
      throw new Error(restore.error?.message || restore.stderr || `pg_restore failed with code ${restore.status}`);
    }

    const [users, clients, services, visits, integrity] = await Promise.all([
      prisma.user.count(),
      prisma.client.count(),
      prisma.service.count(),
      prisma.visit.count(),
      checkDataIntegrity(prisma),
    ]);
    console.log(JSON.stringify({users, clients, services, visits, integrity: integrity.summary}, null, 2));
    if (users === 0 || services === 0) throw new Error('Essential tables are empty after restore');
    if (!integrity.healthy) throw new Error('Critical CRM data integrity issues found after restore');

    recordRestoreDrillSuccess(backupDir, {databaseName: safety.databaseName, dumpFile: targetDump});
    console.log('Restore drill passed.');
  } finally {
    await prisma.$disconnect();
  }
};

async function main() {
  const targetDump = findDump();
  if (!targetDump) throw new Error(`No dump found in ${backupDir}`);
  const toc = inspectDumpTOC(targetDump, pgRestoreBin);
  if (!toc.valid) throw new Error(`Archive verification failed: ${toc.error}`);
  const manifest = readBackupManifest(targetDump);
  if (manifest && (manifest.sizeBytes !== fs.statSync(targetDump).size || manifest.sha256 !== fileSha256(targetDump))) {
    throw new Error('Dump does not match the recorded size and SHA-256');
  }
  console.log(`Archive verified: ${path.basename(targetDump)} (${toc.entryCount} objects)`);
  if (testDbUrl) await runRestoreDrill(targetDump);
  else console.log('Set TEST_DATABASE_URL to run a restore drill into an empty test database.');
}

main().catch((error) => {
  console.error(`Backup verification failed: ${error.message}`);
  process.exitCode = 1;
});
