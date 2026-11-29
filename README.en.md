中文 | [English](README.en.md)
# DSH for Android

Package [DeepSeek Harness](https://www.npmjs.com/package/@deepseek-ai/dsh) (DSH) into a **standalone Android app**.

Install one APK and it works: **no Termux, no proot, no computer needed**. The runtime (Node, bash, ripgrep, coreutils) is embedded in the APK.
Device control (read the screen, tap, type) needs one privileged channel. **You can use it with nothing installed**: enable the accessibility service and grant screen capture once. Prefer less friction? Install Shizuku. Have root? That works too. See [Device capabilities](#device-capabilities-zero-install-first-shizuku-second-root-last).

> **Status**: Working. Verified on an Android 17 device (screen capture, tapping, file reads and writes, image uploads, and the plugin system all work).
> **The trade-off**: `targetSdk` must stay at 28, so this **cannot ship on Google Play**. Why: [docs/PITFALLS.md](docs/PITFALLS.md).

| Current version | |
|---|---|
| This project | **1.0.24** (`versionCode` 10024) |
| Embedded DSH | **0.2.1-rc.2** |
| `versionName` | `1.0.24+dsh.0.2.1-rc.2` |
| APK | `DSH-Android-v1.0.24-dsh0.2.1-rc.2.apk`, about **234 MB** (~600 MB of runtime once extracted) |

---

## What this repository does not contain

- **No memory plugin** (`dsh-memory` / `tan-memory`). That is a separate project with its own repository and releases; install it yourself if you want it.
- **No third-party plugin source.** Two plugins ship inside the APK payload; see [License](#license) for their terms and obligations.
- **No signing keys.** `*.jks` and `*.keystore` are excluded by `.gitignore`.

---

## What it looks like

- The WebView runs the **real DSH web UI** — the same source, not a rewrite
- Main view, plugins, themes, and agents all match the desktop build
- One extra built-in surface: a **device-control interface** (screen capture / tap / swipe / type / OCR / launch apps) over a `su` channel
- Sessions, attachments, and credentials live in the app's private directory and survive upgrades
- The **native console shown at startup is themable** — colors and a background image come from a text file on the device, no rebuild needed

---

## Console appearance

The app opens on a native console (title / status / buttons / run log). It reads a config file from the device:

```ini
# /sdcard/DSH/launcher/theme.conf
background   = /sdcard/Pictures/wallpaper.jpg   # or just drop a bg.jpg next to this file
scrim        = 0.62      # background image opacity (darkening veil)
card_opacity = 0.88      # panel/card opacity; only meaningful with a background image
bg           = #0B1220   # base color, also the fallback behind the image
card         = #111827
primary      = #4F6BFF
text         = #F3F4F6
```

Changes apply on the **next launch**. If the image is unreadable or permission is missing, the app falls back to a solid color and keeps working.
On first run the app writes a `theme.example.conf` containing every key and its default. The full key list, fallbacks, and troubleshooting table are in **[docs/APPEARANCE.md](docs/APPEARANCE.md)**.

---

## Getting started

### Prerequisites

- A Linux build machine (x86_64 or aarch64)
- JDK 21
- `android-sdk/build-tools/29.0.3` (provides `aapt2` / `zipalign` / `apksigner`)
- **D8** (`r8.jar` from the R8 distribution; it produces the dex. `dalvik-exchange`/dx cannot compile Shizuku's invokedynamic)
- Android platform jar (**API 30**)
- Node.js (used by `install-dsh.sh` to fetch packages)

**No Gradle required.** The build is a hand-rolled `aapt2 → javac → D8 → zipalign → apksigner` pipeline (D8 rather than dx because Shizuku's library uses invokedynamic, which dx cannot compile).

### Three-step build

```bash
# 1. Install DSH cleanly (fetch npm packages into bionic-dsh/)
bash scripts/install-dsh.sh

# 2. Stage the embedded runtime (Termux bionic binaries + DSH + patches)
bash scripts/stage-bionic-assets.sh

# 3. Produce the APK
bash scripts/build-app.sh
```

Output: `DSH-Android.apk`, signed with `keystore.jks` (the script generates it on first run — **keep it safe; lose it and you can no longer upgrade in place**).

### One source of truth for versions

Versions are defined in exactly one place: the **`VERSION`** file at the repository root. Build scripts, the APK filename, `AndroidManifest.xml`, and the docs all read from it.

```
APP_VERSION=1.0.24           project version (matches Git tag v1.0.24)
APP_VERSION_CODE=10024       Android versionCode (= 1*10000 + 0*100 + 24; also update the manifest, since aapt2's --version-code only applies when the manifest omits it)
DSH_VERSION=0.2.1-rc.2       embedded DeepSeek Harness version
```

The APK's `versionName` carries both layers: **`1.0.24+dsh.0.2.1-rc.2`**.
The artifact is named `DSH-Android-v1.0.24-dsh0.2.1-rc.2.apk`.
The app logs a `versions: app … · dsh …` line at startup — that line tells you which layer a bug report is about.

**Verify a download** (the signing certificate is stable across releases):

```bash
apksigner verify --print-certs DSH-Android-v1.0.24-dsh0.2.1-rc.2.apk | grep "SHA-256 digest"
```

⚠️ **Anyone who installed the official APK cannot upgrade with a self-built one** — different signatures, and Android refuses the install. You must uninstall first (which wipes app data). If you plan to build for yourself long-term, use your own keystore from the very first build.

### Patching the embedded payload

DSH targets Linux/macOS, so Android needs a number of fixes (hard links, seccomp, native modules, and so on). Those changes are maintained as patches:

```bash
bash patches/apply-payload-patches.sh <runtime directory>
```

Every patch is idempotent (it matches an anchor string and skips if already applied). See [patches/README.en.md](patches/README.en.md).

---

## Architecture

```
┌─────────────────────────────────────────────────────────┐
│ MainActivity                                            │
│  ├─ log panel / Chinese console buttons / WebView host  │
│  ├─ LauncherTheme   console colors + background (reads /sdcard config) │
│  ├─ onShowFileChooser → system picker → local staging → page │
│  └─ onConsoleMessage → browser console into the app log │
├─────────────────────────────────────────────────────────┤
│ NodeServer (foreground service)                         │
│  ├─ prepare()      extract payload (rename the old tree away, never delete in place) │
│  ├─ prepareProfile() build the profile's node_modules view │
│  ├─ start dsh web, mirror stdout/stderr to a /sdcard log │
│  └─ env: PATH / HOME / TMPDIR / LD_LIBRARY_PATH …       │
├─────────────────────────────────────────────────────────┤
│ TarExtractor   hand-written tar parser (PAX / GNU long names / resume) │
│ DeviceServer   127.0.0.1 device control (su channel, argument allowlist) │
│ DiagnosticServer  read-only status endpoint (in-app)    │
│ SelfUpdater / UpdateProvider  self-update (optional)    │
└─────────────────────────────────────────────────────────┘
          ↓ embedded payload (assets/runtime.tar.gz)
   usr/bin/{node,bash,rg,cat,ls,cp,…}   bionic binaries
   dsh/node_modules/@deepseek-ai/…      DSH and plugins
```

### Startup sequence

1. Extract `assets/runtime.tar.gz` into `files/runtime/` (~600 MB extracted)
2. Create `$DSH_HOME/profiles/web/node_modules` (a real directory plus a symlink view)
3. Sideload `/sdcard/DSH/plugins/*.tgz` (optional plugins)
4. Start `node dsh/lib/bin.js web --port 3220`
5. Poll the page until the client plugin graph is injected, then attach the WebView

---

## Key design decisions

### Why bionic, not glibc or musl

Android's seccomp filter kills any runtime that registers `rseq` at startup:

| Runtime | Result |
|---|---|
| glibc (static or dynamic) | `exit=159` (128+SIGSYS) — **never starts** |
| musl | `--version` works; the first line of JS exits 159 |
| **bionic (Termux build)** | ✅ works |

So the embedded runtime comes entirely from Termux's bionic builds. This is the single most important conclusion in this project.

### Why targetSdk is 28

Android 10+ enforces W^X: an app may not execute files it wrote itself — and this approach is exactly "unpack binaries into the app directory, then execute them".
`targetSdk ≤ 28` is the only way around that policy without root.

**The cost**: it cannot ship on Google Play (which enforces a minimum targetSdk). That is inherent to the approach, not a bug to fix.

### Why cleanup renames instead of deleting

An upgrade replaces the whole payload. The old tree may contain files owned by root (left over from earlier experiments); the app can neither modify nor delete them — a plain recursive delete fails silently, and extraction then stalls on one file with `EACCES`.

**Renaming only needs write permission on the parent directory**, so the old tree is first `rename`d to `runtime.stale-<timestamp>` and deleted afterwards (failure there is harmless). Extraction always faces an empty directory.

### Why there is no resume

Resuming used to be implemented (recording an entry index plus an offset). But a checkpoint is only valid for **the archive that produced it** — resume against a different archive reads garbage and fails on the same file forever.

**Extraction now always starts from an empty tree** (~6 seconds). Saving 6 seconds is not worth a heap of dirty state.

---

## Relationship to other mobile approaches

There are two ways to run DSH on Android today, each with its own cost. Being explicit about the cost is more useful than labeling camps — neither replaces the other; they simply book the cost to different accounts.

|  | Container camp (proot + full glibc rootfs) | This project (Termux bionic) |
|---|---|---|
| **Approach** | proot/proroot + a full distro rootfs | Run Termux packages directly on Android bionic |
| **Install effort** | Install the APK, done | Install the APK, done (this project ships it built) |
| **Environment** | Full Ubuntu, `apt` works, native modules just run | Every bionic difference must be **patched or rebuilt** |
| **Runtime overhead** | A container layer (proroot has no ptrace cost) | No container layer, theoretically fastest |
| **Installing more software** | `apt install` | Build a bionic version yourself, or fold it into the payload |
| **Size** | A whole distro | Only the binaries actually used |
| **Sandboxing** | Restricted on both sides | Restricted on both sides |
| **Tracking upstream** | Swap the rootfs / reinstall packages — **near zero cost** | **Every upstream change means re-applying every patch** |

### The honest trade-off

**This project moves the cost from "runtime" to "maintenance".** The payload carries a dozen-plus patches (`patches/apply-payload-patches.sh`), each tied to a bionic or app-sandbox difference: `flock` unsupported, `link()` denied, directory `fsync` walking to the root, glibc native modules failing to load, `dx` silently dropping classes, and so on. **Those patches are an ongoing cost**: when upstream touches related code, they must be relocated, re-applied, and re-verified (that is why `docs/PITFALLS.md` and the pre-release checks exist).

**If your goal is to track upstream long-term**, the container camp is less work.
**If your goal is a small, fast, root-free app**, this project fits better.

### Device capabilities: zero install first, Shizuku second, root last

Commands like `screencap` and `input` are callable only by shell or root; a normal app cannot invoke them. The app's `DeviceShell` picks a backend **per operation type** rather than routing everything through one channel:

```
capture  → Backend.capture()            MediaProjection (screen capture) | screencap (Shizuku / su)
input    → Backend.tap/swipe/key/text   accessibility dispatchGesture / ACTION_SET_TEXT | input (Shizuku / su)
shell    → Backend.exec()               arbitrary commands (Shizuku / su only; accessibility cannot)
```

Priority is ordered by **how much the user must do**, least first:

| Order | Channel | What the user does | What it enables |
|---|---|---|---|
| 1 | **Accessibility + screen capture** | Enable accessibility, grant capture once | tap ✓ swipe ✓ type ✓ read UI ✓ screenshot ✓ |
| 2 | **Shizuku** | Install Shizuku, allow once | the above + arbitrary shell commands |
| 3 | **root** | Already rooted | everything |
| — | none | — | returns `NO_PRIVILEGE`, listing the three paths above |

The status line shows **which channel each operation type resolved to**:

```
device: capture=MediaProjection | input=accessibility | shell=su | ui=accessibility
```

Implementation notes:

- **Screen-capture grants do not survive a process restart** (the system treats them as single-use). Grant again; the console's "screen capture" line shows whether it is valid
- **Accessibility cannot take screenshots**, which is why capture prefers MediaProjection over accessibility
- Missing permissions **never fail silently**: the error message lists all four paths (enable accessibility / grant capture / install Shizuku / use root)
- All three channels implement one `Backend` interface; adding a channel means one class plus one routing-table line, with no changes above it or in plugins

## Why not just use Termux

The Termux route (Termux + proot-distro) can run any Linux program, at these costs:

1. The user must install Termux, switch mirrors, install a distro, install Node — **a bar most people will not clear**
2. proot translates system calls in userspace; I/O is noticeably slower
3. The user must maintain the environment by hand inside Termux

This project **embeds the whole runtime in the APK**; the user installs one package.

What it costs: the payload must be extracted before execution (hence `targetSdk` 28), only bionic binaries can be used, and there is **a pile of platform pitfalls** — all documented in [docs/PITFALLS.md](docs/PITFALLS.md).

---

## FAQ

**Q: Why is `targetSdk` 28? Can it change?**
No. Android 10+ W^X forbids executing files the app wrote, and this approach is precisely "extract into the app directory, then execute". `targetSdk ≤ 28` is the only legal way around it. The cost is that Google Play is out.

**Q: Why is the APK so large?**
It embeds a full Node.js (45 MB) plus DSH and its dependencies plus a set of coreutils. About 600 MB once extracted, which is why the first launch spends a few seconds unpacking.

**Q: Will it ever support iOS?**
No. iOS forbids fork/exec and forbids executing dynamically generated code, so the premise fails.

**Q: Images display, but some image processing is unavailable?**
Native image libraries (`sharp` / libvips) have no Android build. This project parses image headers in pure JS and sends the original when resizing is needed (the vision API accepts up to 32 MiB per image, which suffices). Real image editing (crop, filters, format conversion) is unavailable in this environment.

**Q: Where do plugins live, and do upgrades lose them?**
In `files/home/.dsh/profiles/web/node_modules` (a **real directory** in the user data area). Runtime packages are symlinked in, so replacing the runtime during an upgrade leaves your plugins untouched.

**Q: How do I install a third-party plugin?**
Drop an npm tarball into `/sdcard/DSH/plugins/` and restart the app. Check the plugin's license first — **some plugins forbid commercial use or redistribution** (see [THIRD-PARTY.md](THIRD-PARTY.md)).

**Q: Is the memory plugin built in?**
No. The memory engine is a separate project with its own releases. Install it into `/sdcard/DSH/plugins/` following its own instructions.

---

## A note on credential mirroring (security trade-off)

The app mirrors `.credentials.yaml` to `/sdcard/DSH/.dsh-state/` so that **reinstalling does not require re-entering the API key**.

The cost: that mirror sits on shared storage, where any app with storage permission can read it.
(Also, `chmod 600` on FUSE is decorative — the mode shown is not access control.)

**To actually disable it you need a switch file** (the mirror is rebuilt on every launch, so deleting the directory alone does nothing — it comes back next launch):

```bash
mkdir -p /sdcard/DSH/.dsh-state && touch /sdcard/DSH/.dsh-state/NO-BACKUP
```

With that file present the app neither mirrors nor restores (`restoreUserState` / `backupUserState` both skip it), at the cost of re-entering the API key after a reinstall. Delete the file to restore the previous behavior.

## Known limitations

| Limitation | Notes |
|---|---|
| **No iOS** | iOS forbids fork/exec; the approach fundamentally does not apply |
| **Not on Google Play** | See targetSdk 28 above |
| **Large APK** | About 234 MB (the whole Node runtime is inside; ~600 MB extracted) |
| **Native modules** | Any npm package shipping a prebuilt `.node` has no Android build; you must handle it yourself |
| **Slow first launch** | ~6 seconds to extract (one time only) |
| **Verified on one device only** | Only an Android 17 device has been validated; other models and versions may have uncovered differences |

---

## Platform pitfalls

**This section is the most valuable part of the project.** The full version lives in [docs/PITFALLS.md](docs/PITFALLS.md), with the **symptom, root cause, verification method, and fix** for each item:

- glibc / musl / bionic differences under seccomp (including the `tsys.bin` syscall probe tool)
- `flock` unsupported → correct degradation in a single-process environment
- `link()` denied → atomic publish must use "lock + rename", **never copyFile**
- Directory `fsync` walking to the root → `EACCES`
- Native image libraries such as `sharp` fail to load → pure-JS header parsing instead
- WebView does not handle `<input type=file>` by default (and the result must be returned, or it hangs forever)
- Older WebView kernels (< Chrome 100) lack `Promise.withResolvers` / `AbortSignal.any`; the client dies at import time and the page sits at "reconnecting" forever → inject an inline polyfill
- `dx` **silently drops** whole classes that reference newer APIs (a successful compile does not mean the code is in the dex)
- Empty client plugin graph → a 3709-byte page

---

## License

- **This project's code** (`app/`, `scripts/`, `patches/`, `tools/`): **MIT**, see [LICENSE](LICENSE)
- **Embedded DSH**: MIT (`@deepseek-ai/dsh` and its dependencies, ~568 package directories under `node_modules`)
- **Embedded Termux binaries**: their respective licenses, including **GPL** components (coreutils, bash, busybox)
- The third-party inventory and obligations are in [THIRD-PARTY.md](THIRD-PARTY.md); the full notice text that travels inside the APK is `THIRD-PARTY-NOTICES.md` (packed with the payload, available at `files/runtime/THIRD-PARTY-NOTICES.md` after install, and printed by the diagnostics page at `http://127.0.0.1:3097/`)

### Repository and APK are two different things

**This repository contains no third-party plugin source.** `app/`, `patches/`, `scripts/`, and `tools/` hold only this project's own MIT code; plugins are not committed.

**The released APK does ship plugins**, packed with the payload (`assets/runtime.tar.gz`); their source is not in this repository:

| Plugin in the APK | License | Purpose |
|---|---|---|
| `dsh-screen-operate` 0.1.5 | **Not declared** | On-device screen reading and operation; core functionality. Its 0.1.4 baseline came from the APK payload distributed by the [upstream repository](https://github.com/yhm080315-sudo/dsh-android) and was never published as source; no `license` field in `package.json`, no `LICENSE` in the package |
| `dsh-web-mobile` 3.0.5 | **MIT** (author mexiaosh) | Mobile UI adaptation: lays the web UI out for portrait/narrow screens. MIT text included |
| `dsh-deephand-preview` 0.3.3 | This project's own | Sidebar file preview and produced-files panel |
| `dsh-speech-sherpa` 0.1.1 | This project's own | On-device speech recognition (sherpa-onnx + SenseVoiceSmall) |

⚠️ **The origin and license of `dsh-screen-operate` are unconfirmed** (it is not on npm and ships no `LICENSE`).
Redistributing code with no license grant is not authorized — **before publishing an APK that contains it, either obtain permission from its author or remove it from the payload**.
Section 1.1 of `THIRD-PARTY-NOTICES.md` says the same.

Earlier APKs also carried `dsh-skin-whale-fantasy` (`CC-BY-NC-SA-4.0`, non-commercial and share-alike — it cannot be redistributed in a bundle), plus `dsh-boot-animation` and `dsh-pro-mode-splash`, all since removed. On upgrade the app clears any leftover rows for them from the profile config — leaving them would make the Loader fail with "referenced plugin does not exist".

---

## Acknowledgements

- [dsh-android](https://github.com/yhm080315-sudo/dsh-android) (MIT) — **this project's upstream**:
  the original DSH-for-Android packaging work, where earlier releases were also published;
  the `dsh-screen-operate` 0.1.4 baseline in the APK payload comes from the payload it distributed
- [DeepSeek Harness](https://www.npmjs.com/package/@deepseek-ai/dsh) — the thing being ported
- [Termux](https://termux.dev) — provided the only bionic runtime that survives an Android app sandbox
- [dsh-web-mobile](https://www.npmjs.com/package/dsh-web-mobile) (author mexiaosh, MIT) — mobile UI adaptation
- [Shizuku](https://shizuku.rikka.app) (Apache-2.0) — a root-free shell channel
- [xAI grok-build](https://github.com/xai-org/grok-build), [PhoneBuddy SDK](https://github.com/APUS-AI-Lab/PhoneBuddySDK) — another route for mobile agent engines (pure Rust, zero subprocesses); this project's trade-offs are the exact opposite and make for useful contrast
