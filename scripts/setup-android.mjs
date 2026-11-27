import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const ANDROID_DIR = path.join(ROOT, 'android');
const JAVA_PKG_DIR = path.join(ANDROID_DIR, 'app/src/main/java/com/nirnaydown/app');
const MANIFEST_PATH = path.join(ANDROID_DIR, 'app/src/main/AndroidManifest.xml');

const NPX_BIN = process.platform === 'win32' ? 'npx.cmd' : 'npx';

function runNpx(args) {
  execFileSync(NPX_BIN, args, { cwd: ROOT, stdio: 'inherit' });
}

const NIRNAY_NATIVE_PLUGIN_JAVA = `package com.nirnaydown.app;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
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

@CapacitorPlugin(name = "NirnayNative")
public class NirnayNativePlugin extends Plugin {
    private static final String APP_FOLDER = "NirnayDown";
    private static final int MAX_REDIRECTS = 4;
    private static final long MAX_BYTES = 250L * 1024L * 1024L;
    private static final ExecutorService DOWNLOAD_EXECUTOR = Executors.newSingleThreadExecutor();

    private static volatile String pendingShareText = null;
    private static volatile NirnayNativePlugin activeInstance = null;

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
        NirnayNativePlugin instance = activeInstance;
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
        final String rawFilename = call.getString("filename", "NirnayDown_media.mp4");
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
        if (input == null) return "NirnayDown_media.mp4";
        String cleaned = input.replaceAll("[^a-zA-Z0-9._-]", "_").replaceAll("^\\\\.+", "");
        if (cleaned.length() > 120) {
            cleaned = cleaned.substring(0, 120);
        }
        return cleaned.isEmpty() ? "NirnayDown_media.mp4" : cleaned;
    }
}
`;

const MAIN_ACTIVITY_JAVA = `package com.nirnaydown.app;

import android.content.Intent;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NirnayNativePlugin.class);
        super.onCreate(savedInstanceState);
        handleShareIntent(getIntent());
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
                NirnayNativePlugin.handleIncomingShare(sharedText);
                intent.removeExtra(Intent.EXTRA_TEXT);
            }
        }
    }
}
`;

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

  fs.mkdirSync(JAVA_PKG_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(JAVA_PKG_DIR, 'NirnayNativePlugin.java'),
    NIRNAY_NATIVE_PLUGIN_JAVA,
    'utf8'
  );
  fs.writeFileSync(path.join(JAVA_PKG_DIR, 'MainActivity.java'), MAIN_ACTIVITY_JAVA, 'utf8');
  patchAndroidManifest();

  console.log('Syncing web assets & native Android Share Menu + Downloads/NirnayDown plugin...');
  runNpx(['cap', 'sync', 'android']);
  console.log('Done! Android project is ready to build APK (run: npm run android:apk or open in Android Studio).');
}

main();
