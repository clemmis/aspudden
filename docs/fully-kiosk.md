# Denver PFF-1042LWMK3 + Fully Kiosk Browser

Fully Kiosk is assumed to be installed already. Menu names differ slightly between Fully versions, and some options need a **PLUS** licence (marked ⓟ). Verify each one on the device.

## 1. Find out what the device actually is (ADB)

```bash
adb shell getprop ro.build.version.release                       # Android version
adb shell dumpsys package com.google.android.webview | grep versionName   # System WebView (may be com.android.webview)
adb shell wm size && adb shell wm density                         # physical px and dpi → CSS px = px / (dpi/160)
adb shell settings get global auto_time                           # 1 = network time on
```

Then open Settings → System in the dashboard. It shows the real CSS viewport (`innerWidth×innerHeight @ DPR`) and the user agent. Send those values over so the build target and layout can be pinned. With density 160 and the bars hidden, the viewport should be 1280×800 @ 1x.

## 2. Clock correctness

The dashboard never fetches the time. It trusts Android. Turn on Android **Settings → System → Date & time → Use network-provided time** and set the time zone to **Europe/Stockholm** (or Use network-provided time zone). From ADB:

```bash
adb shell settings put global auto_time 1
adb shell settings put global auto_time_zone 1
adb shell service call alarm 3 s16 Europe/Stockholm   # if the zone is wrong
```

## 3. Fully Kiosk settings

| Area | Setting |
|---|---|
| Web Content Settings | **Start URL**: `https://USERNAME.github.io/home-dashboard/` |
| Web Content Settings | Enable zoom: off. Autoplay videos: off. |
| Web Browsing Settings | Pull to refresh: off. Swipe navigation: off. Enable back button: off. |
| Web Browsing / Kiosk ⓟ | **URL whitelist**: `https://USERNAME.github.io/*`, `https://accounts.spotify.com/*` (needed once for the Spotify login). This stops accidental navigation. |
| Toolbars & Appearance | Show address bar, tabs and progress bar: off. **Fullscreen mode**: on. **Hide status bar** and **Hide navigation bar**: on where the ROM allows. |
| Device Management | **Screen orientation**: Landscape. **Keep screen on**: on. Screen brightness: about 60 % as a baseline. |
| Device Management | **Launch on boot**: on. On Android 10+ also grant "Display over other apps", or Fully cannot start itself. |
| Web Auto Reload | **Reload on network reconnect**: on. Reload on screen on: on. Optional auto-reload every 24 h as a safety net. |
| Screensaver ⓟ | Off. The dashboard's night mode does this job. |
| Advanced Web Settings ⓟ | **Enable JavaScript Interface**: on only if you want hardware brightness from the app (Settings → Utseende → "Skärmljus via Fully"). |
| Remote Admin | If you use it, set a password there. The dashboard never knows or stores it. |
| Frameo | Stop Frameo from launching on boot or taking focus, so Fully stays in front. |

## 4. Sleep and wake

The default is that the screen stays on, and night mode dims the interface and shows only the clock. If you'd rather have the panel turn off at night, use Fully's **Scheduled Wake-up / Sleep** ⓟ (for example sleep 00:30–06:00). Fully reloads on screen-on, and the app resumes and refetches stale data on `visibilitychange`.

## 5. Brightness

- Software dimming (always available) darkens pixels with an overlay. It doesn't change the backlight or power draw.
- Hardware brightness (ⓟ, JS interface) is set per mode: Morgon 70, Dag 60, Kväll 35, Natt 12 %, editable in Settings. The app checks for `window.fully.setScreenBrightness` before using it.

## 6. Acceptance checks on the device

- [ ] No scrollbars, no letterboxing, nothing clipped in all four modes.
- [ ] Mode selector and cards respond to touch on the first tap.
- [ ] The clock rolls over at the minute boundary, including after the screen wakes.
- [ ] Departures and status load (or the proxy is configured).
- [ ] Spotify login completes and controls an existing device. A token refresh still works after 1 h.
- [ ] Night idle returns after 60 s. A tap wakes it.
- [ ] Unplug the Wi-Fi for 10 min and plug it back in: data recovers without a reload.
- [ ] Soak test 24–72 h: check `adb shell dumpsys meminfo de.ozerov.fully` at the start and the end, and look for steady memory and no slowdown.
