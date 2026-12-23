import type { BackupFormat, KuroSwitchConfig, Profile } from './schema'

export interface RawImportedRecord {
	id?: string
	username?: string
	discriminator?: string
	avatar?: string | null
	displayName?: string
	token?: string
	addedAt?: number
	isBot?: boolean
	label?: string
	note?: string
}

export function formatProfileName(
	profile: Pick<Profile, 'username' | 'discriminator' | 'displayName'>,
	preferUsername: boolean,
): string {
	if (preferUsername) {
		const disc =
			profile.discriminator && profile.discriminator !== '0'
				? `#${profile.discriminator}`
				: ''
		return `@${profile.username}${disc}`
	}
	return profile.displayName || profile.username
}

export function mergeProfileRecord(
	current: KuroSwitchConfig,
	incoming: Omit<Profile, 'addedAt' | 'label'> & { label?: string },
	now = Date.now(),
): { next: KuroSwitchConfig; profile: Profile; updated: boolean } {
	const existing = current.profiles[incoming.id]

	const profile: Profile = {
		id: incoming.id,
		username: incoming.username,
		discriminator: incoming.discriminator || '0',
		avatar: incoming.avatar ?? null,
		displayName: incoming.displayName || incoming.username,
		token: incoming.token,
		addedAt: existing?.addedAt || now,
		updatedAt: now,
		isBot: incoming.isBot ?? existing?.isBot,
		label: incoming.label !== undefined ? incoming.label : existing?.label,
		health: incoming.health ?? 'valid',
		checkedAt: incoming.checkedAt ?? now,
	}

	const nextOrder = [...current.order]
	if (!nextOrder.includes(profile.id)) {
		nextOrder.push(profile.id)
	}

	return {
		next: {
			...current,
			profiles: {
				...current.profiles,
				[profile.id]: profile,
			},
			order: nextOrder,
		},
		profile,
		updated: Boolean(existing?.token),
	}
}

export function removeProfileFromConfig(
	current: KuroSwitchConfig,
	profileId: string,
): KuroSwitchConfig {
	const nextProfiles: Record<string, Profile> = {}
	for (const [id, profile] of Object.entries(current.profiles)) {
		if (id !== profileId) nextProfiles[id] = profile
	}
	return {
		...current,
		profiles: nextProfiles,
		order: current.order.filter(id => id !== profileId),
		lastActiveId:
			current.lastActiveId === profileId ? null : current.lastActiveId,
	}
}

export function reorderProfileIds(
	ids: string[],
	profileId: string,
	direction: 'up' | 'down' | 'top',
): string[] | null {
	const next = [...ids]
	const idx = next.indexOf(profileId)
	if (idx < 0) return null

	if (direction === 'up' && idx > 0) {
		const [item] = next.splice(idx, 1)
		next.splice(idx - 1, 0, item)
		return next
	}
	if (direction === 'down' && idx < next.length - 1) {
		const [item] = next.splice(idx, 1)
		next.splice(idx + 1, 0, item)
		return next
	}
	if (direction === 'top' && idx > 0) {
		const [item] = next.splice(idx, 1)
		next.unshift(item)
		return next
	}
	return null
}

export function detectBackupFormat(rawJson: string): BackupFormat {
	try {
		const parsed = JSON.parse(rawJson.trim()) as Record<string, unknown>
		if (!parsed || typeof parsed !== 'object') return 'invalid'

		if (parsed.format === 'kuroswitch-backup') {
			return parsed.encrypted === true ? 'encrypted' : 'plain'
		}

		if (Array.isArray(parsed)) return 'generic-json'
		if (Array.isArray(parsed.profiles) || Array.isArray(parsed.accounts)) {
			return 'generic-json'
		}

		return 'invalid'
	} catch {
		return 'invalid'
	}
}

export function applyImportedRecords(
	current: KuroSwitchConfig,
	rawList: RawImportedRecord[],
	importedOrder: string[],
	overwriteExisting: boolean,
	now = Date.now(),
): {
	next: KuroSwitchConfig
	imported: number
	updated: number
	skipped: number
} {
	const nextProfiles: Record<string, Profile> = { ...current.profiles }
	const nextOrder = [...current.order]

	const byId = new Map<string, RawImportedRecord>()
	for (const item of rawList) {
		if (item?.id) byId.set(item.id, item)
	}

	const ordered: RawImportedRecord[] = []
	const seen = new Set<string>()
	for (const id of importedOrder) {
		const item = byId.get(id)
		if (item) {
			ordered.push(item)
			seen.add(id)
		}
	}
	for (const item of rawList) {
		if (item?.id && !seen.has(item.id)) {
			ordered.push(item)
			seen.add(item.id)
		}
	}

	let imported = 0
	let updated = 0
	let skipped = 0

	for (const item of ordered) {
		const token = item.token
		if (!item.id || !item.username || !token?.includes('.')) {
			skipped++
			continue
		}

		const existing = nextProfiles[item.id]
		if (existing && !overwriteExisting) {
			skipped++
			continue
		}

		const importedLabel = item.label ?? item.note
		nextProfiles[item.id] = {
			id: item.id,
			username: item.username,
			discriminator: item.discriminator ?? '0',
			avatar: item.avatar ?? null,
			displayName: item.displayName ?? item.username,
			token,
			addedAt: existing?.addedAt ?? item.addedAt ?? now,
			updatedAt: now,
			isBot: item.isBot,
			label: importedLabel ?? existing?.label,
			health: 'unknown',
		}

		if (!nextOrder.includes(item.id)) {
			nextOrder.push(item.id)
		}

		if (existing) {
			updated++
		} else {
			imported++
		}
	}

	return {
		next: {
			...current,
			profiles: nextProfiles,
			order: nextOrder,
		},
		imported,
		updated,
		skipped,
	}
}
