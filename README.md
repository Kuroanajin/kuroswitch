# KuroSwitch

A standalone, JS-only multi-account manager plugin for **[Valenced](https://github.com/Valenced/valenced)** (Android & iOS).

KuroSwitch manages your saved Discord profiles independently without touching Discord's native `MultiAccountStore`, giving you fast switching from the YouBar or Profile tab, unified Sign In / Sign Up with auto-save and a floating return pill, token health checks, clean session reloads, and password-encrypted backups.

---

## Features

- **YouBar Shortcut & Quick Flip**: Tap the YouBar icon to open KuroSwitch, or **long-press** it to flip directly back to your previous profile.
- **Profile Tab Trigger**: Long-press the bottom You/Profile tab to open KuroSwitch (toggleable in Settings).
- **Simple Sign-In & Sign-Up**:
  - **Sign In / Sign Up**: Saves your current account first, opens Discord's official Login / Register screen (handling 2FA, passkeys, CAPTCHAs, and new account sign-up natively), and shows a compact floating **`← Back to @username`** pill in the top-right corner (which automatically hides while toasts are shown) so you can cancel in one tap, with automatic restore on restart as backup. Once done, the new account is saved automatically.
  - **Save / Update Active Account** in one tap right from the top card.
  - **Use Token** for Discord user account tokens (with one-tap clipboard paste; bot tokens are rejected).
- **Anti-Logout Guards & Auto-Sync**:
  - **Unsaved Session Guard**: Prompts to **Save & Switch** if your active account isn't saved in KuroSwitch yet.
  - **Expired Token Guard & Optional Verify Before Switch**: Warns before switching into an expired profile (offering 1-tap **Sign In to Refresh** or **Replace Token**), and optionally runs a fast pre-flight `/users/@me` check before switching to prevent surprise logouts.
  - **Silent Auto-Sync**: Automatically refreshes saved active account tokens, usernames, and avatars in the background.
- **Profile Organization & Health**:
  - Colored custom tags (`slate`, `blurple`, `green`, `amber`, `crimson`, `violet`, `cyan`) with interactive **Tag Filter Chips**, private notes (included in encrypted backups), and quick sorting (**Manual**, **Recent**, **A–Z**) with relative last-used timestamps.
  - Direct switching from both the Quick Switcher and Settings, instant search across usernames/tags/notes, and direct 1-tap **Edit** & **Remove** buttons on every row.
  - Single and cancellable batched bulk **Token Health Checks** with HTTP `429` rate-limit handling, 1-tap **Remove Expired Profiles**, **Sign In to Refresh**, and **Copy User ID**.
- **Session Hygiene, PIN Lock & Privacy Under the Hood**:
  - **Optional Local PIN Lock**: Salted PBKDF2-SHA256 local PIN with a reactive 5-minute unlocked window, 5-attempt brute-force cooldown (30s), automatic re-lock whenever Discord goes to the background, instant **Lock Now**, and a **Locked Vault** shield in Settings that hides your saved accounts and private notes until unlocked.
  - **Auto-Clear Clipboard**: Automatically wipes copied raw tokens after 30s and copied backup payloads after 60s (only if the clipboard still holds the same copied value).
  - **Cryptographic Hygiene & Redacted Logs**: Zeroes intermediate key/HMAC/PIN byte buffers after derivation and redacts token-shaped substrings from error logs.
  - **Clean Reload on Switch**: Reloads the app after switching (`reloadApp()`) to flush in-memory caches, drafts, and UI state from the previous session.
  - **Notification Isolation**: Filters in-app Flux `NOTIFICATION_CREATE` events targeted at non-active accounts.
  - **Local Disk Mirror & Wipe All Data**: Serialized write-queued mirror to `${pluginStorageDirFor(id)}/kuroswitch.vault.json` plus a single-action **Wipe All Data** reset and floating return pill support on **Reset Session**.
  - **Opt-In Raw Token Access**: Copying raw tokens and exporting plaintext JSON are locked behind an explicit toggle (disabled by default) and protected by PIN if enabled.
- **Authenticated Encrypted Backups (File & Clipboard)**:
  - Pure-JS, Hermes-safe **PBKDF2-HMAC-SHA256** (10,000 iterations, precomputed SHA-256 midstates, async-chunked so the UI never freezes) + **HMAC-SHA256 CTR** Encrypt-then-MAC.
  - Export directly to a local encrypted file (`kuroswitch.backup.json`) without touching the clipboard, or copy/paste JSON with optional duplicate overwrite.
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

- **Save / Update Active Account**: Tap **Save** (or **Update**) on the active account card to save or refresh the currently signed-in account in one tap.
- **Add → Sign In / Sign Up**: Saves your active account, opens Discord's official Sign In / Register screen with a floating **`← Back to @username`** pill in the top-right corner to return at any time, and auto-adds the new account once finished.
- **Add → Use Token**: Validates a pasted Discord user account token against `/users/@me` and adds or updates the profile (bot tokens are rejected).

### 2. Switching Accounts

- **YouBar Shortcut**: Tap the group icon in the YouBar to open the Quick Switcher sheet, then tap any profile to switch.
- **Quick Flip**: Long-press the YouBar icon to immediately switch back to your previous profile (requires **Remember Last Profile** to be enabled).
- **Profile Tab Long-Press**: Hold the bottom You/Profile tab to open KuroSwitch.

### 3. Managing Profiles

Tap any profile in **Settings** to switch directly (or tap the active account / **Edit** pencil icon on any row in Settings or the Quick Switcher) to:

- Switch to that profile.
- Add or edit a colored custom tag and private note.
- Reorder (**Move Up**, **Move Down**, **Pin to Top**).
- Run **Check Token Health**, **Sign In to Refresh**, or **Replace Token** (validated to match that profile).
- **Copy User ID** or **Copy Raw Token** (only visible when **Raw Token Access** is enabled).
- **Remove Profile** (also available in one tap via the red trash icon on every row).

### 4. Encrypted Backup & Restore

Open **Settings → KuroSwitch → Encrypted Backup**:

- **Export**: Choose a password (minimum 4 characters) and tap **Save to File** (`kuroswitch.backup.json` in plugin storage) or **Copy JSON** to copy an authenticated encrypted backup payload to your clipboard.
- **Restore**: Load your saved local backup file or paste from clipboard, enter the password if encrypted, optionally enable **Overwrite Existing Profiles**, and tap **Restore Profiles**.

---

## Settings Reference

| Setting | Default | Description |
| --- | --- | --- |
| **YouBar Button** | On | Shows the KuroSwitch icon button in the YouBar (tap to switch, long-press to Quick Flip). |
| **Hold Profile Tab** | On | Opens KuroSwitch when long-pressing the bottom You/Profile tab. |
| **Show @username** | Off | Displays `@username` instead of global display names in profile lists. |
| **Auto-Sync Active** | On | Silently refreshes the saved active account's token, username, and avatar in the background. |
| **PIN Lock** | Off | Optional salted PBKDF2-SHA256 local PIN with 5-minute TTL, 5-attempt 30s cooldown, auto-relock + sheet dismissal on background, and Locked Vault shield. |
| **Verify Before Switch** | Off | Runs a fast `/users/@me` pre-flight check (10-min cache) before switching to catch revoked tokens before dropping your current session. |
| **Auto-Clear Clipboard** | On | Automatically wipes copied raw tokens (30s) and copied backups (60s) if the clipboard still holds the same value (verified via SHA-256 hash without keeping plaintext in memory). |
| **Clean Reload** | On | Reloads the app right after switching to clear in-memory caches and UI state. |
| **Quick Flip History** | On | Saves the previous profile ID locally for YouBar Quick Flip. Turning it off immediately clears the stored ID. |
| **Isolate Notifications** | On | Suppresses in-app Flux `NOTIFICATION_CREATE` events meant for non-active accounts. |
| **Disk Backup Vault** | On | Mirrors saved profiles to `kuroswitch.vault.json` inside plugin storage. Turning it off deletes the mirror file. |
| **Confirm Removal** | On | Prompts for confirmation before deleting a profile. |
| **Raw Token Access** | Off | Unlocks **Copy Raw Token** and **Copy Unencrypted JSON** export (PIN-gated when PIN Lock is enabled). |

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
