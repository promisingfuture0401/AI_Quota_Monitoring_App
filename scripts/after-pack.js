'use strict';

const { execFileSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  const plistPath = path.join(appPath, 'Contents', 'Info.plist');

  // Remove unused permission usage descriptions from the template.
  for (const key of [
    'NSAudioCaptureUsageDescription',
    'NSBluetoothAlwaysUsageDescription',
    'NSBluetoothPeripheralUsageDescription',
    'NSCameraUsageDescription',
    'NSMicrophoneUsageDescription',
  ]) {
    try { execFileSync('/usr/libexec/PlistBuddy', ['-c', `Delete :${key}`, plistPath], { stdio: 'ignore' }); } catch { /* Absent; ignore. */ }
  }

  // Tighten App Transport Security: the widget only talks HTTPS, and the
  // localhost exceptions below still allow local debugging.
  try { execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Delete :NSAppTransportSecurity:NSAllowsArbitraryLoads', plistPath], { stdio: 'ignore' }); } catch { /* Absent; ignore. */ }
  execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Add :NSAppTransportSecurity:NSAllowsArbitraryLoads bool false', plistPath], { stdio: 'ignore' });

  // electron-builder skips writing ElectronAsarIntegrity when signing is
  // disabled (identity: null), which breaks startup integrity validation.
  // Patch the hash ourselves so it matches the packed app.asar.
  const asarPath = path.join(appPath, 'Contents', 'Resources', 'app.asar');
  const asarHash = crypto.createHash('sha256').update(fs.readFileSync(asarPath)).digest('hex');
  execFileSync('/usr/libexec/PlistBuddy', ['-c', `Set :ElectronAsarIntegrity:Resources/app.asar:hash ${asarHash}`, plistPath], { stdio: 'ignore' });

  execFileSync('codesign', ['--force', '--deep', '--sign', '-', '--timestamp=none', appPath], { stdio: 'inherit' });
  execFileSync('codesign', ['--verify', '--deep', '--strict', appPath], { stdio: 'inherit' });
};

