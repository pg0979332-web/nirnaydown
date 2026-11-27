# NirnayDown

Instagram Reel, Photo, and Carousel downloader built with React, Vite, Express, and Capacitor.

## 1. Zero-Server Android App (APK)

When packaged as an Android app, NirnayDown runs **100% directly on the phone** (no external backend server required):
- Extracts public Instagram reels, photos, and carousels on-device via `CapacitorHttp`.
- Saves videos and photos directly into **`Downloads/NirnayDown/`** via Android `MediaStore.Downloads`.
- Appears in **Instagram's Share Menu** (`ACTION_SEND`) and auto-starts downloads as soon as you share a reel or post.

### Build the Android APK (requires Node.js 20+ and Android SDK / Android Studio)
```bash
npm install
npm run android:apk
```
Or run `npm run android:setup` and open the generated `android/` folder in Android Studio.

## 2. Web App (Optional Server Mode)

```bash
npm install
npm run dev
```

For production web hosting:
```bash
npm install
npm run build
NODE_ENV=production npm start       # Node 22+
# or on Node 18/20:
NODE_ENV=production npm run start:tsx
```

If `yt-dlp` is installed on the host machine, the server automatically uses it as a fallback whenever Instagram's embed endpoint is unavailable.
