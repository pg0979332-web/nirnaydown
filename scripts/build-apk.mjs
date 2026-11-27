import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const ANDROID_DIR = path.join(ROOT, 'android');

const GRADLEW = process.platform === 'win32'
  ? path.join(ANDROID_DIR, 'gradlew.bat')
  : path.join(ANDROID_DIR, 'gradlew');

if (!fs.existsSync(GRADLEW)) {
  console.error('Android project not initialized. Run: npm run android:setup');
  process.exit(1);
}

execFileSync(GRADLEW, ['assembleDebug'], {
  cwd: ANDROID_DIR,
  stdio: 'inherit',
});

const apkPath = path.join(ANDROID_DIR, 'app/build/outputs/apk/debug/app-debug.apk');
if (fs.existsSync(apkPath)) {
  console.log('\nAPK built successfully:\n  ' + apkPath);
}
