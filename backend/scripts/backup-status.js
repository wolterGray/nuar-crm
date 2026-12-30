const path = require('path');
require('dotenv').config({path: path.join(__dirname, '..', '.env')});
const {getBackupTopologyStatus} = require('../services/backupService');

const backupDir = path.resolve(process.env.BACKUP_DIR || 'backups');
const status = getBackupTopologyStatus(backupDir, {
  mirrorDir: process.env.BACKUP_MIRROR_DIR,
  verifyChecksum: true,
  restoreDrillStaleAfterDays: Math.max(1, Number(process.env.RESTORE_DRILL_STALE_AFTER_DAYS) || 35),
  staleAfterHours: Math.max(1, Number(process.env.BACKUP_STALE_AFTER_HOURS) || 30),
});

console.log(JSON.stringify(status, null, 2));
if (!status.healthy || !status.daily?.healthy || (status.mirror?.configured && !status.mirror.daily?.healthy)) process.exitCode = 1;
