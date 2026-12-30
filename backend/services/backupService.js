const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {spawnSync} = require('child_process');

const PGDUMP_MAGIC = Buffer.from('PGDMP');
const RESTORE_DRILL_METADATA_FILE = 'latest-restore-drill.json';

const cleanString = (value) => String(value ?? '').trim();

const fileSha256 = (filePath) => {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  try {
    let bytesRead = 0;
    do {
      bytesRead = fs.readSync(fd, buffer, 0, buffer.length, null);
      if (bytesRead > 0) hash.update(buffer.subarray(0, bytesRead));
    } while (bytesRead > 0);
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
};

const mirrorBackupFile = (sourcePath, mirrorDir, metadata = null) => {
  if (!fs.existsSync(sourcePath)) throw new Error(`Backup source does not exist: ${sourcePath}`);
  const targetDir = path.resolve(mirrorDir);
  const targetPath = path.join(targetDir, path.basename(sourcePath));
  fs.mkdirSync(targetDir, {mode: 0o700, recursive: true});
  if (path.dirname(fs.realpathSync(sourcePath)) === fs.realpathSync(targetDir)) {
    throw new Error('Backup mirror must differ from the local backup path');
  }
  const temporaryPath = `${targetPath}.partial-${process.pid}`;
  try {
    fs.copyFileSync(sourcePath, temporaryPath);
    fs.chmodSync(temporaryPath, 0o600);
    const sourceSize = fs.statSync(sourcePath).size;
    const mirroredSize = fs.statSync(temporaryPath).size;
    const sourceSha256 = fileSha256(sourcePath);
    const mirroredSha256 = fileSha256(temporaryPath);
    if (sourceSize !== mirroredSize || sourceSha256 !== mirroredSha256) {
      throw new Error('Backup mirror verification failed');
    }
    if (metadata) {
      if (metadata.sha256 !== mirroredSha256 || metadata.sizeBytes !== mirroredSize) {
        throw new Error('Mirrored backup differs from the verified dump');
      }
      writeBackupManifest(targetPath, metadata);
    }
    fs.renameSync(temporaryPath, targetPath);
    return {path: targetPath, sha256: mirroredSha256, size: mirroredSize, valid: true};
  } catch (error) {
    try { fs.unlinkSync(temporaryPath); } catch { /* no partial file to remove */ }
    throw error;
  }
};

/**
 * Validates the binary header of a PostgreSQL custom-format dump.
 */
const validateDumpHeader = (filePath) => {
  if (!fs.existsSync(filePath)) {
    return {valid: false, error: 'File does not exist', size: 0};
  }

  const stat = fs.statSync(filePath);
  if (stat.size < 5) {
    return {valid: false, error: 'File is too small to be a valid PostgreSQL dump', size: stat.size};
  }

  const fd = fs.openSync(filePath, 'r');
  const buffer = Buffer.alloc(5);
  try {
    fs.readSync(fd, buffer, 0, 5, 0);
  } finally {
    fs.closeSync(fd);
  }

  const matchesMagic = buffer.equals(PGDUMP_MAGIC);
  if (!matchesMagic) {
    return {
      error: `Invalid dump header: expected 'PGDMP', received '${buffer.toString('ascii')}'`,
      size: stat.size,
      valid: false,
    };
  }

  return {size: stat.size, valid: true};
};

/**
 * Validates the Table of Contents (TOC) of a dump using pg_restore --list.
 */
const inspectDumpTOC = (filePath, pgRestoreBin = process.env.PGRESTORE_PATH || 'pg_restore') => {
  const headerCheck = validateDumpHeader(filePath);
  if (!headerCheck.valid) {
    return {entryCount: 0, error: headerCheck.error, valid: false};
  }

  const result = spawnSync(pgRestoreBin, ['--list', filePath], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (result.error || result.status !== 0) {
    return {
      entryCount: 0,
      error: result.error?.message || result.stderr || `pg_restore --list failed with code ${result.status}`,
      valid: false,
    };
  }

  const lines = (result.stdout || '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith(';'));

  return {
    entryCount: lines.length,
    sampleEntries: lines.slice(0, 5),
    valid: lines.length > 0,
    ...(lines.length === 0 ? {error: 'Archive table of contents is empty'} : {}),
  };
};

const backupManifestPath = (dumpPath) => `${dumpPath}.json`;

const writeBackupManifest = (dumpPath, metadata) => {
  const manifestPath = backupManifestPath(dumpPath);
  const temporaryPath = `${manifestPath}.partial-${process.pid}`;
  try {
    fs.writeFileSync(temporaryPath, `${JSON.stringify(metadata, null, 2)}\n`, {mode: 0o600});
    fs.renameSync(temporaryPath, manifestPath);
  } finally {
    fs.rmSync(temporaryPath, {force: true});
  }
};

const readBackupManifest = (dumpPath) => {
  const manifestPath = backupManifestPath(dumpPath);
  if (!fs.existsSync(manifestPath)) return null;
  try {
    const metadata = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (
      metadata.file === path.basename(dumpPath) &&
      Number.isSafeInteger(metadata.entryCount) && metadata.entryCount > 0 &&
      Number.isSafeInteger(metadata.sizeBytes) && metadata.sizeBytes > PGDUMP_MAGIC.length &&
      /^[a-f0-9]{64}$/.test(metadata.sha256)
    ) return metadata;
  } catch {
    // Treat a damaged manifest as invalid.
  }
  throw new Error('Backup verification metadata is invalid');
};

/**
 * Applies retention policy, deleting oldest dump files beyond maxKeep.
 */
const applyRetentionPolicy = (backupDir, {maxKeep = 14} = {}) => {
  if (!fs.existsSync(backupDir)) return {deleted: [], kept: []};

  const files = fs
    .readdirSync(backupDir)
    .filter((f) => f.startsWith('nuar-crm-') && (f.endsWith('.dump') || f.endsWith('.sql')))
    .map((f) => {
      const fullPath = path.join(backupDir, f);
      const stat = fs.statSync(fullPath);
      return {mtime: stat.mtimeMs, name: f, path: fullPath, size: stat.size};
    })
    .sort((a, b) => b.mtime - a.mtime);

  const kept = files.slice(0, maxKeep);
  const toDelete = files.slice(maxKeep);

  const deleted = [];
  for (const file of toDelete) {
    try {
      fs.unlinkSync(file.path);
      deleted.push(file.name);
      fs.rmSync(backupManifestPath(file.path), {force: true});
    } catch (err) {
      console.error(`[backupRetention] Failed to delete old dump ${file.name}:`, err.message);
    }
  }

  return {
    deleted,
    kept: kept.map((k) => k.name),
  };
};

// Keep independent daily history so a burst of deployments cannot evict it.
const backupClass = (name) => /^nuar-crm-(?:daily|scheduled)-/.test(name) ? 'daily'
  : /^nuar-crm-pre-(?:deploy|migration)-/.test(name) ? 'predeploy' : 'other';
const backupDay = (file) => file.name.match(/^nuar-crm-(?:daily|scheduled)-(\d{4}-\d{2}-\d{2})/)?.[1]
  || new Date(file.mtime).toISOString().slice(0, 10);
const assertRetentionLimit = (value) => {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error('Invalid backup retention count');
};
const getBackupRetentionLimits = (env = process.env) => {
  const dailyDays = Number(env.BACKUP_DAILY_RETENTION_DAYS || 30);
  const predeployCount = Number(env.BACKUP_PREDEPLOY_RETENTION_COUNT || env.BACKUP_RETENTION_COUNT || 14);
  assertRetentionLimit(dailyDays);
  assertRetentionLimit(predeployCount);
  return {dailyDays, predeployCount};
};
const listBackupDumps = (backupDir) => fs.readdirSync(backupDir, {withFileTypes: true})
  .filter((entry) => entry.isFile() && entry.name.startsWith('nuar-crm-') && entry.name.endsWith('.dump'))
  .map(({name}) => {
    const fullPath = path.join(backupDir, name);
    const stat = fs.statSync(fullPath);
    return {mtime: stat.mtime, name, path: fullPath, size: stat.size};
  }).sort((a, b) => b.mtime.getTime() - a.mtime.getTime() || b.name.localeCompare(a.name));
const applyTieredRetentionPolicy = (backupDir, limits = getBackupRetentionLimits()) => {
  const {dailyDays, predeployCount} = limits;
  assertRetentionLimit(dailyDays);
  assertRetentionLimit(predeployCount);
  if (!fs.existsSync(backupDir)) return {deleted: [], kept: []};
  const files = listBackupDumps(backupDir);
  const days = [...new Set(files.filter(f => backupClass(f.name) === 'daily').map(backupDay))].sort().reverse();
  const protectedDays = new Set(days.slice(0, dailyDays));
  const protectedDeploys = new Set(files.filter(f => backupClass(f.name) === 'predeploy').slice(0, predeployCount).map(f => f.name));
  const deleted = [], kept = [];
  for (const file of files) {
    const kind = backupClass(file.name);
    const protect = kind === 'daily' ? protectedDays.has(backupDay(file))
      : kind === 'predeploy' ? protectedDeploys.has(file.name) : true;
    if (protect) { kept.push(file.name); continue; }
    try {
      fs.unlinkSync(file.path);
      deleted.push(file.name);
      fs.rmSync(backupManifestPath(file.path), {force: true});
    } catch (error) {
      // A failure is visible to the backup job; do not claim retention succeeded.
      throw new Error(`Failed to prune old backup ${file.name}: ${error.message}`, {cause:error});
    }
  }
  return {deleted, kept};
};

/**
 * Returns latest backup health status.
 */
const summarizeBackup = (latest, {now, staleAfterHours, verifyChecksum}) => {
  const headerCheck = validateDumpHeader(latest.path);
  const ageHours = Math.max(0, (now.getTime() - latest.mtime.getTime()) / (60 * 60 * 1000));
  let metadata = null;
  let validationError = headerCheck.error || null;
  if (!validationError) {
    try {
      metadata = readBackupManifest(latest.path);
      if (!metadata) validationError = 'Backup verification metadata is missing';
      else if (latest.size !== metadata.sizeBytes) validationError = 'Backup file size differs from verified size';
      else if (verifyChecksum && fileSha256(latest.path) !== metadata.sha256) validationError = 'Backup SHA-256 differs from the verified checksum';
    } catch (error) { validationError = error.message; }
  }
  return {
    ageHours: Number(ageHours.toFixed(1)), createdAt: latest.mtime.toISOString(),
    entryCount: Number(metadata?.entryCount) || null, isValid: !validationError,
    isStale: ageHours > staleAfterHours, name: latest.name, sizeBytes: latest.size,
    sizeFormatted: `${(latest.size / (1024 * 1024)).toFixed(2)} MB`, validationError,
  };
};
const getBackupStatus = (backupDir, {now = new Date(), staleAfterHours = 30, verifyChecksum = false} = {}) => {
  const limits = getBackupRetentionLimits();
  const emptyDaily = {available: false, healthy: false, count: 0, days: 0, latest: null, targetDays: limits.dailyDays};
  const empty = {available: false, count: 0, healthy: false, daily: emptyDaily, predeployCount: 0, predeployTarget: limits.predeployCount};
  if (!fs.existsSync(backupDir)) return {...empty, error: 'Backup directory does not exist'};
  const files = listBackupDumps(backupDir);
  if (!files.length) return {...empty, message: 'No backups found'};
  const options = {now, staleAfterHours, verifyChecksum};
  const latest = summarizeBackup(files[0], options);
  const dailyFiles = files.filter(f => backupClass(f.name) === 'daily');
  const dailyLatest = !dailyFiles.length ? null : files[0].name === dailyFiles[0].name ? latest : summarizeBackup(dailyFiles[0], options);
  return {
    available: true, count: files.length, healthy: latest.isValid && !latest.isStale, latest,
    staleAfterHours,
    daily: {
      available: !!dailyLatest, healthy: !!dailyLatest?.isValid && !dailyLatest.isStale,
      count: dailyFiles.length, days: new Set(dailyFiles.map(backupDay)).size,
      latest: dailyLatest, targetDays: limits.dailyDays,
    },
    predeployCount: files.filter(f => backupClass(f.name) === 'predeploy').length,
    predeployTarget: limits.predeployCount,
  };
};

const getRestoreDrillStatus = (backupDir, {now = new Date(), staleAfterDays = 35} = {}) => {
  const metadataPath = path.join(backupDir, RESTORE_DRILL_METADATA_FILE);
  try {
    const metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
    const completedAt = new Date(metadata.completedAt);
    if (!Number.isFinite(completedAt.getTime()) || metadata.success !== true) {
      return {available: false, healthy: false};
    }
    const ageDays = Math.max(0, (now.getTime() - completedAt.getTime()) / (24 * 60 * 60 * 1000));
    return {
      ageDays: Number(ageDays.toFixed(1)),
      available: true,
      completedAt: completedAt.toISOString(),
      databaseName: cleanString(metadata.databaseName) || null,
      healthy: ageDays <= staleAfterDays,
      isStale: ageDays > staleAfterDays,
      staleAfterDays,
    };
  } catch {
    return {available: false, healthy: false};
  }
};

const recordRestoreDrillSuccess = (backupDir, details) => {
  fs.mkdirSync(backupDir, {recursive: true});
  const metadataPath = path.join(backupDir, RESTORE_DRILL_METADATA_FILE);
  const temporaryPath = `${metadataPath}.partial-${process.pid}`;
  const payload = {
    completedAt: new Date().toISOString(),
    databaseName: cleanString(details?.databaseName),
    dumpFile: path.basename(cleanString(details?.dumpFile)),
    success: true,
  };
  fs.writeFileSync(temporaryPath, `${JSON.stringify(payload, null, 2)}\n`, {mode: 0o600});
  fs.renameSync(temporaryPath, metadataPath);
  return payload;
};

const getBackupTopologyStatus = (backupDir, {
  mirrorDir = '',
  now = new Date(),
  restoreDrillStaleAfterDays = 35,
  staleAfterHours = 30,
  verifyChecksum = false,
} = {}) => {
  const options = {now, staleAfterHours, verifyChecksum};
  const local = getBackupStatus(backupDir, options);
  const configuredMirrorDir = cleanString(mirrorDir);
  const mirror = configuredMirrorDir
    ? {...getBackupStatus(path.resolve(configuredMirrorDir), options), configured: true}
    : {configured: false};
  if (mirror.healthy && local.available && fs.realpathSync(configuredMirrorDir) === fs.realpathSync(backupDir)) {
    mirror.healthy = false;
    mirror.error = 'Backup mirror resolves to the local backup directory';
  } else if (mirror.healthy && local.latest?.name !== mirror.latest?.name) {
    mirror.healthy = false;
    mirror.error = 'Backup mirror is missing the latest local backup';
  }
  return {
    ...local,
    healthy: local.healthy === true && (!mirror.configured || mirror.healthy === true),
    mirror,
    restoreDrill: getRestoreDrillStatus(backupDir, {now, staleAfterDays: restoreDrillStaleAfterDays}),
    storage: mirror.configured ? 'local+mirror' : 'local',
  };
};

/**
 * Strips non-standard connection parameters (such as Prisma's ?schema=public, ?connection_limit, etc.)
 * from a PostgreSQL URL so that pg_dump and pg_restore (libpq) do not fail with
 * "invalid URI query parameter".
 */
const sanitizePostgresUrlForCli = (rawUrl) => {
  const clean = cleanString(rawUrl);
  if (!clean) return '';

  try {
    const parsed = new URL(clean);
    const nonLibpqParams = [
      'schema',
      'connection_limit',
      'pool_timeout',
      'statement_cache_size',
      'pgbouncer',
    ];
    for (const param of nonLibpqParams) {
      parsed.searchParams.delete(param);
    }
    return parsed.toString();
  } catch {
    return clean;
  }
};

/**
 * Strict safety guard: verifies that a database URL is safe for test restores
 * and NOT the production database!
 */
const isSafeTestDatabase = (testUrl, prodUrl) => {
  const cleanTest = cleanString(testUrl);
  const cleanProd = cleanString(prodUrl);

  if (!cleanTest) {
    return {error: 'TEST_DATABASE_URL is empty', safe: false};
  }

  if (cleanTest === cleanProd) {
    return {error: 'DANGER: TEST_DATABASE_URL is identical to DATABASE_URL (production)! Aborting.', safe: false};
  }

  if (!cleanProd) return {error: 'DATABASE_URL is required for a restore drill', safe: false};

  const getExplicitDatabase = (url) => {
    const parsed = new URL(url);
    const dbName = decodeURIComponent(parsed.pathname.slice(1));
    const overrides = ['dbname', 'host', 'hostaddr', 'port', 'service'];
    if (
      !['postgresql:', 'postgres:'].includes(parsed.protocol) || !parsed.hostname ||
      !dbName || dbName.includes('/') ||
      overrides.some((key) => parsed.searchParams.has(key))
    ) throw new Error('Expected a PostgreSQL host and database in the URL, without connection target overrides');
    return dbName;
  };

  let testDbName;
  let prodDbName;
  try {
    testDbName = getExplicitDatabase(cleanTest);
    prodDbName = getExplicitDatabase(cleanProd);
  } catch (error) {
    return {error: error.message, safe: false};
  }

  if (testDbName.toLowerCase() === prodDbName.toLowerCase()) {
    return {error: 'Target database name matches production database name', safe: false};
  }
  if (!/(^|[_.-])(test|staging|temp|dev|restore_drill|smoke)($|[_.-])/i.test(testDbName)) {
    return {error: 'Use a dedicated restore database with a separate test, staging, or dev name segment', safe: false};
  }
  return {databaseName: testDbName, safe: true};
};

/**
 * Encrypt a backup dump file using AES-256-GCM.
 * Output file format: [16 bytes IV][16 bytes AuthTag][Ciphertext]
 */
const encryptDumpFile = (sourcePath, destPath, secretKey) => {
  if (!fs.existsSync(sourcePath)) {
    throw new Error(`Source dump file does not exist: ${sourcePath}`);
  }
  if (!secretKey || String(secretKey).trim().length < 8) {
    throw new Error('Encryption secretKey must be at least 8 characters');
  }

  const key = crypto.createHash('sha256').update(String(secretKey)).digest();
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);

  const input = fs.readFileSync(sourcePath);
  const encrypted = Buffer.concat([cipher.update(input), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const finalPayload = Buffer.concat([iv, authTag, encrypted]);
  fs.writeFileSync(destPath, finalPayload);

  return {
    sourcePath,
    destPath,
    encryptedBytes: finalPayload.length,
    algorithm: 'aes-256-gcm',
  };
};

/**
 * Decrypt an AES-256-GCM encrypted backup dump file.
 */
const decryptDumpFile = (sourcePath, destPath, secretKey) => {
  if (!fs.existsSync(sourcePath)) {
    throw new Error(`Encrypted file does not exist: ${sourcePath}`);
  }
  if (!secretKey) {
    throw new Error('Decryption secretKey is required');
  }

  const fileBuffer = fs.readFileSync(sourcePath);
  if (fileBuffer.length < 32) {
    throw new Error('Encrypted file is too small or corrupted (missing IV or AuthTag)');
  }

  const iv = fileBuffer.subarray(0, 16);
  const authTag = fileBuffer.subarray(16, 32);
  const ciphertext = fileBuffer.subarray(32);

  const key = crypto.createHash('sha256').update(String(secretKey)).digest();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  fs.writeFileSync(destPath, decrypted);

  return {
    sourcePath,
    destPath,
    decryptedBytes: decrypted.length,
    valid: true,
  };
};

module.exports = {
  PGDUMP_MAGIC,
  applyRetentionPolicy,
  applyTieredRetentionPolicy,
  getBackupRetentionLimits,
  decryptDumpFile,
  fileSha256,
  encryptDumpFile,
  getBackupStatus,
  getBackupTopologyStatus,
  getRestoreDrillStatus,
  inspectDumpTOC,
  isSafeTestDatabase,
  mirrorBackupFile,
  readBackupManifest,
  recordRestoreDrillSuccess,
  sanitizePostgresUrlForCli,
  validateDumpHeader,
  writeBackupManifest,
};
