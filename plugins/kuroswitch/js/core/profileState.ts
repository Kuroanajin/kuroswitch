import { TAG_COLORS } from './schema'
import type {
	BackupFormat,
	KuroSwitchConfig,
	Profile,
	ProfileSortMode,
	TagColorKey,
} from './schema'

export interface RawImportedRecord {
	id?: string
	username?: string
	discriminator?: string
	avatar?: string | null
	displayName?: string
	token?: string
	addedAt?: number
	lastUsedAt?: number
	isBot?: boolean
	label?: string
	labelColor?: string
	memo?: string
	note?: string
}

export function normalizeTagColor(
	color: string | undefined,
): TagColorKey | undefined {
	if (!color) return undefined
	return color in TAG_COLORS ? (color as TagColorKey) : undefined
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

export function formatRelativeTime(
	epochMs: number | undefined,
	now = Date.now(),
): string | null {
	if (!epochMs || !Number.isFinite(epochMs)) return null
	const diffSec = Math.max(0, Math.floor((now - epochMs) / 1000))
	if (diffSec < 60) return 'just now'
	const diffMin = Math.floor(diffSec / 60)
	if (diffMin < 60) return `${diffMin}m ago`
	const diffHour = Math.floor(diffMin / 60)
	if (diffHour < 24) return `${diffHour}h ago`
	const diffDay = Math.floor(diffHour / 24)
	if (diffDay < 14) return `${diffDay}d ago`
	const diffWeek = Math.floor(diffDay / 7)
	if (diffWeek < 8) return `${diffWeek}w ago`
	const diffMonth = Math.floor(diffDay / 30)
	return `${diffMonth}mo ago`
}

export function sortProfileList(
	profiles: Profile[],
	sortMode: ProfileSortMode,
	preferUsername: boolean,
): Profile[] {
	if (sortMode === 'manual') return profiles
	const copy = [...profiles]
	if (sortMode === 'recent') {
		copy.sort((a, b) => {
			const aTime = a.lastUsedAt ?? a.updatedAt ?? a.addedAt ?? 0
			const bTime = b.lastUsedAt ?? b.updatedAt ?? b.addedAt ?? 0
			return bTime - aTime
		})
		return copy
	}
	copy.sort((a, b) =>
		formatProfileName(a, preferUsername).localeCompare(
			formatProfileName(b, preferUsername),
			undefined,
			{ sensitivity: 'base' },
		),
	)
	return copy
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
		lastUsedAt:
			incoming.lastUsedAt !== undefined
				? incoming.lastUsedAt
				: existing?.lastUsedAt,
		label: incoming.label !== undefined ? incoming.label : existing?.label,
		labelColor:
			incoming.labelColor !== undefined
				? incoming.labelColor
				: existing?.labelColor,
		memo: incoming.memo !== undefined ? incoming.memo : existing?.memo,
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
		pendingReturnProfileId:
			current.pendingReturnProfileId === profileId
				? null
				: current.pendingReturnProfileId,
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
		const token = item.token?.trim()
		if (
			!item.id ||
			!item.username ||
			!token?.includes('.') ||
			item.isBot === true ||
			/^Bot\s+/i.test(token)
		) {
			skipped++
			continue
		}

		const existing = nextProfiles[item.id]
		if (existing && !overwriteExisting) {
			skipped++
			continue
		}

		const importedLabel = item.label ?? item.note
		const importedColor = normalizeTagColor(item.labelColor)
		const importedMemo =
			typeof item.memo === 'string' && item.memo.trim()
				? item.memo.trim()
				: undefined

		nextProfiles[item.id] = {
			id: item.id,
			username: item.username,
			discriminator: item.discriminator ?? '0',
			avatar: item.avatar ?? null,
			displayName: item.displayName ?? item.username,
			token,
			addedAt: existing?.addedAt ?? item.addedAt ?? now,
			updatedAt: now,
			lastUsedAt: item.lastUsedAt ?? existing?.lastUsedAt,
			label: importedLabel ?? existing?.label,
			labelColor: importedColor ?? existing?.labelColor,
			memo: importedMemo ?? existing?.memo,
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
