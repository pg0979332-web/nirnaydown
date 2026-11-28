import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeByteDownPng } from './generate-icons.mjs';
import { compileOrCopyTaizenLibs } from './compile-taizen.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const ANDROID_DIR = path.join(ROOT, 'android');
const RES_DIR = path.join(ANDROID_DIR, 'app/src/main/res');
const JAVA_PKG_DIR = path.join(ANDROID_DIR, 'app/src/main/java/com/bytedown/app');
const MANIFEST_PATH = path.join(ANDROID_DIR, 'app/src/main/AndroidManifest.xml');

const NPX_BIN = process.platform === 'win32' ? 'npx.cmd' : 'npx';

function runNpx(args) {
  execFileSync(NPX_BIN, args, { cwd: ROOT, stdio: 'inherit' });
}

const BYTEDOWN_NATIVE_PLUGIN_JAVA = `package com.bytedown.app;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.SharedPreferences;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "ByteDownNative")
public class ByteDownNativePlugin extends Plugin {
    private static final String APP_FOLDER = "ByteDown";
    private static final int MAX_REDIRECTS = 4;
    private static final long MAX_BYTES = 250L * 1024L * 1024L;
    private static final ExecutorService DOWNLOAD_EXECUTOR = Executors.newSingleThreadExecutor();

    private static final String PREF_NAME = "taizen_lock";
    private static final String KEY_ACTIVATED = "activated";
    private static final String KEY_EXPIRED = "expired";
    private static final String KEY_EXPIRE_TIME = "expire_time";
    private static final long TRIAL_DURATION_MS = 15 * 60 * 1000L; // 15 minutes

    private static boolean isLibLoaded = false;
    static {
        try {
            System.loadLibrary("taizen");
            isLibLoaded = true;
        } catch (Throwable t) {
            isLibLoaded = false;
        }
    }

    public static native String getNativeActivationKey();
    public static native boolean verifyNativeKey(String key);

    private static Handler timerHandler = null;
    private static Runnable exitRunnable = null;

    public static synchronized void startExitTimer(final Activity activity, long delayMs) {
        if (timerHandler == null) {
            timerHandler = new Handler(Looper.getMainLooper());
        }
        if (exitRunnable != null) {
            timerHandler.removeCallbacks(exitRunnable);
        }
        exitRunnable = new Runnable() {
            @Override
            public void run() {
                try {
                    if (activity != null) {
                        SharedPreferences prefs = activity.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
                        prefs.edit().putBoolean(KEY_EXPIRED, true).apply();
                        activity.finishAffinity();
                        System.exit(0);
                    }
                } catch (Throwable ignored) {}
            }
        };
        timerHandler.postDelayed(exitRunnable, Math.max(100L, delayMs));
    }

    private static volatile String pendingShareText = null;
    private static volatile ByteDownNativePlugin activeInstance = null;

    @Override
    public void load() {
        activeInstance = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (activeInstance == this) {
            activeInstance = null;
        }
        super.handleOnDestroy();
    }

    public static void handleIncomingShare(String text) {
        if (text == null || text.trim().isEmpty()) {
            return;
        }
        String trimmed = text.trim();
        ByteDownNativePlugin instance = activeInstance;
        if (instance != null && instance.hasListeners("shareReceived")) {
            JSObject data = new JSObject();
            data.put("text", trimmed);
            instance.notifyListeners("shareReceived", data, true);
        } else {
            pendingShareText = trimmed;
        }
    }

    @PluginMethod
    public void getPendingShare(PluginCall call) {
        String text = pendingShareText;
        pendingShareText = null;
        JSObject ret = new JSObject();
        ret.put("text", text != null ? text : "");
        call.resolve(ret);
    }

    @PluginMethod
    public void saveToDownloads(PluginCall call) {
        final String rawUrl = call.getString("url", "");
        final String rawFilename = call.getString("filename", "ByteDown_media.mp4");
        final String mimeType = call.getString("mimeType", "video/mp4");

        if (rawUrl == null || rawUrl.trim().isEmpty()) {
            call.reject("Missing download URL.");
            return;
        }

        final String safeName = sanitizeFilename(rawFilename);

        DOWNLOAD_EXECUTOR.execute(() -> {
            HttpURLConnection conn = null;
            try {
                conn = openValidatedConnection(rawUrl);
                int status = conn.getResponseCode();
                if (status < 200 || status >= 300) {
                    call.reject("Instagram CDN returned HTTP " + status);
                    return;
                }

                long totalLength = conn.getContentLengthLong();
                if (totalLength > MAX_BYTES) {
                    call.reject("Media file exceeds size limit.");
                    return;
                }

                try (InputStream in = conn.getInputStream()) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        ContentResolver resolver = getContext().getContentResolver();
                        ContentValues values = new ContentValues();
                        values.put(MediaStore.MediaColumns.DISPLAY_NAME, safeName);
                        values.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);
                        values.put(
                            MediaStore.MediaColumns.RELATIVE_PATH,
                            Environment.DIRECTORY_DOWNLOADS + File.separator + APP_FOLDER
                        );
                        values.put(MediaStore.MediaColumns.IS_PENDING, 1);

                        Uri itemUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                        if (itemUri == null) {
                            call.reject("Could not create file in Downloads/" + APP_FOLDER);
                            return;
                        }

                        try (OutputStream out = resolver.openOutputStream(itemUri)) {
                            if (out == null) {
                                resolver.delete(itemUri, null, null);
                                call.reject("Could not open Downloads output stream.");
                                return;
                            }
                            copyWithProgress(in, out, totalLength, safeName);
                        } catch (Exception writeErr) {
                            resolver.delete(itemUri, null, null);
                            throw writeErr;
                        }

                        ContentValues doneValues = new ContentValues();
                        doneValues.put(MediaStore.MediaColumns.IS_PENDING, 0);
                        resolver.update(itemUri, doneValues, null, null);

                        JSObject ret = new JSObject();
                        ret.put("path", "Downloads/" + APP_FOLDER + "/" + safeName);
                        ret.put("uri", itemUri.toString());
                        call.resolve(ret);
                    } else {
                        File downloadsDir = Environment.getExternalStoragePublicDirectory(
                            Environment.DIRECTORY_DOWNLOADS
                        );
                        File appDir = new File(downloadsDir, APP_FOLDER);
                        if (!appDir.exists() && !appDir.mkdirs()) {
                            call.reject("Could not create Downloads/" + APP_FOLDER + " folder.");
                            return;
                        }
                        File outFile = new File(appDir, safeName);
                        try (OutputStream out = new FileOutputStream(outFile)) {
                            copyWithProgress(in, out, totalLength, safeName);
                        }
                        MediaScannerConnection.scanFile(
                            getContext(),
                            new String[]{outFile.getAbsolutePath()},
                            new String[]{mimeType},
                            null
                        );
                        JSObject ret = new JSObject();
                        ret.put("path", "Downloads/" + APP_FOLDER + "/" + safeName);
                        ret.put("uri", Uri.fromFile(outFile).toString());
                        call.resolve(ret);
                    }
                }
            } catch (Exception err) {
                call.reject(err.getMessage() != null ? err.getMessage() : "Download failed.");
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }

    private void copyWithProgress(InputStream in, OutputStream out, long totalLength, String filename)
        throws IOException {
        byte[] buffer = new byte[16384];
        long downloaded = 0;
        long lastEmit = 0;
        int read;
        while ((read = in.read(buffer)) != -1) {
            downloaded += read;
            if (downloaded > MAX_BYTES) {
                throw new IOException("Media file exceeds size limit.");
            }
            out.write(buffer, 0, read);

            long now = System.currentTimeMillis();
            if (now - lastEmit >= 120) {
                lastEmit = now;
                double ratio = totalLength > 0
                    ? Math.min(0.98, (double) downloaded / (double) totalLength)
                    : Math.min(0.92, 0.25 + Math.log10(downloaded / 1024.0 + 1.0) * 0.2);
                JSObject ev = new JSObject();
                ev.put("progress", ratio);
                ev.put("filename", filename);
                notifyListeners("downloadProgress", ev);
            }
        }
        out.flush();
    }

    private static boolean isAllowedCdnHost(String host) {
        if (host == null) return false;
        String clean = host.toLowerCase(Locale.US);
        if (clean.endsWith(".")) {
            clean = clean.substring(0, clean.length() - 1);
        }
        return clean.endsWith(".cdninstagram.com")
            || clean.endsWith(".fbcdn.net")
            || clean.endsWith(".instagram.com")
            || clean.equals("cdninstagram.com");
    }

    private static HttpURLConnection openValidatedConnection(String startUrl) throws IOException {
        String current = startUrl;
        for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
            URL url = new URL(current);
            if (!"https".equalsIgnoreCase(url.getProtocol())) {
                throw new IOException("Only HTTPS media URLs are allowed.");
            }
            if (!isAllowedCdnHost(url.getHost())) {
                throw new IOException("Blocked media host.");
            }
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setRequestProperty(
                "User-Agent",
                "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
            );
            int code = conn.getResponseCode();
            if (code >= 300 && code < 400) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.isEmpty()) {
                    throw new IOException("Empty redirect location.");
                }
                current = new URL(url, loc).toString();
                continue;
            }
            return conn;
        }
        throw new IOException("Too many redirects.");
    }

    private static String sanitizeFilename(String input) {
        if (input == null) return "ByteDown_media.mp4";
        String cleaned = input.replaceAll("[^a-zA-Z0-9._-]", "_").replaceAll("^\\\\.+", "");
        if (cleaned.length() > 120) {
            cleaned = cleaned.substring(0, 120);
        }
        return cleaned.isEmpty() ? "ByteDown_media.mp4" : cleaned;
    }

    @PluginMethod
    public void getTrialStatus(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
        boolean expired = prefs.getBoolean(KEY_EXPIRED, false);
        boolean activated = prefs.getBoolean(KEY_ACTIVATED, false);
        long expireTime = prefs.getLong(KEY_EXPIRE_TIME, 0L);
        long now = System.currentTimeMillis();
        long remainingMs = 0L;
        if (activated && !expired) {
            if (now >= expireTime) {
                expired = true;
                prefs.edit().putBoolean(KEY_EXPIRED, true).apply();
            } else {
                remainingMs = expireTime - now;
            }
        }
        JSObject ret = new JSObject();
        ret.put("isActivated", activated);
        ret.put("isExpired", expired);
        ret.put("remainingSeconds", (int) Math.max(0, remainingMs / 1000L));
        ret.put("libLoaded", isLibLoaded);
        call.resolve(ret);
    }

    @PluginMethod
    public void activateKey(PluginCall call) {
        String inputKey = call.getString("key", "");
        boolean valid = false;
        if (isLibLoaded) {
            try {
                valid = verifyNativeKey(inputKey);
            } catch (Throwable t) {
                valid = false;
            }
        }
        if (!valid) {
            String expected = "@TgKnownTaizen";
            if (isLibLoaded) {
                try {
                    String nativeKey = getNativeActivationKey();
                    if (nativeKey != null && !nativeKey.isEmpty()) {
                        expected = nativeKey;
                    }
                } catch (Throwable ignored) {}
            }
            valid = expected.equals(inputKey != null ? inputKey.trim() : "");
        }

        if (valid) {
            SharedPreferences prefs = getContext().getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
            long now = System.currentTimeMillis();
            long expireTime = now + TRIAL_DURATION_MS;
            prefs.edit()
                 .putBoolean(KEY_ACTIVATED, true)
                 .putBoolean(KEY_EXPIRED, false)
                 .putLong(KEY_EXPIRE_TIME, expireTime)
                 .apply();
            if (getActivity() != null) {
                startExitTimer(getActivity(), TRIAL_DURATION_MS);
            }
            JSObject ret = new JSObject();
            ret.put("success", true);
            ret.put("remainingSeconds", 900);
            call.resolve(ret);
        } else {
            JSObject ret = new JSObject();
            ret.put("success", false);
            ret.put("message", "Invalid key! Please enter @TgKnownTaizen");
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void exitApp(PluginCall call) {
        try {
            SharedPreferences prefs = getContext().getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
            prefs.edit().putBoolean(KEY_EXPIRED, true).apply();
            call.resolve();
            if (getActivity() != null) {
                getActivity().runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        getActivity().finishAffinity();
                        System.exit(0);
                    }
                });
            }
        } catch (Throwable t) {
            call.reject("Failed to exit: " + t.getMessage());
        }
    }
}
`;

const MAIN_ACTIVITY_JAVA = `package com.bytedown.app;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        SharedPreferences prefs = getSharedPreferences("taizen_lock", Context.MODE_PRIVATE);
        if (prefs.getBoolean("expired", false)) {
            finishAffinity();
            System.exit(0);
            return;
        }
        if (prefs.getBoolean("activated", false)) {
            long expireTime = prefs.getLong("expire_time", 0L);
            long now = System.currentTimeMillis();
            if (now >= expireTime) {
                prefs.edit().putBoolean("expired", true).apply();
                finishAffinity();
                System.exit(0);
                return;
            }
            ByteDownNativePlugin.startExitTimer(this, expireTime - now);
        }

        registerPlugin(ByteDownNativePlugin.class);
        super.onCreate(savedInstanceState);
        handleShareIntent(getIntent());
    }

    @Override
    public void onResume() {
        super.onResume();
        SharedPreferences prefs = getSharedPreferences("taizen_lock", Context.MODE_PRIVATE);
        if (prefs.getBoolean("expired", false)) {
            finishAffinity();
            System.exit(0);
            return;
        }
        if (prefs.getBoolean("activated", false)) {
            long expireTime = prefs.getLong("expire_time", 0L);
            if (System.currentTimeMillis() >= expireTime) {
                prefs.edit().putBoolean("expired", true).apply();
                finishAffinity();
                System.exit(0);
            }
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleShareIntent(intent);
    }

    private void handleShareIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        String type = intent.getType();
        if (Intent.ACTION_SEND.equals(action) && type != null && type.startsWith("text/")) {
            String sharedText = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (sharedText != null && !sharedText.trim().isEmpty()) {
                ByteDownNativePlugin.handleIncomingShare(sharedText);
                intent.removeExtra(Intent.EXTRA_TEXT);
            }
        }
    }
}
`;

function writeXml(relPath, content) {
  const fullPath = path.join(RES_DIR, relPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content, 'utf8');
}

function generateAndroidIconsAndSplash() {
  // 1. Launcher PNGs across all densities so Android never reverts to Capacitor's default logo
  const launcherSizes = {
    'mipmap-mdpi': 48,
    'mipmap-hdpi': 72,
    'mipmap-xhdpi': 96,
    'mipmap-xxhdpi': 144,
    'mipmap-xxxhdpi': 192,
  };
  const adaptiveForegroundSizes = {
    'mipmap-mdpi': 108,
    'mipmap-hdpi': 162,
    'mipmap-xhdpi': 216,
    'mipmap-xxhdpi': 324,
    'mipmap-xxxhdpi': 432,
  };

  for (const [folder, size] of Object.entries(launcherSizes)) {
    writeByteDownPng(path.join(RES_DIR, folder, 'ic_launcher.png'), size, 'full');
    writeByteDownPng(path.join(RES_DIR, folder, 'ic_launcher_round.png'), size, 'round');
  }

  for (const [folder, size] of Object.entries(adaptiveForegroundSizes)) {
    writeByteDownPng(path.join(RES_DIR, folder, 'ic_launcher_foreground.png'), size, 'foreground');
  }

  // Adaptive icon background & XMLs (API 26+)
  writeXml(
    'values/ic_launcher_background.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#3B2FE0</color>
</resources>
`
  );

  const adaptiveXml = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
</adaptive-icon>
`;
  writeXml('mipmap-anydpi-v26/ic_launcher.xml', adaptiveXml);
  writeXml('mipmap-anydpi-v26/ic_launcher_round.xml', adaptiveXml);

  // 2. Clean, minimal splash screen (replaces stretched/cropped default Capacitor splash image)
  writeXml(
    'values/colors.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="bytedown_splash_bg">#E8ECFF</color>
</resources>
`
  );

  writeXml(
    'values/strings.xml',
    `<?xml version='1.0' encoding='utf-8'?>
<resources>
    <string name="app_name">ByteDown</string>
    <string name="title_activity_main">ByteDown</string>
    <string name="package_name">com.bytedown.app</string>
    <string name="custom_url_scheme">com.bytedown.app</string>
</resources>
`
  );

  // Compact centered vector badge inside 288dp Android 12+ SplashScreen safe canvas (never stretched!)
  writeXml(
    'drawable/splash_mark.xml',
    `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="288dp"
    android:height="288dp"
    android:viewportWidth="288"
    android:viewportHeight="288">
    <path
        android:fillColor="#3B2FE0"
        android:pathData="M114,96h60c10,0 18,8 18,18v60c0,10 -8,18 -18,18h-60c-10,0 -18,-8 -18,-18v-60c0,-10 8,-18 18,-18z" />
    <path
        android:strokeColor="#FFFFFF"
        android:strokeWidth="7"
        android:strokeLineCap="round"
        android:strokeLineJoin="round"
        android:pathData="M144,119v31M130,139l14,14l14,-14" />
    <path
        android:fillColor="#FFC845"
        android:pathData="M126,164h36c2.2,0 4,1.8 4,4s-1.8,4 -4,4h-36c-2.2,0 -4,-1.8 -4,-4s1.8,-4 4,-4z" />
</vector>
`
  );

  // Clean pre-Android 12 splash background (soft glass gradient + compact centered mark, no stretched bitmap)
  writeXml(
    'drawable/splash.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
    <item>
        <shape android:shape="rectangle">
            <gradient
                android:angle="135"
                android:startColor="#E9EDFF"
                android:centerColor="#F1EBFF"
                android:endColor="#E4F1FF"
                android:type="linear" />
        </shape>
    </item>
    <item
        android:width="144dp"
        android:height="144dp"
        android:gravity="center"
        android:drawable="@drawable/splash_mark" />
</layer-list>
`
  );

  // Remove any legacy Capacitor full-bleed splash.png files if present
  for (const dir of fs.readdirSync(RES_DIR)) {
    if (dir.startsWith('drawable')) {
      const legacySplash = path.join(RES_DIR, dir, 'splash.png');
      if (fs.existsSync(legacySplash)) {
        fs.unlinkSync(legacySplash);
      }
    }
  }

  writeXml(
    'values/styles.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="AppTheme" parent="Theme.AppCompat.Light.NoActionBar">
        <item name="android:statusBarColor">@color/bytedown_splash_bg</item>
        <item name="android:navigationBarColor">@color/bytedown_splash_bg</item>
        <item name="android:windowLightStatusBar">true</item>
    </style>

    <style name="AppTheme.NoActionBar" parent="Theme.AppCompat.Light.NoActionBar">
        <item name="windowActionBar">false</item>
        <item name="windowNoTitle">true</item>
        <item name="android:background">@null</item>
        <item name="android:statusBarColor">@color/bytedown_splash_bg</item>
        <item name="android:navigationBarColor">@color/bytedown_splash_bg</item>
        <item name="android:windowLightStatusBar">true</item>
    </style>

    <style name="AppTheme.NoActionBarLaunch" parent="Theme.SplashScreen">
        <item name="android:background">@drawable/splash</item>
        <item name="postSplashScreenTheme">@style/AppTheme.NoActionBar</item>
    </style>
</resources>
`
  );

  writeXml(
    'values-v31/styles.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="AppTheme.NoActionBarLaunch" parent="Theme.SplashScreen">
        <item name="android:windowSplashScreenBackground">@color/bytedown_splash_bg</item>
        <item name="android:windowSplashScreenAnimatedIcon">@drawable/splash_mark</item>
        <item name="android:windowSplashScreenIconBackgroundColor">@android:color/transparent</item>
        <item name="postSplashScreenTheme">@style/AppTheme.NoActionBar</item>
    </style>
</resources>
`
  );
}

function patchAndroidManifest() {
  if (!fs.existsSync(MANIFEST_PATH)) {
    throw new Error('AndroidManifest.xml not found at ' + MANIFEST_PATH);
  }
  let xml = fs.readFileSync(MANIFEST_PATH, 'utf8');

  if (!xml.includes('android.intent.action.SEND')) {
    const shareIntentFilter = `
            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="text/plain" />
            </intent-filter>`;
    xml = xml.replace('</activity>', `${shareIntentFilter}\n        </activity>`);
  }

  if (!xml.includes('android:hardwareAccelerated')) {
    xml = xml.replace('<application', '<application\n        android:hardwareAccelerated="true"');
  }

  if (!xml.includes('android.permission.WRITE_EXTERNAL_STORAGE')) {
    const legacyPerm =
      '    <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="28" />';
    xml = xml.replace('</manifest>', `${legacyPerm}\n</manifest>`);
  }

  fs.writeFileSync(MANIFEST_PATH, xml, 'utf8');
}

function main() {
  if (!fs.existsSync(ANDROID_DIR)) {
    console.log('Adding Android platform with Capacitor...');
    runNpx(['cap', 'add', 'android']);
  }

  compileOrCopyTaizenLibs();

  fs.mkdirSync(JAVA_PKG_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(JAVA_PKG_DIR, 'ByteDownNativePlugin.java'),
    BYTEDOWN_NATIVE_PLUGIN_JAVA,
    'utf8'
  );
  fs.writeFileSync(path.join(JAVA_PKG_DIR, 'MainActivity.java'), MAIN_ACTIVITY_JAVA, 'utf8');
  patchAndroidManifest();
  generateAndroidIconsAndSplash();

  console.log('Syncing web assets, ByteDown icons, clean splash screen & Downloads/ByteDown plugin...');
  runNpx(['cap', 'sync', 'android']);
  console.log('Done! Android project is ready to build APK (run: npm run android:apk or open in Android Studio).');
}

main();
