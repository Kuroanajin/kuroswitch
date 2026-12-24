import {
	decryptVaultAsync,
	encryptVaultAsync,
	hashPinAsync,
	verifyPinAsync,
} from './cipher'
import {
	getActiveToken,
	getActiveUser,
	isBotTokenFormat,
	isLocalResetPlaceholder,
	loginWithToken,
	resetLocalSession,
	restoreTokenViaReload,
	scheduleReloadAfterSwitch,
	switchToToken,
	verifyToken,
	waitForSessionSignIn,
} from './gateway'
import {
	clearDiskMirror,
	deleteBackupFile,
	hasBackupFile,
	readBackupFile,
	writeBackupFile,
	writeDiskMirror,
} from './mirror'
import {
	applyImportedRecords,
	detectBackupFormat,
	formatProfileName,
	formatRelativeTime,
	mergeProfileRecord,
	removeProfileFromConfig,
	reorderProfileIds,
	sortProfileList,
} from './profileState'
import { DefaultConfig } from './schema'
import { formatSafeError } from './security'
import type { JsonStorage } from '@valenced/json-storage'
import type { RawImportedRecord } from './profileState'
import type {
	BackupPayload,
	BulkCheckProgress,
	BulkCheckSummary,
	EncryptedVaultEnvelope,
	ImportSummary,
	KuroSwitchConfig,
	PlainVaultEnvelope,
	Profile,
	ProfileMutationResult,
	TagColorKey,
} from './schema'

export { detectBackupFormat, formatProfileName, formatRelativeTime }

type ConfigToggleKey = Exclude<
	keyof KuroSwitchConfig,
	| 'profiles'
	| 'order'
	| 'lastActiveId'
	| 'pendingAutoCapture'
	| 'pendingCaptureExcludeId'
	| 'pendingAutoCaptureStartedAt'
	| 'pendingReturnProfileId'
	| 'pinDigest'
>

export function readConfig(
	storage: JsonStorage<KuroSwitchConfig>,
): KuroSwitchConfig {
	return {
		...DefaultConfig,
		...(storage.cache as Partial<KuroSwitchConfig> | undefined),
	}
}

async function commitConfig(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
	next: KuroSwitchConfig,
	syncMirror = true,
): Promise<void> {
	await storage.set(next, true)
	if (syncMirror) {
		await writeDiskMirror(pluginId, storage)
	}
}

export async function setConfigFlag<K extends ConfigToggleKey>(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
	key: K,
	value: KuroSwitchConfig[K],
): Promise<void> {
	const current = readConfig(storage)
	const next: KuroSwitchConfig = {
		...current,
		[key]: value,
		...(key === 'rememberLastProfile' && !value ? { lastActiveId: null } : {}),
	}
	await storage.set(next, true)

	if (key === 'diskMirror') {
		if (value) {
			await writeDiskMirror(pluginId, storage)
		} else {
			await clearDiskMirror(pluginId)
		}
	}
}

export function listProfiles(
	storage: JsonStorage<KuroSwitchConfig>,
	respectSortMode = true,
): Profile[] {
	const config = readConfig(storage)
	const saved = config.profiles ?? {}
	const activeUser = getActiveUser()

	const seen = new Set<string>()
	const out: Profile[] = []

	const append = (profile: Profile) => {
		const legacyBot = (profile as Profile & { isBot?: boolean }).isBot === true
		if (
			!profile?.id ||
			!profile.token ||
			legacyBot ||
			isBotTokenFormat(profile.token) ||
			seen.has(profile.id)
		) {
			return
		}
		seen.add(profile.id)

		if (activeUser && activeUser.id === profile.id) {
			out.push({
				...profile,
				username: activeUser.username || profile.username,
				displayName:
					activeUser.globalName || profile.displayName || profile.username,
				avatar: activeUser.avatar ?? profile.avatar,
			})
		} else {
			out.push(profile)
		}
	}

	for (const id of config.order ?? []) {
		const profile = saved[id]
		if (profile) append(profile)
	}
	for (const profile of Object.values(saved)) {
		append(profile)
	}

	return respectSortMode
		? sortProfileList(out, config.sortMode, config.preferUsername)
		: out
}

export async function captureActiveProfile(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
): Promise<ProfileMutationResult> {
	const user = getActiveUser()
	const token = getActiveToken()
	if (!user || !token || isLocalResetPlaceholder(token)) {
		return {
			success: false,
			message: 'Could not read the active Discord session or token.',
		}
	}

	const now = Date.now()
	const { next, profile, updated } = mergeProfileRecord(
		readConfig(storage),
		{
			id: user.id,
			username: user.username,
			discriminator: user.discriminator || '0',
			avatar: user.avatar ?? null,
			displayName: user.globalName || user.username,
			token,
			health: 'valid',
			checkedAt: now,
			lastUsedAt: now,
		},
		now,
	)

	await commitConfig(storage, pluginId, next)

	return {
		success: true,
		updated,
		profile,
		message: updated
			? `Refreshed token for @${profile.username}.`
			: `Captured @${profile.username}.`,
	}
}

/**
 * Silently refreshes token, username, display name, and avatar for the active
 * Discord user ONLY if that user is already saved in KuroSwitch and
 * `autoSyncActiveProfile` is enabled.
 */
export async function syncActiveSavedProfile(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
): Promise<boolean> {
	const config = await ensureConfigLoaded(storage)
	if (!config.autoSyncActiveProfile) return false

	const user = getActiveUser()
	const token = getActiveToken()
	if (!user?.id || !token || isLocalResetPlaceholder(token)) return false

	const existing = config.profiles[user.id]
	if (!existing?.token) return false

	const nextDisplayName = user.globalName || user.username
	const nextAvatar = user.avatar ?? null
	const nextDiscriminator = user.discriminator || '0'
	const now = Date.now()

	const metadataChanged =
		existing.token !== token ||
		existing.username !== user.username ||
		existing.displayName !== nextDisplayName ||
		existing.avatar !== nextAvatar ||
		existing.discriminator !== nextDiscriminator ||
		existing.health !== 'valid'

	const lastUsedStale =
		!existing.lastUsedAt || now - existing.lastUsedAt > 5 * 60 * 1000

	if (!metadataChanged && !lastUsedStale) return false

	const nextProfile: Profile = {
		...existing,
		username: user.username,
		discriminator: nextDiscriminator,
		avatar: nextAvatar,
		displayName: nextDisplayName,
		token,
		health: 'valid',
		checkedAt: metadataChanged ? now : existing.checkedAt,
		updatedAt: metadataChanged ? now : existing.updatedAt,
		lastUsedAt: now,
	}

	await commitConfig(
		storage,
		pluginId,
		{
			...config,
			profiles: {
				...config.profiles,
				[user.id]: nextProfile,
			},
		},
		metadataChanged,
	)
	return true
}

export async function saveProfileByToken(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
	rawToken: string,
	label?: string,
): Promise<ProfileMutationResult> {
	const cleaned = rawToken.trim()
	if (!cleaned) {
		return { success: false, message: 'Provide a valid Discord token.' }
	}

	const check = await verifyToken(cleaned)
	if (check.status !== 'valid') {
		return { success: false, message: check.message }
	}

	const cleanLabel = label?.trim()
	const { next, profile, updated } = mergeProfileRecord(readConfig(storage), {
		...check.user,
		label: cleanLabel || undefined,
		health: 'valid',
		checkedAt: Date.now(),
	})

	await commitConfig(storage, pluginId, next)

	return {
		success: true,
		updated,
		profile,
		message: updated
			? `Updated token for @${profile.username}.`
			: `Added @${profile.username} to KuroSwitch.`,
	}
}

export async function activateProfile(
	storage: JsonStorage<KuroSwitchConfig>,
	profile: Profile,
	pluginId?: string,
): Promise<boolean> {
	const config = readConfig(storage)
	const activeUser = getActiveUser()
	const activeToken = getActiveToken()
	const currentId = activeUser?.id
	const now = Date.now()

	const nextProfiles: Record<string, Profile> = { ...config.profiles }
	let dirtyMirror = false

	// Silently sync outgoing active saved profile before switching away.
	if (
		config.autoSyncActiveProfile &&
		activeUser?.id &&
		activeToken &&
		!isLocalResetPlaceholder(activeToken) &&
		nextProfiles[activeUser.id]
	) {
		const prev = nextProfiles[activeUser.id]
		const nextDisplayName = activeUser.globalName || activeUser.username
		const nextAvatar = activeUser.avatar ?? null
		const changed =
			prev.token !== activeToken ||
			prev.username !== activeUser.username ||
			prev.displayName !== nextDisplayName ||
			prev.avatar !== nextAvatar
		nextProfiles[activeUser.id] = {
			...prev,
			username: activeUser.username,
			discriminator: activeUser.discriminator || '0',
			avatar: nextAvatar,
			displayName: nextDisplayName,
			token: activeToken,
			health: 'valid',
			lastUsedAt: now,
			updatedAt: changed ? now : prev.updatedAt,
		}
		if (changed) dirtyMirror = true
	}

	if (nextProfiles[profile.id]) {
		nextProfiles[profile.id] = {
			...nextProfiles[profile.id],
			lastUsedAt: now,
		}
	}

	const nextLastActiveId =
		config.rememberLastProfile && currentId && currentId !== profile.id
			? currentId
			: config.lastActiveId

	await storage.set(
		{
			...config,
			profiles: nextProfiles,
			lastActiveId: nextLastActiveId,
			pendingReturnProfileId: null,
		},
		true,
	)

	if (dirtyMirror && pluginId) {
		await writeDiskMirror(pluginId, storage)
	}

	const switched = await switchToToken(profile.token)
	if (switched && config.cleanReloadOnSwitch) {
		scheduleReloadAfterSwitch()
	}
	return switched
}

/**
 * KuroSwitch Quick Flip: immediately switches back to the previous account
 * (triggered by long-pressing the YouBar shortcut).
 */
export async function quickFlipProfile(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId?: string,
): Promise<{ switched: boolean; profile?: Profile }> {
	const config = readConfig(storage)
	const activeId = getActiveUser()?.id
	const profiles = listProfiles(storage)

	let target =
		config.rememberLastProfile && config.lastActiveId
			? profiles.find(p => p.id === config.lastActiveId && p.id !== activeId)
			: undefined

	if (!target) {
		const others = profiles.filter(p => p.id !== activeId)
		if (others.length === 1) {
			target = others[0]
		}
	}

	if (!target) {
		return { switched: false }
	}

	const ok = await activateProfile(storage, target, pluginId)
	return { switched: ok, profile: target }
}

export async function deleteProfile(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
	profileId: string,
): Promise<void> {
	const next = removeProfileFromConfig(readConfig(storage), profileId)
	await commitConfig(storage, pluginId, next)
}

export async function reorderProfile(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
	profileId: string,
	direction: 'up' | 'down' | 'top',
): Promise<boolean> {
	const current = readConfig(storage)
	const ids = listProfiles(storage, false).map(p => p.id)

	const nextOrder = reorderProfileIds(ids, profileId, direction)
	if (!nextOrder) return false

	await commitConfig(storage, pluginId, {
		...current,
		sortMode: 'manual',
		order: nextOrder,
	})
	return true
}

export async function setProfileMeta(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
	profileId: string,
	meta: {
		label?: string
		labelColor?: TagColorKey
		memo?: string
	},
): Promise<boolean> {
	const current = readConfig(storage)
	const existing = current.profiles[profileId]
	if (!existing) return false

	const label = meta.label?.trim() || undefined
	const labelColor = label ? (meta.labelColor ?? 'slate') : undefined
	const memo = meta.memo?.trim() || undefined

	await commitConfig(storage, pluginId, {
		...current,
		profiles: {
			...current.profiles,
			[profileId]: {
				...existing,
				label,
				labelColor,
				memo,
				updatedAt: Date.now(),
			},
		},
	})
	return true
}

export async function verifySingleProfile(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
	profileId: string,
): Promise<{ status: 'valid' | 'invalid' | 'error'; message: string }> {
	const existing = readConfig(storage).profiles[profileId]
	if (!existing?.token) {
		return { status: 'error', message: 'Profile not found.' }
	}

	const check = await verifyToken(existing.token)
	const now = Date.now()
	const fresh = readConfig(storage)
	const latest = fresh.profiles[profileId]
	if (!latest) {
		return { status: 'error', message: 'Profile was removed.' }
	}

	if (check.status === 'valid') {
		await commitConfig(storage, pluginId, {
			...fresh,
			profiles: {
				...fresh.profiles,
				[profileId]: {
					...latest,
					username: check.user.username,
					discriminator: check.user.discriminator,
					avatar: check.user.avatar,
					displayName: check.user.displayName,
					token: check.user.token,
					health: 'valid',
					checkedAt: now,
					updatedAt: now,
				},
			},
		})
		return { status: 'valid', message: `@${check.user.username} is healthy.` }
	}

	const health = check.status === 'invalid' ? 'invalid' : 'error'
	await commitConfig(storage, pluginId, {
		...fresh,
		profiles: {
			...fresh.profiles,
			[profileId]: {
				...latest,
				health,
				checkedAt: now,
			},
		},
	})
	return { status: health, message: check.message }
}

function sleep(ms: number): Promise<void> {
	return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * Verifies all saved profiles with gentle pacing & HTTP 429 retry,
 * writing storage and disk mirror only once at the end.
 */
export async function verifyAllProfiles(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
	options?: {
		onProgress?: (progress: BulkCheckProgress) => void
		isCancelled?: () => boolean
	},
): Promise<BulkCheckSummary> {
	const targets = listProfiles(storage)
	const summary: BulkCheckSummary = {
		valid: 0,
		invalid: 0,
		error: 0,
		cancelled: false,
	}

	const patches = new Map<string, Partial<Profile>>()

	for (let i = 0; i < targets.length; i++) {
		if (options?.isCancelled?.()) {
			summary.cancelled = true
			break
		}

		const target = targets[i]
		options?.onProgress?.({
			completed: i,
			total: targets.length,
			username: target.username,
		})

		let res = await verifyToken(target.token)
		if (res.status === 'ratelimited') {
			const waitMs = Math.min(Math.max(res.retryAfterMs, 500), 3000)
			await sleep(waitMs)
			if (!options?.isCancelled?.()) {
				res = await verifyToken(target.token)
			}
		}

		const now = Date.now()
		if (res.status === 'valid') {
			summary.valid++
			patches.set(target.id, {
				username: res.user.username,
				discriminator: res.user.discriminator,
				avatar: res.user.avatar,
				displayName: res.user.displayName,
				token: res.user.token,
				health: 'valid',
				checkedAt: now,
				updatedAt: now,
			})
		} else if (res.status === 'invalid') {
			summary.invalid++
			patches.set(target.id, {
				health: 'invalid',
				checkedAt: now,
			})
		} else {
			summary.error++
			patches.set(target.id, {
				health: 'error',
				checkedAt: now,
			})
		}

		if (i + 1 < targets.length && !options?.isCancelled?.()) {
			await sleep(120)
		}
	}

	if (patches.size > 0) {
		const fresh = readConfig(storage)
		const nextProfiles: Record<string, Profile> = { ...fresh.profiles }
		for (const [id, patch] of patches) {
			const existing = nextProfiles[id]
			if (existing) {
				nextProfiles[id] = { ...existing, ...patch }
			}
		}
		await commitConfig(storage, pluginId, {
			...fresh,
			profiles: nextProfiles,
		})
	}

	return summary
}

/**
 * Drops only the active local session while arming the floating return pill
 * (without enabling auto-capture) whenever a saved profile is available to
 * return to.
 */
export async function resetActiveSession(
	storage?: JsonStorage<KuroSwitchConfig>,
): Promise<boolean> {
	let armedReturn = false
	if (storage) {
		const config = await ensureConfigLoaded(storage)
		const activeUser = getActiveUser()
		const savedActive = activeUser?.id
			? config.profiles[activeUser.id]
			: undefined
		const fallbackId = savedActive?.token
			? savedActive.id
			: (listProfiles(storage, false)[0]?.id ?? null)

		if (fallbackId) {
			armedReturn = true
			await storage.set(
				{
					...config,
					pendingReturnProfileId: fallbackId,
				},
				true,
			)
		}
	}

	const ok = await resetLocalSession()
	if (!ok && armedReturn && storage) {
		await clearReturnOffer(storage)
	}
	return ok
}

export async function clearReturnOffer(
	storage: JsonStorage<KuroSwitchConfig>,
): Promise<void> {
	const config = await ensureConfigLoaded(storage)
	if (config.pendingReturnProfileId === null) return
	await storage.set(
		{
			...config,
			pendingReturnProfileId: null,
		},
		true,
	)
}

let autoCaptureInFlight = false

async function ensureConfigLoaded(
	storage: JsonStorage<KuroSwitchConfig>,
): Promise<KuroSwitchConfig> {
	if (!storage.loaded) {
		try {
			const loaded = await storage.get()
			return { ...DefaultConfig, ...loaded }
		} catch {}
	}
	return readConfig(storage)
}

/**
 * Saves the current active profile (aborting safely if it cannot be captured),
 * arms auto-capture for the next account signed in or registered, and opens
 * Discord's official Welcome / Register / Login flow.
 */
export async function startNativeAuthAutoCapture(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
): Promise<{ success: boolean; message: string }> {
	const currentUser = getActiveUser()
	const currentToken = getActiveToken()

	if (currentUser) {
		if (!currentToken || isLocalResetPlaceholder(currentToken)) {
			const existing = readConfig(storage).profiles[currentUser.id]
			if (!existing?.token) {
				return {
					success: false,
					message:
						'Could not read your current session token. Aborted so you are not logged out.',
				}
			}
		} else {
			const saved = await captureActiveProfile(storage, pluginId)
			if (!saved.success) {
				return {
					success: false,
					message:
						'Could not back up your current session. Aborted so you are not logged out.',
				}
			}
		}
	}

	const latest = readConfig(storage)
	await storage.set(
		{
			...latest,
			pendingAutoCapture: true,
			pendingCaptureExcludeId: currentUser?.id ?? null,
			pendingAutoCaptureStartedAt: Date.now(),
		},
		true,
	)

	const dropped = await resetLocalSession()
	if (!dropped) {
		await cancelAutoCapture(storage)
		return {
			success: false,
			message: 'Could not open Discord sign-in / registration screen.',
		}
	}

	return {
		success: true,
		message:
			'Current account saved. Finish Sign Up or Login in Discord, or reopen Discord to return automatically.',
	}
}

export async function cancelAutoCapture(
	storage: JsonStorage<KuroSwitchConfig>,
): Promise<void> {
	const current = await ensureConfigLoaded(storage)
	if (
		!current.pendingAutoCapture &&
		current.pendingCaptureExcludeId === null &&
		current.pendingAutoCaptureStartedAt === null &&
		current.pendingReturnProfileId === null
	) {
		return
	}
	await storage.set(
		{
			...current,
			pendingAutoCapture: false,
			pendingCaptureExcludeId: null,
			pendingAutoCaptureStartedAt: null,
			pendingReturnProfileId: null,
		},
		true,
	)
}

const AUTO_CAPTURE_TTL_MS = 15 * 60 * 1000

/**
 * Attempts to complete a pending Sign Up / Native Login auto-capture once
 * Discord finishes authenticating into a new user session.
 */
export async function tryCompleteAutoCapture(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
): Promise<Profile | null> {
	if (autoCaptureInFlight) return null
	const config = await ensureConfigLoaded(storage)
	if (!config.pendingAutoCapture) return null

	if (
		config.pendingAutoCaptureStartedAt &&
		Date.now() - config.pendingAutoCaptureStartedAt > AUTO_CAPTURE_TTL_MS
	) {
		await cancelAutoCapture(storage)
		return null
	}

	const activeUser = getActiveUser()
	const token = getActiveToken()

	if (
		!activeUser?.id ||
		activeUser.id === config.pendingCaptureExcludeId ||
		!token ||
		isLocalResetPlaceholder(token) ||
		!token.includes('.')
	) {
		return null
	}

	autoCaptureInFlight = true
	try {
		const res = await captureActiveProfile(storage, pluginId)
		await cancelAutoCapture(storage)
		return res.success && res.profile ? res.profile : null
	} finally {
		autoCaptureInFlight = false
	}
}

export type StartupAutoCaptureOutcome =
	| { action: 'none' }
	| { action: 'captured'; profile: Profile }
	| { action: 'restored'; profile: Profile }

/**
 * Cancels a pending Sign Up / Native Login or Reset Session return offer and
 * switches back into the previously active saved profile, verifying real
 * sign-in before reporting success (and falling back to TokenManager + reload
 * if live sign-in stalls).
 */
export async function restorePreviousProfile(
	storage: JsonStorage<KuroSwitchConfig>,
): Promise<{ restored: boolean; reloading?: boolean; profile?: Profile }> {
	if (autoCaptureInFlight) return { restored: false }
	const config = await ensureConfigLoaded(storage)
	const previousId =
		config.pendingCaptureExcludeId ?? config.pendingReturnProfileId
	const previousProfile = previousId ? config.profiles[previousId] : undefined

	if (!previousProfile?.token) {
		await cancelAutoCapture(storage)
		return { restored: false }
	}

	autoCaptureInFlight = true
	try {
		const dispatched = await loginWithToken(previousProfile.token, true)
		if (dispatched) {
			const signedIn = await waitForSessionSignIn(previousProfile.id, 5500)
			if (signedIn) {
				await cancelAutoCapture(storage)
				return { restored: true, profile: previousProfile }
			}
		}

		// Live sign-in from the Welcome screen did not complete; fall back to
		// writing the token directly and reloading cleanly into the session.
		await cancelAutoCapture(storage)
		if (restoreTokenViaReload(previousProfile.token)) {
			return { restored: true, reloading: true, profile: previousProfile }
		}

		// Re-arm return pill so the user can retry if even reload fallback failed.
		await storage.set(
			{
				...readConfig(storage),
				pendingReturnProfileId: previousProfile.id,
			},
			true,
		)
		return { restored: false }
	} finally {
		autoCaptureInFlight = false
	}
}

/**
 * Runs on app startup:
 * - If the user finished signing up / logging in and Discord restarted into the
 *   new account, auto-captures and saves it.
 * - If the user closed and reopened Discord without finishing (still logged out
 *   on the Login screen), automatically restores their previously active profile
 *   so they are never left stuck logged out.
 */
export async function handleStartupAutoCapture(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
): Promise<StartupAutoCaptureOutcome> {
	if (autoCaptureInFlight) return { action: 'none' }
	const config = await ensureConfigLoaded(storage)
	if (!config.pendingAutoCapture) return { action: 'none' }

	// First check if a new account finished authenticating.
	const captured = await tryCompleteAutoCapture(storage, pluginId)
	if (captured) {
		return { action: 'captured', profile: captured }
	}

	const activeUser = getActiveUser()
	const token = getActiveToken()
	const stillLoggedOut = !activeUser?.id || isLocalResetPlaceholder(token)

	// Avoid interrupting an immediate in-flight transition (< 1.5s old).
	const startedAt = config.pendingAutoCaptureStartedAt ?? 0
	if (!stillLoggedOut || Date.now() - startedAt < 1500) {
		return { action: 'none' }
	}

	const res = await restorePreviousProfile(storage)
	if (res.restored && res.profile && !res.reloading) {
		return { action: 'restored', profile: res.profile }
	}
	return { action: 'none' }
}

export async function buildBackupJson(
	storage: JsonStorage<KuroSwitchConfig>,
	password?: string,
): Promise<{ json: string; count: number; encrypted: boolean }> {
	const exportable = listProfiles(storage, false).map<Profile>(p => ({
		id: p.id,
		username: p.username,
		discriminator: p.discriminator,
		avatar: p.avatar,
		displayName: p.displayName,
		token: p.token,
		addedAt: p.addedAt || Date.now(),
		updatedAt: p.updatedAt,
		lastUsedAt: p.lastUsedAt,
		label: p.label,
		labelColor: p.labelColor,
		memo: p.memo,
		health: p.health,
		checkedAt: p.checkedAt,
	}))

	const order = exportable.map(p => p.id)
	const cleanPass = password?.trim()

	if (cleanPass) {
		const payload: BackupPayload = { profiles: exportable, order }
		const envelope = await encryptVaultAsync(JSON.stringify(payload), cleanPass)
		return {
			json: JSON.stringify(envelope, null, 2),
			count: exportable.length,
			encrypted: true,
		}
	}

	const plain: PlainVaultEnvelope = {
		format: 'kuroswitch-backup',
		version: 1,
		encrypted: false,
		profiles: exportable,
		order,
		exportedAt: Date.now(),
	}

	return {
		json: JSON.stringify(plain, null, 2),
		count: exportable.length,
		encrypted: false,
	}
}

export async function restoreBackupJson(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
	rawJson: string,
	password?: string,
	overwriteExisting = false,
): Promise<ImportSummary> {
	try {
		const parsed = JSON.parse(rawJson.trim()) as Record<string, unknown>
		let rawList: RawImportedRecord[] = []
		let importedOrder: string[] = []

		if (parsed.format === 'kuroswitch-backup') {
			if (parsed.encrypted === true) {
				const pass = password?.trim()
				if (!pass) {
					return {
						success: false,
						imported: 0,
						updated: 0,
						skipped: 0,
						message: 'Enter the backup password to decrypt.',
					}
				}
				const decrypted = await decryptVaultAsync(
					parsed as unknown as EncryptedVaultEnvelope,
					pass,
				)
				const data = JSON.parse(decrypted) as Partial<BackupPayload>
				if (!Array.isArray(data.profiles)) {
					return {
						success: false,
						imported: 0,
						updated: 0,
						skipped: 0,
						message: 'Decrypted backup has an invalid format.',
					}
				}
				rawList = data.profiles
				importedOrder = Array.isArray(data.order) ? data.order : []
			} else if (Array.isArray(parsed.profiles)) {
				rawList = parsed.profiles as RawImportedRecord[]
				importedOrder = Array.isArray(parsed.order)
					? (parsed.order as string[])
					: []
			} else {
				return {
					success: false,
					imported: 0,
					updated: 0,
					skipped: 0,
					message: 'Backup payload is missing profiles.',
				}
			}
		} else {
			const candidate = Array.isArray(parsed)
				? parsed
				: Array.isArray(parsed.profiles)
					? parsed.profiles
					: parsed.accounts
			if (!Array.isArray(candidate)) {
				return {
					success: false,
					imported: 0,
					updated: 0,
					skipped: 0,
					message: 'Unrecognized JSON structure.',
				}
			}
			rawList = candidate as RawImportedRecord[]
		}

		const { next, imported, updated, skipped } = applyImportedRecords(
			readConfig(storage),
			rawList,
			importedOrder,
			overwriteExisting,
		)

		await commitConfig(storage, pluginId, next)

		return {
			success: true,
			imported,
			updated,
			skipped,
			message: `Restored ${imported} new, ${updated} updated, ${skipped} skipped.`,
		}
	} catch (error) {
		return {
			success: false,
			imported: 0,
			updated: 0,
			skipped: 0,
			message: formatSafeError(error) || 'Failed to parse backup JSON.',
		}
	}
}

export async function exportBackupToFile(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
	password: string,
): Promise<{ path: string; count: number }> {
	const { json, count } = await buildBackupJson(storage, password)
	const path = await writeBackupFile(pluginId, json)
	return { path, count }
}

export async function checkLocalBackupFile(pluginId: string): Promise<boolean> {
	return hasBackupFile(pluginId)
}

export async function loadBackupFromFile(pluginId: string) {
	return readBackupFile(pluginId)
}

export async function removeLocalBackupFile(pluginId: string): Promise<void> {
	await deleteBackupFile(pluginId)
}

// ---------------------------------------------------------------------------
// Optional Local PIN Lock (salted PBKDF2-SHA256 + 5-minute unlocked window)
// ---------------------------------------------------------------------------

const PIN_UNLOCK_TTL_MS = 5 * 60 * 1000
let pinUnlockedUntil = 0

export function isPinEnabled(storage: JsonStorage<KuroSwitchConfig>): boolean {
	return Boolean(readConfig(storage).pinDigest)
}

export function isPinUnlocked(storage: JsonStorage<KuroSwitchConfig>): boolean {
	if (!isPinEnabled(storage)) return true
	return Date.now() < pinUnlockedUntil
}

export function touchPinSession(): void {
	if (Date.now() < pinUnlockedUntil) {
		pinUnlockedUntil = Date.now() + PIN_UNLOCK_TTL_MS
	}
}

export function lockPinSession(): void {
	pinUnlockedUntil = 0
}

export async function setPinCode(
	storage: JsonStorage<KuroSwitchConfig>,
	pin: string,
): Promise<{ success: boolean; message: string }> {
	const clean = pin.trim()
	if (clean.length < 4 || clean.length > 16) {
		return {
			success: false,
			message: 'PIN must be between 4 and 16 characters.',
		}
	}
	const digest = await hashPinAsync(clean)
	const current = await ensureConfigLoaded(storage)
	await storage.set({ ...current, pinDigest: digest }, true)
	pinUnlockedUntil = Date.now() + PIN_UNLOCK_TTL_MS
	return { success: true, message: 'PIN lock enabled.' }
}

export async function verifyAndUnlockPin(
	storage: JsonStorage<KuroSwitchConfig>,
	pin: string,
): Promise<boolean> {
	const digest = (await ensureConfigLoaded(storage)).pinDigest
	if (!digest) return true
	const ok = await verifyPinAsync(pin, digest)
	if (ok) {
		pinUnlockedUntil = Date.now() + PIN_UNLOCK_TTL_MS
	}
	return ok
}

export async function clearPinCode(
	storage: JsonStorage<KuroSwitchConfig>,
	currentPin: string,
): Promise<{ success: boolean; message: string }> {
	const ok = await verifyAndUnlockPin(storage, currentPin)
	if (!ok) {
		return { success: false, message: 'Incorrect PIN.' }
	}
	const current = await ensureConfigLoaded(storage)
	await storage.set({ ...current, pinDigest: null }, true)
	pinUnlockedUntil = 0
	return { success: true, message: 'PIN lock disabled.' }
}

/**
 * Removes any legacy bot profiles stored from earlier versions so they are
 * permanently purged from both JsonStorage and the local disk mirror.
 */
export async function purgeLegacyBotProfiles(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
): Promise<number> {
	const current = await ensureConfigLoaded(storage)
	const botIds: string[] = []
	for (const [id, profile] of Object.entries(current.profiles ?? {})) {
		const legacyBot = (profile as Profile & { isBot?: boolean }).isBot === true
		if (legacyBot || isBotTokenFormat(profile?.token)) {
			botIds.push(id)
		}
	}
	if (botIds.length === 0) return 0

	let next = current
	for (const id of botIds) {
		next = removeProfileFromConfig(next, id)
	}
	await commitConfig(storage, pluginId, next)
	return botIds.length
}

/**
 * Permanently wipes all saved KuroSwitch profiles, settings, local disk mirror,
 * and saved backup file without revoking Discord sessions.
 */
export async function wipeAllData(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
): Promise<void> {
	lockPinSession()
	await storage.set({ ...DefaultConfig }, true)
	await Promise.all([clearDiskMirror(pluginId), deleteBackupFile(pluginId)])
}
