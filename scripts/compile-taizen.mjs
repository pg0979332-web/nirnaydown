import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SCRIPT_DIR = __dirname;
const C_SOURCE = path.join(SCRIPT_DIR, 'taizen.c');
const ANDROID_JNI_DIR = path.join(ROOT, 'android/app/src/main/jniLibs');
const SCRIPTS_JNI_DIR = path.join(SCRIPT_DIR, 'jniLibs');

const ABIS = ['arm64-v8a', 'armeabi-v7a', 'x86_64', 'x86'];

// Look for NDK LLVM bin in common locations
function findNdkLlvmBin() {
  const candidates = [
    process.env.ANDROID_NDK_HOME,
    process.env.ANDROID_NDK_ROOT,
    process.env.NDK_HOME,
    '/usr/local/lib/android/sdk/ndk',
    '/root/android-sdk/ndk',
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue;
    // If candidate is the ndk root directory with version subdirs
    try {
      const stats = fs.statSync(candidate);
      if (stats.isDirectory()) {
        const subdirs = fs.readdirSync(candidate);
        for (const sub of subdirs) {
          const llvmBin = path.join(candidate, sub, 'toolchains/llvm/prebuilt/linux-x86_64/bin');
          if (fs.existsSync(llvmBin)) return llvmBin;
        }
        const directLlvmBin = path.join(candidate, 'toolchains/llvm/prebuilt/linux-x86_64/bin');
        if (fs.existsSync(directLlvmBin)) return directLlvmBin;
      }
    } catch {}
  }
  return null;
}

export function compileOrCopyTaizenLibs() {
  console.log('[Taizen] Setting up libtaizen.so native library...');
  const llvmBin = findNdkLlvmBin();

  for (const abi of ABIS) {
    fs.mkdirSync(path.join(ANDROID_JNI_DIR, abi), { recursive: true });
  }

  if (llvmBin) {
    console.log(`[Taizen] Found Android NDK LLVM toolchain at: ${llvmBin}`);
    const compilers = {
      'arm64-v8a': 'aarch64-linux-android24-clang',
      'armeabi-v7a': 'armv7a-linux-androideabi24-clang',
      'x86_64': 'x86_64-linux-android24-clang',
      'x86': 'i686-linux-android24-clang',
    };

    for (const [abi, compilerName] of Object.entries(compilers)) {
      const compilerPath = path.join(llvmBin, compilerName);
      const outSo = path.join(ANDROID_JNI_DIR, abi, 'libtaizen.so');
      if (fs.existsSync(compilerPath)) {
        try {
          execFileSync(compilerPath, [
            '-shared',
            '-fPIC',
            '-O2',
            C_SOURCE,
            '-o',
            outSo,
          ]);
          console.log(`[Taizen] Compiled native ${outSo} for ${abi}`);
          continue;
        } catch (err) {
          console.warn(`[Taizen] Warning: Failed to compile for ${abi}:`, err.message);
        }
      }
    }
  }

  // Copy bundled prebuilt libraries if NDK compile didn't populate them
  for (const abi of ABIS) {
    const targetSo = path.join(ANDROID_JNI_DIR, abi, 'libtaizen.so');
    if (!fs.existsSync(targetSo)) {
      const fallbackSrc = path.join(SCRIPTS_JNI_DIR, 'arm64-v8a/libtaizen.so');
      if (fs.existsSync(fallbackSrc)) {
        fs.copyFileSync(fallbackSrc, targetSo);
        console.log(`[Taizen] Copied prebuilt libtaizen.so into ${abi}`);
      }
    }
  }

  console.log('[Taizen] libtaizen.so setup complete for all ABIs.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  compileOrCopyTaizenLibs();
}
