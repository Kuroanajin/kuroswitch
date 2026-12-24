import { exists, readFile, rm, writeFile } from '@valenced/modules/native/fs'
import { pluginStorageDirFor } from '@valenced/plugins/constants'
import { DefaultConfig } from './schema'
import { formatSafeError } from './security'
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
	const current = { ...DefaultConfig, ...storage.cache }
	if (!current.diskMirror) return Promise.resolve()

	const savedProfiles: Record<string, Profile> = {}
	for (const [id, profile] of Object.entries(current.profiles ?? {})) {
		const legacyBot = (profile as Profile & { isBot?: boolean }).isBot === true
		if (
			profile?.id &&
			profile.token &&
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

/**
 * Reconciles storage and disk mirror at startup:
 * - Restores any profiles found on disk that are missing in JsonStorage.
 * - Seeds/refreshes the disk mirror if JsonStorage has profiles not yet mirrored.
 */
export async function reconcileDiskMirror(
	pluginId: string,
	storage: JsonStorage<KuroSwitchConfig>,
): Promise<number> {
	const current = { ...DefaultConfig, ...(await storage.get()) }
	if (!current.diskMirror) return 0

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
					const mergedProfiles: Record<string, Profile> = {
						...(current.profiles ?? {}),
					}
					const mergedOrder = [...(current.order ?? [])]
					const diskOrder = Array.isArray(parsed.order)
						? parsed.order
						: Object.keys(diskProfiles)

					const absorb = (profile: Profile | undefined) => {
						const legacyBot =
							(profile as (Profile & { isBot?: boolean }) | undefined)
								?.isBot === true
						if (
							!profile?.id ||
							!profile.token ||
							!profile.username ||
							legacyBot ||
							/^Bot\s+/i.test(profile.token.trim())
						) {
							return
						}
						if (!mergedProfiles[profile.id]) {
							mergedProfiles[profile.id] = profile
							if (!mergedOrder.includes(profile.id)) {
								mergedOrder.push(profile.id)
							}
							restored++
						}
					}

					for (const id of diskOrder) absorb(diskProfiles[id])
					for (const profile of Object.values(diskProfiles)) absorb(profile)

					if (restored > 0) {
						// Re-read the latest storage state right before writing so startup
						// reconciliation never overwrites concurrent flag updates (PIN,
						// auto-capture, sortMode, etc.).
						const latest = { ...DefaultConfig, ...(storage.cache ?? {}) }
						const finalProfiles: Record<string, Profile> = {
							...mergedProfiles,
							...(latest.profiles ?? {}),
						}
						const finalOrder = [...(latest.order ?? [])]
						for (const id of mergedOrder) {
							if (finalProfiles[id] && !finalOrder.includes(id)) {
								finalOrder.push(id)
							}
						}
						await storage.set(
							{
								...latest,
								profiles: finalProfiles,
								order: finalOrder,
							},
							true,
						)
					}

					// Check whether JsonStorage holds profiles missing from disk.
					for (const [id, profile] of Object.entries(mergedProfiles)) {
						if (profile.token && !diskProfiles[id]) {
							mirrorNeedsWrite = true
							break
						}
					}
				}
			}
		} else if (Object.values(current.profiles).some(p => Boolean(p?.token))) {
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
