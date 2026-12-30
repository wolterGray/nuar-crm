const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {test} = require('node:test');
const fs = require('fs');
const path = require('path');
const os = require('os');
const {
  PGDUMP_MAGIC,
  applyRetentionPolicy,
  applyTieredRetentionPolicy,
  getBackupRetentionLimits,
  fileSha256,
  getBackupStatus,
  inspectDumpTOC,
  getBackupTopologyStatus,
  getRestoreDrillStatus,
  isSafeTestDatabase,
  mirrorBackupFile,
  recordRestoreDrillSuccess,
  sanitizePostgresUrlForCli,
  validateDumpHeader,
  writeBackupManifest,
} = require('../services/backupService');

const markVerified = (dumpPath) => {
  const metadata = {
    file: path.basename(dumpPath),
    entryCount: 10,
    sha256: fileSha256(dumpPath),
    sizeBytes: fs.statSync(dumpPath).size,
  };
  writeBackupManifest(dumpPath, metadata);
  return metadata;
};

test('a valid header cannot substitute for a missing archive verifier', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-tool-'));
  try {
    const dump = path.join(tmpDir, 'header-only.dump');
    fs.writeFileSync(dump, PGDUMP_MAGIC);
    assert.equal(inspectDumpTOC(dump, path.join(tmpDir, 'pg_restore')).valid, false);
  } finally {
    fs.rmSync(tmpDir, {force: true, recursive: true});
  }
});

test('validateDumpHeader: validates PostgreSQL custom dump magic header', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-test-'));
  const validFile = path.join(tmpDir, 'valid.dump');
  const invalidFile = path.join(tmpDir, 'invalid.dump');
  const emptyFile = path.join(tmpDir, 'empty.dump');

  // Valid dump begins with PGDMP
  fs.writeFileSync(validFile, Buffer.concat([PGDUMP_MAGIC, Buffer.from([1, 14, 0, 0, 0, 42])]));
  // Invalid dump
  fs.writeFileSync(invalidFile, Buffer.from('NOT_A_PG_DUMP_CORRUPTED'));
  // Empty dump
  fs.writeFileSync(emptyFile, Buffer.alloc(0));

  const validRes = validateDumpHeader(validFile);
  assert.equal(validRes.valid, true);
  assert.equal(validRes.size, 11);

  const invalidRes = validateDumpHeader(invalidFile);
  assert.equal(invalidRes.valid, false);
  assert.match(invalidRes.error, /Invalid dump header/);

  const emptyRes = validateDumpHeader(emptyFile);
  assert.equal(emptyRes.valid, false);

  const missingRes = validateDumpHeader(path.join(tmpDir, 'non-existent.dump'));
  assert.equal(missingRes.valid, false);
  assert.equal(missingRes.error, 'File does not exist');

  fs.rmSync(tmpDir, {force: true, recursive: true});
});

test('applyRetentionPolicy: keeps newest N backups and prunes older ones safely', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-retention-'));

  const files = [
    'nuar-crm-scheduled-2026-10-10.dump',
    'nuar-crm-scheduled-2026-10-11.dump',
    'nuar-crm-scheduled-2026-10-12.dump',
    'nuar-crm-scheduled-2026-10-13.dump',
    'nuar-crm-scheduled-2026-10-14.dump',
  ];

  files.forEach((f, idx) => {
    const fullPath = path.join(tmpDir, f);
    fs.writeFileSync(fullPath, 'dummy content');
    // Set explicit mtime in the past
    const time = new Date(2026, 9, 10 + idx, 12, 0, 0);
    fs.utimesSync(fullPath, time, time);
  });

  const res = applyRetentionPolicy(tmpDir, {maxKeep: 3});
  assert.equal(res.kept.length, 3);
  assert.equal(res.deleted.length, 2);
  assert.deepEqual(res.deleted, [
    'nuar-crm-scheduled-2026-10-11.dump',
    'nuar-crm-scheduled-2026-10-10.dump',
  ]);

  const remaining = fs.readdirSync(tmpDir);
  assert.equal(remaining.length, 3);
  assert.ok(remaining.includes('nuar-crm-scheduled-2026-10-14.dump'));
  assert.ok(remaining.includes('nuar-crm-scheduled-2026-10-13.dump'));
  assert.ok(remaining.includes('nuar-crm-scheduled-2026-10-12.dump'));

  fs.rmSync(tmpDir, {force: true, recursive: true});
});

test('mirrorBackupFile: atomically copies and verifies an off-site backup', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-mirror-'));
  const sourceDir = path.join(tmpDir, 'local');
  const mirrorDir = path.join(tmpDir, 'remote');
  fs.mkdirSync(sourceDir, {recursive: true});
  const sourcePath = path.join(sourceDir, 'nuar-crm-daily.dump');
  fs.writeFileSync(sourcePath, Buffer.concat([PGDUMP_MAGIC, crypto.randomBytes(128 * 1024)]));

  const result = mirrorBackupFile(sourcePath, mirrorDir);

  assert.equal(result.valid, true);
  assert.equal(result.size, fs.statSync(sourcePath).size);
  assert.equal(result.sha256.length, 64);
  assert.deepEqual(fs.readFileSync(result.path), fs.readFileSync(sourcePath));
  assert.equal(fs.readdirSync(mirrorDir).some((name) => name.includes('.partial-')), false);
  fs.rmSync(tmpDir, {force: true, recursive: true});
});

test('isSafeTestDatabase: prevents accidental destruction of production database', () => {
  const prodUrl = 'postgres://nuar_user:secret@159.69.1.1:5432/nuar_production?schema=public';

  // 1. Identical URL must be blocked
  const res1 = isSafeTestDatabase(prodUrl, prodUrl);
  assert.equal(res1.safe, false);
  assert.match(res1.error, /identical to DATABASE_URL/);

  // 2. Production database name must be blocked even on localhost or another host
  const res2 = isSafeTestDatabase('postgres://nuar_user:secret@127.0.0.1:5432/nuar_production', prodUrl);
  assert.equal(res2.safe, false);
  assert.match(res2.error, /matches production database name/);

  // 3. Database without test/staging/dev keywords must be blocked
  const res3 = isSafeTestDatabase('postgres://nuar_user:secret@localhost:5432/client_crm', prodUrl);
  assert.equal(res3.safe, false);
  assert.match(res3.error, /dedicated restore database/);


  // 4. Dedicated test database must be accepted
  const res4 = isSafeTestDatabase('postgres://nuar_user:secret@localhost:5432/nuar_crm_test', prodUrl);
  assert.equal(res4.safe, true);
  assert.equal(res4.databaseName, 'nuar_crm_test');

  // 5. Staging database must be accepted
  const res5 = isSafeTestDatabase('postgres://nuar_user:secret@localhost:5432/nuar_staging', prodUrl);
  assert.equal(res5.safe, true);
  assert.equal(res5.databaseName, 'nuar_staging');
  assert.equal(isSafeTestDatabase('postgres://localhost/nuar_device', prodUrl).safe, false);
  assert.equal(isSafeTestDatabase('postgres://localhost/nuar_crm_test?hostaddr=127.0.0.1', prodUrl).safe, false);
  assert.equal(isSafeTestDatabase('postgres://localhost/nuar_crm_test', '').safe, false);
});

test('getBackupStatus: correctly summarizes backup directory status', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-status-'));

  const emptyStatus = getBackupStatus(tmpDir);
  assert.equal(emptyStatus.available, false);
  assert.equal(emptyStatus.count, 0);

  const dumpPath = path.join(tmpDir, 'nuar-crm-daily-2026-10-19.dump');
  fs.writeFileSync(dumpPath, Buffer.concat([PGDUMP_MAGIC, Buffer.alloc(100)]));

  assert.equal(getBackupStatus(tmpDir).healthy, false);
  markVerified(dumpPath);
  const status = getBackupStatus(tmpDir);
  assert.equal(status.available, true);
  assert.equal(status.count, 1);
  assert.equal(status.latest.name, 'nuar-crm-daily-2026-10-19.dump');
  assert.equal(status.latest.isValid, true);

  fs.rmSync(tmpDir, {force: true, recursive: true});
});

test('getBackupStatus: marks an old valid dump as stale', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-stale-'));
  const dumpPath = path.join(tmpDir, 'nuar-crm-daily-old.dump');
  fs.writeFileSync(dumpPath, Buffer.concat([Buffer.from('PGDMP'), Buffer.alloc(50)]));
  markVerified(dumpPath);
  const createdAt = new Date('2026-11-01T00:00:00.000Z');
  fs.utimesSync(dumpPath, createdAt, createdAt);

  const status = getBackupStatus(tmpDir, {
    now: new Date('2026-11-03T00:00:00.000Z'),
    staleAfterHours: 30,
  });
  assert.equal(status.available, true);
  assert.equal(status.healthy, false);
  assert.equal(status.latest.isStale, true);
  assert.equal(status.latest.ageHours, 48);
});

test('getBackupTopologyStatus: requires a configured mirror to be current', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-topology-'));
  const localDir = path.join(tmpDir, 'local');
  const mirrorDir = path.join(tmpDir, 'mirror');
  fs.mkdirSync(localDir, {recursive: true});
  fs.mkdirSync(mirrorDir, {recursive: true});
  const fileName = 'nuar-crm-daily-2026-11-04.dump';
  fs.writeFileSync(path.join(localDir, fileName), Buffer.concat([PGDUMP_MAGIC, Buffer.alloc(50)]));

  const missingMirror = getBackupTopologyStatus(localDir, {mirrorDir});
  assert.equal(missingMirror.storage, 'local+mirror');
  assert.equal(missingMirror.healthy, false);
  assert.equal(missingMirror.mirror.available, false);

  const localFile = path.join(localDir, fileName);
  mirrorBackupFile(localFile, mirrorDir, markVerified(localFile));
  const mirrored = getBackupTopologyStatus(localDir, {mirrorDir});
  assert.equal(mirrored.healthy, true);
  assert.equal(mirrored.mirror.healthy, true);

  const localOnly = getBackupTopologyStatus(localDir);
  assert.equal(localOnly.storage, 'local');
  assert.equal(localOnly.healthy, true);
  assert.equal(localOnly.mirror.configured, false);
  assert.equal(getBackupTopologyStatus(localDir, {mirrorDir: localDir}).healthy, false);

  const mirroredFile = path.join(mirrorDir, fileName);
  const bytes = fs.readFileSync(mirroredFile);
  bytes[bytes.length - 1] = 1;
  fs.writeFileSync(mirroredFile, bytes);
  const corrupt = getBackupTopologyStatus(localDir, {mirrorDir, verifyChecksum: true});
  assert.equal(corrupt.healthy, false);
  assert.match(corrupt.mirror.latest.validationError, /SHA-256/);

  const truncated = path.join(mirrorDir, fileName);
  fs.truncateSync(truncated, 10);
  assert.equal(getBackupTopologyStatus(localDir, {mirrorDir}).healthy, false);
  fs.rmSync(tmpDir, {force: true, recursive: true});
});

test('restore drill metadata: records and reports only recent successful drills', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-drill-status-'));
  assert.equal(getRestoreDrillStatus(tmpDir).available, false);

  const recorded = recordRestoreDrillSuccess(tmpDir, {
    databaseName: 'nuar_crm_restore_drill',
    dumpFile: '/private/backups/nuar-crm-daily.dump',
  });
  assert.equal(recorded.dumpFile, 'nuar-crm-daily.dump');

  const current = getRestoreDrillStatus(tmpDir, {now: new Date(recorded.completedAt)});
  assert.equal(current.available, true);
  assert.equal(current.healthy, true);
  assert.equal(current.databaseName, 'nuar_crm_restore_drill');

  const stale = getRestoreDrillStatus(tmpDir, {
    now: new Date(new Date(recorded.completedAt).getTime() + (36 * 24 * 60 * 60 * 1000)),
    staleAfterDays: 35,
  });
  assert.equal(stale.healthy, false);
  assert.equal(stale.isStale, true);
  fs.rmSync(tmpDir, {force: true, recursive: true});
});

test('sanitizePostgresUrlForCli: removes Prisma schema and non-libpq query params', () => {
  // 1. Removes schema=public
  const prismaUrl = 'postgresql://nuar:secret@localhost:5432/nuar_crm?schema=public';
  assert.equal(
    sanitizePostgresUrlForCli(prismaUrl),
    'postgresql://nuar:secret@localhost:5432/nuar_crm',
  );

  // 2. Removes multiple Prisma-specific params while keeping valid libpq params like sslmode
  const complexUrl = 'postgresql://nuar:secret@10.0.0.1:5432/nuar_crm?schema=public&sslmode=require&connection_limit=5&pool_timeout=10';
  assert.equal(
    sanitizePostgresUrlForCli(complexUrl),
    'postgresql://nuar:secret@10.0.0.1:5432/nuar_crm?sslmode=require',
  );

  // 3. Handles empty or non-URL strings safely
  assert.equal(sanitizePostgresUrlForCli(''), '');
  assert.equal(sanitizePostgresUrlForCli(null), '');
  assert.equal(sanitizePostgresUrlForCli('not-a-valid-url'), 'not-a-valid-url');
});


test('tiered retention protects 30 separate daily dates from a deployment burst', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-tiered-'));
  try {
    const write = (tag, date, suffix = '') => {
      const file = path.join(dir, `nuar-crm-${tag}-${date.toISOString().slice(0,10)}${suffix}.dump`);
      fs.writeFileSync(file, Buffer.concat([PGDUMP_MAGIC, Buffer.alloc(20)]));
      fs.utimesSync(file, date, date);
      markVerified(file);
      return path.basename(file);
    };
    for (let i=0; i<33; i++) write(i % 2 ? 'daily' : 'scheduled', new Date(Date.UTC(2026, 10, i+1, 2)));
    for (let i=0; i<20; i++) write('pre-deploy', new Date(Date.UTC(2026, 11, 4, 3, i)), `-${i}`);
    const manual=write('manual', new Date(Date.UTC(2026, 9, 1)));
    const duplicate=write('daily', new Date(Date.UTC(2026, 11, 3, 5)), '-duplicate');
    const result=applyTieredRetentionPolicy(dir, {dailyDays:30, predeployCount:14});
    assert.equal(result.deleted.length, 9);
    assert(result.kept.includes(manual));
    assert(result.kept.includes(duplicate));
    assert(result.deleted.every(name => !fs.existsSync(path.join(dir, name+'.json'))));
    const status=getBackupStatus(dir, {now:new Date(Date.UTC(2026,11,4,4))});
    assert.equal(status.daily.days, 30);
    assert.equal(status.daily.count, 31);
    assert.equal(status.predeployCount, 14);
    assert.equal(status.daily.healthy, true);
  } finally { fs.rmSync(dir, {recursive:true,force:true}); }
});

test('fresh predeploy backup does not hide a missing or stale daily backup', () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(), 'daily-freshness-'));
  try {
    const now=new Date('2026-12-30T18:00:00Z');
    const create=(name,date) => {const file=path.join(dir,name);fs.writeFileSync(file,Buffer.concat([PGDUMP_MAGIC,Buffer.alloc(10)]));fs.utimesSync(file,date,date);markVerified(file);return file;};
    create('nuar-crm-pre-deploy-2026-12-30.dump',now);
    let status=getBackupStatus(dir,{now,verifyChecksum:true});
    assert.equal(status.healthy,true); assert.equal(status.daily.healthy,false);
    create('nuar-crm-daily-2026-12-28.dump',new Date('2026-12-28T02:00:00Z'));
    status=getBackupStatus(dir,{now,verifyChecksum:true});
    assert.equal(status.healthy,true); assert.equal(status.daily.latest.isStale,true);
    const file=create('nuar-crm-daily-2026-12-30.dump',new Date('2026-12-30T02:00:00Z'));
    status=getBackupStatus(dir,{now,verifyChecksum:true});
    assert.equal(status.daily.healthy,true);
    const bytes=fs.readFileSync(file);bytes[bytes.length-1]=1;fs.writeFileSync(file,bytes);fs.utimesSync(file,new Date('2026-12-30T02:00:00Z'),new Date('2026-12-30T02:00:00Z'));
    status=getBackupStatus(dir,{now,verifyChecksum:true});
    assert.equal(status.healthy,true);assert.equal(status.daily.healthy,false);assert.match(status.daily.latest.validationError,/SHA-256/);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

test('retention configuration does not let the old global cap reduce daily history', () => {
  assert.deepEqual(getBackupRetentionLimits({BACKUP_RETENTION_COUNT:'14'}),{dailyDays:30,predeployCount:14});
  assert.deepEqual(getBackupRetentionLimits({BACKUP_DAILY_RETENTION_DAYS:'40',BACKUP_PREDEPLOY_RETENTION_COUNT:'20',BACKUP_RETENTION_COUNT:'14'}),{dailyDays:40,predeployCount:20});
  assert.throws(()=>getBackupRetentionLimits({BACKUP_DAILY_RETENTION_DAYS:'0'}),/Invalid/);
});
