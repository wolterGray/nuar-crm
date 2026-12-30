const {randomUUID} = require('crypto');
const {spawnSync} = require('child_process');
const fs = require('fs');
const path = require('path');
require('dotenv').config({path: path.join(__dirname, '..', '.env')});

const {
  applyTieredRetentionPolicy,
  getBackupRetentionLimits,
  fileSha256,
  inspectDumpTOC,
  mirrorBackupFile,
  sanitizePostgresUrlForCli,
  writeBackupManifest,
} = require('../services/backupService');

const tag = process.argv.slice(2).find((arg) => arg.startsWith('--tag='))?.slice(6).trim() ?? 'scheduled';
const backupDir = path.resolve(process.env.BACKUP_DIR || 'backups');
const pgDumpBin = process.env.PGDUMP_PATH || 'pg_dump';
const pgRestoreBin = process.env.PGRESTORE_PATH || 'pg_restore';
const databaseUrl = process.env.DATABASE_URL;
const retentionLimits = getBackupRetentionLimits();
const mirrorDir = String(process.env.BACKUP_MIRROR_DIR || '').trim();

const createBackup = () => {
  if (!databaseUrl) throw new Error('DATABASE_URL is required to create a database backup.');
  if (!/^[a-z0-9_-]+$/i.test(tag)) throw new Error('Invalid backup tag');

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outputFile = path.join(backupDir, `nuar-crm-${tag}-${timestamp}-${randomUUID()}.dump`);
  const temporaryFile = `${outputFile}.partial`;
  fs.mkdirSync(backupDir, {mode: 0o700, recursive: true});
  fs.closeSync(fs.openSync(temporaryFile, 'wx', 0o600));
  try {
    console.log(`[backup] Creating PostgreSQL dump [tag: ${tag}]...`);
    const result = spawnSync(pgDumpBin, [
      '--dbname', sanitizePostgresUrlForCli(databaseUrl),
      '--format=custom', '--no-owner', '--no-acl', '--file', temporaryFile,
    ], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']});
    if (result.error || result.status !== 0) {
      throw new Error(result.error?.message || result.stderr || `pg_dump exited with code ${result.status}`);
    }

    const toc = inspectDumpTOC(temporaryFile, pgRestoreBin);
    if (!toc.valid) throw new Error(`Dump verification failed: ${toc.error}`);
    const metadata = {
      createdAt: new Date().toISOString(),
      entryCount: toc.entryCount,
      file: path.basename(outputFile),
      sha256: fileSha256(temporaryFile),
      sizeBytes: fs.statSync(temporaryFile).size,
      tag,
    };
    writeBackupManifest(outputFile, metadata);
    fs.renameSync(temporaryFile, outputFile);
    console.log(`Verified ${metadata.file} (${metadata.sizeBytes} bytes, ${metadata.entryCount} objects)`);

    if (mirrorDir) {
      const mirrored = mirrorBackupFile(outputFile, mirrorDir, metadata);
      applyTieredRetentionPolicy(path.resolve(mirrorDir), retentionLimits);
      console.log(`Verified backup mirror: ${mirrored.path}`);
    }
    const retention = applyTieredRetentionPolicy(backupDir, retentionLimits);
    console.log(`[retention] Retaining ${retention.kept.length} backup(s) (daily: ${retentionLimits.dailyDays} days, predeploy: ${retentionLimits.predeployCount})`);
  } finally {
    fs.rmSync(temporaryFile, {force: true});
  }
};

try {
  createBackup();
} catch (error) {
  console.error(`Backup failed: ${error.message}`);
  process.exitCode = 1;
}
