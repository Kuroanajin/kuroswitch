# KuroSwitch

A standalone, JS-only multi-account manager plugin for **[Valenced](https://github.com/Valenced/valenced)** (Android & iOS).

KuroSwitch manages your saved Discord profiles independently without touching Discord's native `MultiAccountStore`, giving you fast switching from the YouBar or Profile tab, full 2FA sign-in, token health checks, clean session reloads, and password-encrypted backups.

---

## Features

- **YouBar Shortcut & Quick Flip**: Tap the YouBar icon to open KuroSwitch, or **long-press** it to flip directly back to your previous profile.
- **Profile Tab Trigger**: Long-press the bottom You/Profile tab to open KuroSwitch (toggleable in Settings).
- **Flexible Sign-In & Sign-Up**:
  - **Sign Up / Native Login + Auto-Add**: Saves your current account first, opens Discord's official Register / Login screen (handling CAPTCHAs and registration natively), and automatically adds the new account when you finish — or automatically restores your previous account if you close and reopen Discord without completing sign-up.
  - **Capture / Refresh Active Session** in one tap (updates existing profiles without losing custom tags or order).
  - **Email & Password Sign-In** with full **2FA** support (Authenticator TOTP, SMS verification with send button, and 8-character Backup Codes).
  - **Direct Token Input** supporting both user and bot tokens (with one-tap clipboard paste).
- **Profile Organization & Health**:
  - Custom tags/labels (e.g., `Main`, `Gaming`, `Dev`) and manual ordering (**Move Up**, **Move Down**, **Pin to Top**).
  - Instant search/filtering in both the Quick Switcher (4+ profiles) and Settings (5+ profiles).
  - Single and batched bulk **Token Health Checks** with HTTP `429` rate-limit handling that also refresh usernames and avatars.
- **Session Hygiene & Storage**:
  - **Clean Reload on Switch**: Reloads the app after switching (`reloadApp()`) to flush in-memory caches, drafts, and UI state from the previous session.
  - **Notification Isolation**: Filters in-app Flux `NOTIFICATION_CREATE` events targeted at non-active accounts.
  - **Local Disk Mirror**: Serialized write-queued mirror to `${pluginStorageDirFor(id)}/kuroswitch.vault.json` that automatically reconciles on startup.
  - **Opt-In Raw Token Access**: Copying raw tokens and exporting plaintext JSON are locked behind an explicit toggle (disabled by default).
- **Authenticated Encrypted Backups**:
  - Pure-JS, Hermes-safe **PBKDF2-HMAC-SHA256** (10,000 iterations, precomputed SHA-256 midstates, async-chunked so the UI never freezes) + **HMAC-SHA256 CTR** Encrypt-then-MAC.
  - Supports restoring encrypted/plain KuroSwitch backups as well as generic JSON account lists, with optional duplicate overwrite.
- **Native Themed UI**: Built with Valenced `<Page>` and Discord's `<Design>` components, live-subscribed to `UserStore` so it adapts to Light, Dark, AMOLED, and custom themes.

---

## Installation

### Option 1: Add the Plugin Repository in Valenced (Recommended)

Once published to GitHub Pages, add the repository URL in Valenced:

1. Open **Discord (Valenced) → Settings → Valenced → Plugins → Repositories**.
2. Add the repository URL:
   ```text
   https://kuroanajin.github.io/kuroswitch
   ```
3. Browse the repository, install **KuroSwitch**, and enable it.
4. Restart Discord when prompted so the YouBar and Profile tab hooks initialize cleanly.

### Option 2: Install a Built ZIP Locally

Build the archive locally with `bun run package`, which outputs:

```text
build/dist/kuroana.kuroswitch@<version>.zip
```

Serve it to your phone over ADB (see [Local Testing via ADB](#local-testing-via-adb)) or import it through Valenced's plugin installer.

---

## Usage

### 1. Adding Profiles

Open **Settings → Valenced → Plugins → KuroSwitch** (or open KuroSwitch from the YouBar):

- **Capture Active**: Saves your currently signed-in account's token in one tap. If it is already saved, tapping **Refresh** updates its token while preserving its custom tag and list position.
- **+ Add → Sign Up / Native Login + Auto-Add**: Saves your active account, opens Discord's official Register / Login flow, and automatically adds the new account to KuroSwitch once Discord finishes signing in.
- **+ Add → Email & Password**: Signs in directly via Discord's auth API. If 2FA is enabled, KuroSwitch automatically prompts for an Authenticator (TOTP), SMS, or Backup code.
- **+ Add → User or Bot Token**: Validates a pasted token against `/users/@me` and adds or updates the profile.

### 2. Switching Accounts

- **YouBar Shortcut**: Tap the group icon in the YouBar to open the Quick Switcher sheet, then tap any profile to switch.
- **Quick Flip**: Long-press the YouBar icon to immediately switch back to your previous profile (requires **Remember Last Profile** to be enabled).
- **Profile Tab Long-Press**: Hold the bottom You/Profile tab to open KuroSwitch.

### 3. Managing Profiles

Tap any profile in **Settings** (or tap the `•••` icon beside a profile in the Quick Switcher) to:

- Switch to that profile.
- Add or edit a custom tag/label.
- Reorder (**Move Up**, **Move Down**, **Pin to Top**).
- Run **Check Token Health** or **Replace Token**.
- **Copy Raw Token** (only visible when **Allow Raw Token Access** is enabled).
- **Remove Profile**.

### 4. Encrypted Backup & Restore

Open **Settings → KuroSwitch → Encrypted Backup & Restore**:

- **Export**: Choose a password (minimum 4 characters) and tap **Copy Encrypted Backup** to copy an authenticated encrypted JSON payload to your clipboard.
- **Restore**: Load the JSON from your clipboard (or paste it), enter the password if encrypted, optionally enable **Overwrite Existing Profiles**, and tap **Restore Profiles**.

---

## Settings Reference

| Setting | Default | Description |
| --- | --- | --- |
| **YouBar Shortcut** | On | Shows the KuroSwitch icon button in the YouBar (tap to switch, long-press to Quick Flip). |
| **Hold Profile Tab for KuroSwitch** | On | Opens KuroSwitch when long-pressing the bottom You/Profile tab. |
| **Prefer @username** | Off | Displays `@username` instead of global display names in profile lists. |
| **Clean Reload on Switch** | On | Reloads the app right after switching to clear in-memory caches and UI state. |
| **Remember Last Profile** | On | Saves the previous profile ID locally for YouBar Quick Flip. Turning it off immediately clears the stored ID. |
| **Isolate Active Notifications** | On | Suppresses in-app Flux `NOTIFICATION_CREATE` events meant for non-active accounts. |
| **Local Disk Mirror** | On | Mirrors saved profiles to `kuroswitch.vault.json` inside plugin storage. Turning it off deletes the mirror file. |
| **Confirm Profile Removal** | On | Prompts for confirmation before deleting a profile. |
| **Allow Raw Token Access** | Off | Unlocks **Copy Raw Token** and **Copy Unencrypted JSON** export. |

> **Privacy note:** KuroSwitch manages local sessions inside a single Discord installation. It does not alter Discord's network/protocol headers or isolate OS-level device/network identifiers (such as IP address or OS push tokens).

---

## Development

### Prerequisites

- [Bun](https://bun.sh/) (`>= 1.2`)

### Commands

```sh
bun install            # Install dependencies
bun run lint:types     # Strict TypeScript type-check
bun run lint           # Biome lint and format check
bun run lint:fix       # Auto-format and apply safe Biome fixes
bun test               # Run cipher and profile reducer unit tests
bun run build          # Bundle JS -> plugins/kuroswitch/build/js/index.js
bun run package        # Build & package -> build/dist/kuroana.kuroswitch@<version>.zip
bun run serve          # Serve a local Valenced repository (index.json + ZIP)
```

### Local Testing via ADB

```sh
bun run package
bun run serve -- --base-url http://127.0.0.1:8080
adb reverse tcp:8080 tcp:8080
```

Add `http://127.0.0.1:8080` as a repository inside Valenced on your device.

### Automated Releases (GitHub Pages)

This repository includes GitHub Actions workflows (`.github/workflows/release.yml` and `publish-index.yml`):

1. Push to `main`.
2. Enable **GitHub Pages** in your repository settings (**Settings → Pages → Source: Deploy from a branch → `gh-pages` / `(root)`**).
3. Whenever you bump `"version"` in `plugins/kuroswitch/manifest.json` and push to `main`, GitHub Actions automatically verifies types/lint/tests, packages the ZIP, updates `pool/` and `index.json` on `gh-pages`, and creates a GitHub Release tag.

---

## License

Licensed under the [GNU General Public License v3.0](LICENSE).
