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
	collectProfileTags,
	detectBackupFormat,
	filterProfiles,
	formatProfileName,
	formatRelativeTime,
	mergeProfileRecord,
	removeExpiredProfilesFromConfig,
	removeProfileFromConfig,
	reorderProfileIds,
	selectProfileList,
} from './profileState'
import { DefaultConfig } from './schema'
import { formatSafeError } from './security'
import {
	ensureConfigLoaded,
	mutateConfig,
	readConfig,
	readConfigFlag,
} from './storageQueue'
import type { JsonStorage } from '@valenced/json-storage'
import type { ProfileTagSummary, RawImportedRecord } from './profileState'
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

export {
	collectProfileTags,
	detectBackupFormat,
	filterProfiles,
	formatProfileName,
	formatRelativeTime,
	readConfig,
	readConfigFlag,
	selectProfileList,
}
export type { ProfileTagSummary }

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

export async function setConfigFlag<K extends ConfigToggleKey>(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
	key: K,
	value: KuroSwitchConfig[K],
): Promise<void> {
	await mutateConfig(storage, current => ({
		next: {
			...current,
			[key]: value,
			...(key === 'rememberLastProfile' && !value
				? { lastActiveId: null }
				: {}),
		},
		result: undefined,
	}))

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
	return selectProfileList(
		readConfig(storage),
		getActiveUser(),
		respectSortMode,
	)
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
	const { profile, updated } = await mutateConfig(storage, current => {
		const merged = mergeProfileRecord(
			current,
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
		return {
			next: merged.next,
			result: { profile: merged.profile, updated: merged.updated },
		}
	})

	await writeDiskMirror(pluginId, storage)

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
	const user = getActiveUser()
	const token = getActiveToken()
	if (!user?.id || !token || isLocalResetPlaceholder(token)) return false

	const outcome = await mutateConfig(storage, config => {
		if (!config.autoSyncActiveProfile) {
			return { next: null, result: { synced: false, metadataChanged: false } }
		}

		const existing = config.profiles[user.id]
		if (!existing?.token) {
			return { next: null, result: { synced: false, metadataChanged: false } }
		}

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

		if (!metadataChanged && !lastUsedStale) {
			return { next: null, result: { synced: false, metadataChanged: false } }
		}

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

		return {
			next: {
				...config,
				profiles: {
					...config.profiles,
					[user.id]: nextProfile,
				},
			},
			result: { synced: true, metadataChanged },
		}
	})

	if (outcome.synced && outcome.metadataChanged) {
		await writeDiskMirror(pluginId, storage)
	}
	return outcome.synced
}

export async function saveProfileByToken(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
	rawToken: string,
	label?: string,
	expectedUser?: { id: string; username: string },
): Promise<ProfileMutationResult> {
	const cleaned = rawToken.trim()
	if (!cleaned) {
		return { success: false, message: 'Provide a valid Discord token.' }
	}

	const check = await verifyToken(cleaned)
	if (check.status !== 'valid') {
		return { success: false, message: check.message }
	}

	if (expectedUser && check.user.id !== expectedUser.id) {
		return {
			success: false,
			message: `This token belongs to @${check.user.username}, not @${expectedUser.username}. Use "Add Account" to add a different account.`,
		}
	}

	const cleanLabel = label?.trim()
	const { profile, updated } = await mutateConfig(storage, current => {
		const merged = mergeProfileRecord(current, {
			...check.user,
			label: cleanLabel || undefined,
			health: 'valid',
			checkedAt: Date.now(),
		})
		return {
			next: merged.next,
			result: { profile: merged.profile, updated: merged.updated },
		}
	})

	await writeDiskMirror(pluginId, storage)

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
	const activeUser = getActiveUser()
	const activeToken = getActiveToken()
	const currentId = activeUser?.id

	const switched = await switchToToken(profile.token)
	if (!switched) return false

	observedLoggedOutDuringCapture = false
	const now = Date.now()
	const { dirtyMirror, shouldCleanReload } = await mutateConfig(
		storage,
		latest => {
			const nextProfiles: Record<string, Profile> = { ...latest.profiles }
			let mirrorDirty = false

			// Silently sync outgoing active saved profile before switching away.
			if (
				latest.autoSyncActiveProfile &&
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
				if (changed) mirrorDirty = true
			}

			if (nextProfiles[profile.id]) {
				nextProfiles[profile.id] = {
					...nextProfiles[profile.id],
					lastUsedAt: now,
				}
			}

			const nextLastActiveId =
				latest.rememberLastProfile && currentId && currentId !== profile.id
					? currentId
					: latest.lastActiveId

			return {
				next: {
					...latest,
					profiles: nextProfiles,
					lastActiveId: nextLastActiveId,
					pendingAutoCapture: false,
					pendingCaptureExcludeId: null,
					pendingAutoCaptureStartedAt: null,
					pendingReturnProfileId: null,
				},
				result: {
					dirtyMirror: mirrorDirty,
					shouldCleanReload: latest.cleanReloadOnSwitch,
				},
			}
		},
	)

	if (dirtyMirror && pluginId) {
		await writeDiskMirror(pluginId, storage)
	}

	if (shouldCleanReload) {
		scheduleReloadAfterSwitch(profile.id)
	}
	return true
}

/**
 * Resolves the exact target profile that YouBar Quick Flip will switch to,
 * shared by both pre-flight guards and `quickFlipProfile`.
 */
export function resolveQuickFlipTarget(
	storage: JsonStorage<KuroSwitchConfig>,
): Profile | undefined {
	const config = readConfig(storage)
	const activeId = getActiveUser()?.id
	const profiles = listProfiles(storage)

	if (config.rememberLastProfile && config.lastActiveId) {
		const remembered = profiles.find(
			p => p.id === config.lastActiveId && p.id !== activeId,
		)
		if (remembered) return remembered
	}

	const others = profiles.filter(p => p.id !== activeId)
	return others.length === 1 ? others[0] : undefined
}

/**
 * KuroSwitch Quick Flip: immediately switches back to the previous account
 * (triggered by long-pressing the YouBar shortcut).
 */
export async function quickFlipProfile(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId?: string,
): Promise<{ switched: boolean; profile?: Profile }> {
	const target = resolveQuickFlipTarget(storage)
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
	await mutateConfig(storage, current => ({
		next: removeProfileFromConfig(current, profileId),
		result: undefined,
	}))
	await writeDiskMirror(pluginId, storage)
}

export async function removeExpiredProfiles(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
): Promise<number> {
	const removed = await mutateConfig(storage, current => {
		const res = removeExpiredProfilesFromConfig(current)
		return {
			next: res.removed > 0 ? res.next : null,
			result: res.removed,
		}
	})
	if (removed > 0) {
		await writeDiskMirror(pluginId, storage)
	}
	return removed
}

export async function reorderProfile(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
	profileId: string,
	direction: 'up' | 'down' | 'top',
): Promise<boolean> {
	const moved = await mutateConfig(storage, current => {
		const saved = current.profiles ?? {}
		const ids: string[] = []
		const seen = new Set<string>()
		for (const id of current.order ?? []) {
			if (saved[id]?.token && !seen.has(id)) {
				ids.push(id)
				seen.add(id)
			}
		}
		for (const profile of Object.values(saved)) {
			if (profile?.id && profile.token && !seen.has(profile.id)) {
				ids.push(profile.id)
				seen.add(profile.id)
			}
		}
		const nextOrder = reorderProfileIds(ids, profileId, direction)
		if (!nextOrder) return { next: null, result: false }
		return {
			next: {
				...current,
				sortMode: 'manual',
				order: nextOrder,
			},
			result: true,
		}
	})
	if (moved) {
		await writeDiskMirror(pluginId, storage)
	}
	return moved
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
	const label = meta.label?.trim() || undefined
	const labelColor = label ? (meta.labelColor ?? 'slate') : undefined
	const memo = meta.memo?.trim() || undefined

	const saved = await mutateConfig(storage, current => {
		const existing = current.profiles[profileId]
		if (!existing) return { next: null, result: false }
		return {
			next: {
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
			},
			result: true,
		}
	})

	if (saved) {
		await writeDiskMirror(pluginId, storage)
	}
	return saved
}

export async function verifySingleProfile(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
	profileId: string,
): Promise<{ status: 'valid' | 'invalid' | 'error'; message: string }> {
	const initial = await ensureConfigLoaded(storage)
	const existing = initial.profiles[profileId]
	if (!existing?.token) {
		return { status: 'error', message: 'Profile not found.' }
	}

	const check = await verifyToken(existing.token)
	const now = Date.now()

	const outcome = await mutateConfig<{
		status: 'valid' | 'invalid' | 'error'
		message: string
		wrote: boolean
	}>(storage, fresh => {
		const latest = fresh.profiles[profileId]
		if (!latest) {
			return {
				next: null,
				result: {
					status: 'error',
					message: 'Profile was removed.',
					wrote: false,
				},
			}
		}

		if (check.status === 'valid') {
			return {
				next: {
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
				},
				result: {
					status: 'valid',
					message: `@${check.user.username} is healthy.`,
					wrote: true,
				},
			}
		}

		const health = check.status === 'invalid' ? 'invalid' : 'error'
		return {
			next: {
				...fresh,
				profiles: {
					...fresh.profiles,
					[profileId]: {
						...latest,
						health,
						checkedAt: now,
					},
				},
			},
			result: { status: health, message: check.message, wrote: true },
		}
	})

	if (outcome.wrote) {
		await writeDiskMirror(pluginId, storage)
	}
	return { status: outcome.status, message: outcome.message }
}

const PREFLIGHT_FRESH_MS = 10 * 60 * 1000

/**
 * Optional pre-flight verification before switching: skips the network check if
 * the profile was already confirmed healthy within the last 10 minutes.
 */
export async function preflightVerifyProfile(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
	profile: Profile,
): Promise<{ status: 'valid' | 'invalid' | 'error'; message: string }> {
	if (
		profile.health === 'valid' &&
		profile.checkedAt &&
		Date.now() - profile.checkedAt < PREFLIGHT_FRESH_MS
	) {
		return { status: 'valid', message: `@${profile.username} is healthy.` }
	}
	return verifySingleProfile(storage, pluginId, profile.id)
}

function sleepCancellable(
	ms: number,
	isCancelled?: () => boolean,
): Promise<void> {
	if (ms <= 0 || isCancelled?.()) return Promise.resolve()
	return new Promise(resolve => {
		const stepMs = 80
		let elapsed = 0
		const tick = () => {
			if (isCancelled?.() || elapsed >= ms) {
				resolve()
				return
			}
			const next = Math.min(stepMs, ms - elapsed)
			elapsed += next
			setTimeout(tick, next)
		}
		tick()
	})
}

/**
 * Verifies all saved profiles with gentle pacing, abortable waits & HTTP 429
 * retry, writing storage and disk mirror only once at the end.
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
		if (options?.isCancelled?.()) {
			summary.cancelled = true
			break
		}
		if (res.status === 'ratelimited') {
			const waitMs = Math.min(Math.max(res.retryAfterMs, 500), 3000)
			await sleepCancellable(waitMs, options?.isCancelled)
			if (options?.isCancelled?.()) {
				summary.cancelled = true
				break
			}
			res = await verifyToken(target.token)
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
			await sleepCancellable(120, options?.isCancelled)
		}
	}

	if (patches.size > 0) {
		const wrote = await mutateConfig(storage, fresh => {
			const nextProfiles: Record<string, Profile> = { ...fresh.profiles }
			let updatedAny = false
			for (const [id, patch] of patches) {
				const existing = nextProfiles[id]
				if (existing) {
					nextProfiles[id] = { ...existing, ...patch }
					updatedAny = true
				}
			}
			return {
				next: updatedAny ? { ...fresh, profiles: nextProfiles } : null,
				result: updatedAny,
			}
		})
		if (wrote) {
			await writeDiskMirror(pluginId, storage)
		}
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
		const activeUser = getActiveUser()
		armedReturn = await mutateConfig(storage, config => {
			const savedActive = activeUser?.id
				? config.profiles[activeUser.id]
				: undefined
			let fallbackId: string | null = savedActive?.token ? savedActive.id : null
			if (!fallbackId) {
				for (const id of config.order ?? []) {
					if (config.profiles[id]?.token) {
						fallbackId = id
						break
					}
				}
			}
			if (!fallbackId) {
				for (const profile of Object.values(config.profiles ?? {})) {
					if (profile?.id && profile.token) {
						fallbackId = profile.id
						break
					}
				}
			}
			if (!fallbackId) {
				return { next: null, result: false }
			}
			return {
				next: {
					...config,
					pendingReturnProfileId: fallbackId,
				},
				result: true,
			}
		})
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
	await mutateConfig(storage, config => {
		if (config.pendingReturnProfileId === null) {
			return { next: null, result: undefined }
		}
		return {
			next: {
				...config,
				pendingReturnProfileId: null,
			},
			result: undefined,
		}
	})
}

let autoCaptureInFlight = false
let observedLoggedOutDuringCapture = false

export function markAutoCaptureLogoutObserved(): void {
	observedLoggedOutDuringCapture = true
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
			const existing = (await ensureConfigLoaded(storage)).profiles[
				currentUser.id
			]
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

	observedLoggedOutDuringCapture = false
	await mutateConfig(storage, latest => ({
		next: {
			...latest,
			pendingAutoCapture: true,
			pendingCaptureExcludeId: currentUser?.id ?? null,
			pendingAutoCaptureStartedAt: Date.now(),
		},
		result: undefined,
	}))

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
	observedLoggedOutDuringCapture = false
	await mutateConfig(storage, current => {
		if (
			!current.pendingAutoCapture &&
			current.pendingCaptureExcludeId === null &&
			current.pendingAutoCaptureStartedAt === null &&
			current.pendingReturnProfileId === null
		) {
			return { next: null, result: undefined }
		}
		return {
			next: {
				...current,
				pendingAutoCapture: false,
				pendingCaptureExcludeId: null,
				pendingAutoCaptureStartedAt: null,
				pendingReturnProfileId: null,
			},
			result: undefined,
		}
	})
}

const AUTO_CAPTURE_TTL_MS = 15 * 60 * 1000

/**
 * Attempts to complete a pending Sign Up / Native Login auto-capture once
 * Discord finishes authenticating into a new user session (or a refreshed
 * login for the previously active account after logout was observed).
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

	if (!activeUser?.id || !token || isLocalResetPlaceholder(token)) {
		observedLoggedOutDuringCapture = true
		return null
	}

	if (!token.includes('.')) {
		return null
	}

	if (activeUser.id === config.pendingCaptureExcludeId) {
		const savedToken = config.profiles[activeUser.id]?.token
		const tokenChanged = Boolean(savedToken && savedToken !== token)
		if (!observedLoggedOutDuringCapture && !tokenChanged) {
			return null
		}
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
		await mutateConfig(storage, current => ({
			next: {
				...current,
				pendingReturnProfileId: previousProfile.id,
			},
			result: undefined,
		}))
		return { restored: false }
	} finally {
		autoCaptureInFlight = false
	}
}

/**
 * Runs on app startup:
 * - If the user finished signing up / logging in and Discord restarted into the
 *   new account, auto-captures and saves it.
 * - If the user closed and reopened Discord without finishing (no real session
 *   token present), automatically restores their previously active profile so
 *   they are never left stuck logged out.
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

	const token = getActiveToken()
	const hasRealToken = Boolean(
		token && !isLocalResetPlaceholder(token) && token.includes('.'),
	)

	// Only restore if there is genuinely no real token (logged out on Welcome/Login).
	// If a real token already exists while UserStore is still hydrating over the
	// network, wait for CONNECTION_OPEN so we never overwrite a newly created account.
	const startedAt = config.pendingAutoCaptureStartedAt ?? 0
	if (hasRealToken || Date.now() - startedAt < 1500) {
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
			json: JSON.stringify(envelope),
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

		const { imported, updated, skipped } = await mutateConfig(
			storage,
			current => {
				const applied = applyImportedRecords(
					current,
					rawList,
					importedOrder,
					overwriteExisting,
				)
				return {
					next: applied.next,
					result: {
						imported: applied.imported,
						updated: applied.updated,
						skipped: applied.skipped,
					},
				}
			},
		)

		await writeDiskMirror(pluginId, storage)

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
// Optional Local PIN Lock (salted PBKDF2-SHA256 + reactive 5-min TTL + lockout)
// ---------------------------------------------------------------------------

const PIN_UNLOCK_TTL_MS = 5 * 60 * 1000
const PIN_MAX_FAILED_ATTEMPTS = 5
const PIN_LOCKOUT_MS = 30 * 1000

let pinUnlockedUntil = 0
let pinFailedAttempts = 0
let pinLockoutUntil = 0
let pinExpiryTimer: ReturnType<typeof setTimeout> | null = null
const pinSessionListeners = new Set<() => void>()

function emitPinSessionChange(): void {
	for (const listener of pinSessionListeners) {
		try {
			listener()
		} catch {}
	}
}

function schedulePinExpiry(): void {
	if (pinExpiryTimer !== null) {
		clearTimeout(pinExpiryTimer)
		pinExpiryTimer = null
	}
	const remaining = pinUnlockedUntil - Date.now()
	if (remaining <= 0) return
	pinExpiryTimer = setTimeout(() => {
		pinExpiryTimer = null
		pinUnlockedUntil = 0
		emitPinSessionChange()
	}, remaining + 20)
}

export function subscribePinSession(listener: () => void): () => void {
	pinSessionListeners.add(listener)
	return () => {
		pinSessionListeners.delete(listener)
	}
}

export function getPinLockoutRemainingMs(): number {
	return Math.max(pinLockoutUntil - Date.now(), 0)
}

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
		schedulePinExpiry()
	}
}

export function lockPinSession(): void {
	const wasUnlocked = pinUnlockedUntil > 0 || pinExpiryTimer !== null
	if (pinExpiryTimer !== null) {
		clearTimeout(pinExpiryTimer)
		pinExpiryTimer = null
	}
	pinUnlockedUntil = 0
	if (wasUnlocked) {
		emitPinSessionChange()
	}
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
	await mutateConfig(storage, current => ({
		next: { ...current, pinDigest: digest },
		result: undefined,
	}))
	pinFailedAttempts = 0
	pinLockoutUntil = 0
	pinUnlockedUntil = Date.now() + PIN_UNLOCK_TTL_MS
	schedulePinExpiry()
	emitPinSessionChange()
	return { success: true, message: 'PIN lock enabled.' }
}

export async function verifyAndUnlockPin(
	storage: JsonStorage<KuroSwitchConfig>,
	pin: string,
): Promise<{ ok: boolean; lockoutRemainingMs?: number }> {
	const lockout = getPinLockoutRemainingMs()
	if (lockout > 0) {
		return { ok: false, lockoutRemainingMs: lockout }
	}

	const digest = (await ensureConfigLoaded(storage)).pinDigest
	if (!digest) return { ok: true }
	const ok = await verifyPinAsync(pin, digest)
	if (ok) {
		pinFailedAttempts = 0
		pinLockoutUntil = 0
		pinUnlockedUntil = Date.now() + PIN_UNLOCK_TTL_MS
		schedulePinExpiry()
		emitPinSessionChange()
		return { ok: true }
	}

	pinFailedAttempts++
	if (pinFailedAttempts >= PIN_MAX_FAILED_ATTEMPTS) {
		pinFailedAttempts = 0
		pinLockoutUntil = Date.now() + PIN_LOCKOUT_MS
		return { ok: false, lockoutRemainingMs: PIN_LOCKOUT_MS }
	}
	return { ok: false }
}

export async function clearPinCode(
	storage: JsonStorage<KuroSwitchConfig>,
	currentPin: string,
): Promise<{ success: boolean; message: string }> {
	const res = await verifyAndUnlockPin(storage, currentPin)
	if (!res.ok) {
		if (res.lockoutRemainingMs) {
			const sec = Math.ceil(res.lockoutRemainingMs / 1000)
			return {
				success: false,
				message: `Too many failed attempts. Try again in ${sec}s.`,
			}
		}
		return { success: false, message: 'Incorrect PIN.' }
	}
	await mutateConfig(storage, current => ({
		next: { ...current, pinDigest: null },
		result: undefined,
	}))
	pinFailedAttempts = 0
	pinLockoutUntil = 0
	lockPinSession()
	emitPinSessionChange()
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
	const purged = await mutateConfig(storage, current => {
		const botIds: string[] = []
		for (const [id, profile] of Object.entries(current.profiles ?? {})) {
			const legacyBot =
				(profile as Profile & { isBot?: boolean }).isBot === true
			if (legacyBot || isBotTokenFormat(profile?.token)) {
				botIds.push(id)
			}
		}
		if (botIds.length === 0) return { next: null, result: 0 }

		let next = current
		for (const id of botIds) {
			next = removeProfileFromConfig(next, id)
		}
		return { next, result: botIds.length }
	})

	if (purged > 0) {
		await writeDiskMirror(pluginId, storage)
	}
	return purged
}

/**
 * Permanently wipes all saved KuroSwitch profiles, settings, local disk mirror,
 * and saved backup file without revoking Discord sessions.
 */
export async function wipeAllData(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
): Promise<void> {
	observedLoggedOutDuringCapture = false
	pinFailedAttempts = 0
	pinLockoutUntil = 0
	lockPinSession()
	await mutateConfig(storage, () => ({
		next: { ...DefaultConfig },
		result: undefined,
	}))
	await Promise.all([clearDiskMirror(pluginId), deleteBackupFile(pluginId)])
}
