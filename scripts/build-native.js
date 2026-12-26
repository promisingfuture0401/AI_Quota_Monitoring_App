'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

if (process.platform !== 'darwin') {
  console.log(`Skipping macOS Swift helper build on ${process.platform}.`);
  process.exit(0);
}

const nativeDir = path.join(__dirname, '..', 'native');
const source = path.join(nativeDir, 'local-app-sync.swift');
const output = path.join(nativeDir, 'local-app-sync');
fs.mkdirSync(nativeDir, { recursive: true });

const commonArgs = ['-O', '-framework', 'AppKit', '-framework', 'ApplicationServices', source];
const armOut = `${output}.arm64`;
const x64Out = `${output}.x64`;

try {
  execFileSync('xcrun', ['swiftc', '-target', 'arm64-apple-macosx13.0', ...commonArgs, '-o', armOut], { stdio: 'inherit' });
  execFileSync('xcrun', ['swiftc', '-target', 'x86_64-apple-macosx13.0', ...commonArgs, '-o', x64Out], { stdio: 'inherit' });
  execFileSync('lipo', ['-create', armOut, x64Out, '-output', output], { stdio: 'inherit' });
} catch {
  execFileSync('xcrun', ['swiftc', ...commonArgs, '-o', output], { stdio: 'inherit' });
} finally {
  fs.rmSync(armOut, { force: true });
  fs.rmSync(x64Out, { force: true });
}
