import { exists, readFile, rm, writeFile } from '@valenced/modules/native/fs'
import { pluginStorageDirFor } from '@valenced/plugins/constants'
import { normalizeTagColor } from './profileState'
import { formatSafeError } from './security'
import { ensureConfigLoaded, mutateConfig, readConfig } from './storageQueue'
import type { JsonStorage } from '@valenced/json-storage'
import type { KuroSwitchConfig, Profile } from './schema'

const MIRROR_FILENAME = 'kuroswitch.vault.json'
const BACKUP_FILENAME = 'kuroswitch.backup.json'

interface DiskMirrorDocument {
	version: 1
	updatedAt: number
	profiles: Record<string, Profile>
	order: string[]
}

let writeQueue: Promise<void> = Promise.resolve()

function getMirrorPath(pluginId: string): string {
	return `${pluginStorageDirFor(pluginId)}/${MIRROR_FILENAME}`
}

function enqueueDiskOp(task: () => Promise<void>): Promise<void> {
	writeQueue = writeQueue.then(task, task).catch(error => {
		console.error('[KuroSwitch] Disk mirror error:', formatSafeError(error))
	})
	return writeQueue
}

export function writeDiskMirror(
	pluginId: string,
	storage: JsonStorage<KuroSwitchConfig>,
): Promise<void> {
	const current = readConfig(storage)
	if (!current.diskMirror) return Promise.resolve()

	const savedProfiles: Record<string, Profile> = {}
	for (const [id, profile] of Object.entries(current.profiles ?? {})) {
		const legacyBot = (profile as Profile & { isBot?: boolean }).isBot === true
		if (
			profile?.id &&
			typeof profile.token === 'string' &&
			profile.token.includes('.') &&
			!legacyBot &&
			!/^Bot\s+/i.test(profile.token.trim())
		) {
			savedProfiles[id] = profile
		}
	}

	const order = (current.order ?? []).filter(id => Boolean(savedProfiles[id]))
	for (const id of Object.keys(savedProfiles)) {
		if (!order.includes(id)) order.push(id)
	}

	const payload = JSON.stringify({
		version: 1,
		updatedAt: Date.now(),
		profiles: savedProfiles,
		order,
	} satisfies DiskMirrorDocument)

	const path = getMirrorPath(pluginId)
	return enqueueDiskOp(async () => {
		await writeFile(path, payload)
	})
}

function sanitizeMirrorProfile(profile: Profile | undefined): Profile | null {
	if (!profile || typeof profile !== 'object') return null
	const legacyBot = (profile as Profile & { isBot?: boolean }).isBot === true
	const id = typeof profile.id === 'string' ? profile.id.trim() : ''
	const username =
		typeof profile.username === 'string' ? profile.username.trim() : ''
	const token = typeof profile.token === 'string' ? profile.token.trim() : ''
	if (
		!id ||
		!username ||
		!token.includes('.') ||
		legacyBot ||
		/^Bot\s+/i.test(token)
	) {
		return null
	}
	const label =
		typeof profile.label === 'string' && profile.label.trim()
			? profile.label.trim()
			: undefined
	const memo =
		typeof profile.memo === 'string' && profile.memo.trim()
			? profile.memo.trim()
			: undefined

	return {
		id,
		username,
		discriminator:
			typeof profile.discriminator === 'string' && profile.discriminator
				? profile.discriminator
				: '0',
		avatar: typeof profile.avatar === 'string' ? profile.avatar : null,
		displayName:
			typeof profile.displayName === 'string' && profile.displayName.trim()
				? profile.displayName.trim()
				: username,
		token,
		addedAt:
			typeof profile.addedAt === 'number' && Number.isFinite(profile.addedAt)
				? profile.addedAt
				: Date.now(),
		updatedAt:
			typeof profile.updatedAt === 'number' &&
			Number.isFinite(profile.updatedAt)
				? profile.updatedAt
				: undefined,
		lastUsedAt:
			typeof profile.lastUsedAt === 'number' &&
			Number.isFinite(profile.lastUsedAt)
				? profile.lastUsedAt
				: undefined,
		label,
		labelColor: label ? normalizeTagColor(profile.labelColor) : undefined,
		memo,
		health: profile.health,
		checkedAt: profile.checkedAt,
	}
}

/**
 * Reconciles storage and disk mirror at startup:
 * - Restores any valid profiles found on disk that are missing in JsonStorage.
 * - Cleans invalid/legacy-bot records from disk and seeds/refreshes the mirror
 *   if JsonStorage holds profiles not yet mirrored.
 */
export async function reconcileDiskMirror(
	pluginId: string,
	storage: JsonStorage<KuroSwitchConfig>,
): Promise<number> {
	const initial = await ensureConfigLoaded(storage)
	if (!initial.diskMirror) return 0

	const path = getMirrorPath(pluginId)
	let restored = 0
	let mirrorNeedsWrite = false

	try {
		if (await exists(path)) {
			const raw = await readFile(path)
			if (raw?.trim()) {
				const parsed = JSON.parse(raw) as Partial<DiskMirrorDocument>
				const diskProfiles = parsed.profiles
				if (diskProfiles && typeof diskProfiles === 'object') {
					const validDiskProfiles = new Map<string, Profile>()
					const diskOrder = Array.isArray(parsed.order)
						? parsed.order
						: Object.keys(diskProfiles)

					const absorb = (rawProfile: Profile | undefined) => {
						const clean = sanitizeMirrorProfile(rawProfile)
						if (!clean) {
							if (rawProfile) mirrorNeedsWrite = true
							return
						}
						if (!validDiskProfiles.has(clean.id)) {
							validDiskProfiles.set(clean.id, clean)
						}
					}

					for (const id of diskOrder) absorb(diskProfiles[id])
					for (const profile of Object.values(diskProfiles)) absorb(profile)

					const merged = await mutateConfig(storage, current => {
						if (!current.diskMirror) {
							return { next: null, result: { restored: 0, needsMirror: false } }
						}

						const finalProfiles: Record<string, Profile> = {
							...(current.profiles ?? {}),
						}
						const finalOrder = [...(current.order ?? [])]
						let addedCount = 0

						for (const [id, profile] of validDiskProfiles) {
							if (!finalProfiles[id]) {
								finalProfiles[id] = profile
								if (!finalOrder.includes(id)) {
									finalOrder.push(id)
								}
								addedCount++
							}
						}

						let storageAheadOfDisk = false
						for (const [id, profile] of Object.entries(finalProfiles)) {
							if (profile?.token && !validDiskProfiles.has(id)) {
								storageAheadOfDisk = true
								break
							}
						}

						return {
							next:
								addedCount > 0
									? {
											...current,
											profiles: finalProfiles,
											order: finalOrder,
										}
									: null,
							result: {
								restored: addedCount,
								needsMirror: storageAheadOfDisk,
							},
						}
					})

					restored = merged.restored
					if (merged.needsMirror) mirrorNeedsWrite = true
				}
			}
		} else if (Object.values(initial.profiles).some(p => Boolean(p?.token))) {
			mirrorNeedsWrite = true
		}
	} catch (error) {
		console.error(
			'[KuroSwitch] Failed to read disk mirror:',
			formatSafeError(error),
		)
	}

	if (mirrorNeedsWrite) {
		await writeDiskMirror(pluginId, storage)
	}

	return restored
}

export function clearDiskMirror(pluginId: string): Promise<void> {
	const path = getMirrorPath(pluginId)
	return enqueueDiskOp(async () => {
		if (await exists(path)) {
			await rm(path)
		}
	})
}

export function getBackupFilePath(pluginId: string): string {
	return `${pluginStorageDirFor(pluginId)}/${BACKUP_FILENAME}`
}

export async function writeBackupFile(
	pluginId: string,
	content: string,
): Promise<string> {
	const path = getBackupFilePath(pluginId)
	await enqueueDiskOp(async () => {
		await writeFile(path, content)
	})
	return path
}

export async function hasBackupFile(pluginId: string): Promise<boolean> {
	try {
		return await exists(getBackupFilePath(pluginId))
	} catch {
		return false
	}
}

export async function readBackupFile(
	pluginId: string,
): Promise<{ exists: boolean; content: string | null; path: string }> {
	const path = getBackupFilePath(pluginId)
	try {
		if (!(await exists(path))) {
			return { exists: false, content: null, path }
		}
		const content = await readFile(path)
		return { exists: true, content: content ?? null, path }
	} catch (error) {
		console.error(
			'[KuroSwitch] Failed to read local backup file:',
			formatSafeError(error),
		)
		return { exists: false, content: null, path }
	}
}

export function deleteBackupFile(pluginId: string): Promise<void> {
	const path = getBackupFilePath(pluginId)
	return enqueueDiskOp(async () => {
		if (await exists(path)) {
			await rm(path)
		}
	})
}
