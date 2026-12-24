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
	if (diffMonth < 12) return `${diffMonth}mo ago`
	const diffYear = Math.floor(diffDay / 365)
	return `${diffYear}y ago`
}

export interface ActiveProfileOverlay {
	id: string
	username: string
	avatar?: string | null
	globalName?: string | null
}

/**
 * Pure selector that returns valid, deduplicated, ordered user profiles with
 * live active-user metadata overlaid and optional sorting applied.
 */
export function selectProfileList(
	config: Pick<
		KuroSwitchConfig,
		'profiles' | 'order' | 'sortMode' | 'preferUsername'
	>,
	activeUser?: ActiveProfileOverlay,
	respectSortMode = true,
): Profile[] {
	const saved = config.profiles ?? {}
	const seen = new Set<string>()
	const out: Profile[] = []

	const append = (profile: Profile) => {
		const legacyBot = (profile as Profile & { isBot?: boolean }).isBot === true
		if (
			!profile?.id ||
			!profile.token ||
			legacyBot ||
			/^Bot\s+/i.test(profile.token.trim()) ||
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

export interface ProfileTagSummary {
	label: string
	color: TagColorKey
	count: number
}

export function collectProfileTags(profiles: Profile[]): ProfileTagSummary[] {
	const map = new Map<string, ProfileTagSummary>()
	for (const profile of profiles) {
		const raw = profile.label?.trim()
		if (!raw) continue
		const key = raw.toLowerCase()
		const existing = map.get(key)
		if (existing) {
			existing.count++
			if (
				existing.color === 'slate' &&
				profile.labelColor &&
				profile.labelColor !== 'slate'
			) {
				existing.color = profile.labelColor
			}
		} else {
			map.set(key, {
				label: raw,
				color: profile.labelColor ?? 'slate',
				count: 1,
			})
		}
	}
	return Array.from(map.values())
}

export function filterProfiles(
	profiles: Profile[],
	query: string,
	activeTag: string | null,
): Profile[] {
	const tagKey = activeTag?.trim().toLowerCase() || null
	const term = query.trim().toLowerCase()
	if (!tagKey && !term) return profiles

	return profiles.filter(p => {
		if (tagKey && (p.label?.trim().toLowerCase() ?? '') !== tagKey) {
			return false
		}
		if (!term) return true
		return (
			p.username.toLowerCase().includes(term) ||
			p.displayName.toLowerCase().includes(term) ||
			(p.label?.toLowerCase().includes(term) ?? false) ||
			(p.memo?.toLowerCase().includes(term) ?? false)
		)
	})
}

export function removeExpiredProfilesFromConfig(current: KuroSwitchConfig): {
	next: KuroSwitchConfig
	removed: number
} {
	const removedIds = new Set<string>()
	const nextProfiles: Record<string, Profile> = {}

	for (const [id, profile] of Object.entries(current.profiles)) {
		if (profile?.health === 'invalid') {
			removedIds.add(id)
		} else {
			nextProfiles[id] = profile
		}
	}

	if (removedIds.size === 0) {
		return { next: current, removed: 0 }
	}

	return {
		next: {
			...current,
			profiles: nextProfiles,
			order: current.order.filter(id => !removedIds.has(id)),
			lastActiveId:
				current.lastActiveId && removedIds.has(current.lastActiveId)
					? null
					: current.lastActiveId,
			pendingCaptureExcludeId:
				current.pendingCaptureExcludeId &&
				removedIds.has(current.pendingCaptureExcludeId)
					? null
					: current.pendingCaptureExcludeId,
			pendingReturnProfileId:
				current.pendingReturnProfileId &&
				removedIds.has(current.pendingReturnProfileId)
					? null
					: current.pendingReturnProfileId,
		},
		removed: removedIds.size,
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
		pendingCaptureExcludeId:
			current.pendingCaptureExcludeId === profileId
				? null
				: current.pendingCaptureExcludeId,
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

	let imported = 0
	let updated = 0
	let skipped = 0

	const byId = new Map<string, RawImportedRecord>()
	for (const item of rawList) {
		if (!item || typeof item !== 'object' || typeof item.id !== 'string') {
			skipped++
			continue
		}
		const cleanId = item.id.trim()
		if (!cleanId) {
			skipped++
			continue
		}
		byId.set(cleanId, { ...item, id: cleanId })
	}

	const ordered: RawImportedRecord[] = []
	const seen = new Set<string>()
	for (const id of importedOrder) {
		const item = byId.get(id)
		if (item && !seen.has(id)) {
			ordered.push(item)
			seen.add(id)
		}
	}
	for (const [id, item] of byId) {
		if (!seen.has(id)) {
			ordered.push(item)
			seen.add(id)
		}
	}

	for (const item of ordered) {
		const id = item.id
		const username =
			typeof item.username === 'string' ? item.username.trim() : ''
		const token = typeof item.token === 'string' ? item.token.trim() : ''
		if (
			!id ||
			!username ||
			!token.includes('.') ||
			item.isBot === true ||
			/^Bot\s+/i.test(token)
		) {
			skipped++
			continue
		}

		const existing = nextProfiles[id]
		if (existing && !overwriteExisting) {
			skipped++
			continue
		}

		const rawLabel =
			typeof item.label === 'string'
				? item.label
				: typeof item.note === 'string'
					? item.note
					: undefined
		const importedLabel = rawLabel?.trim() || undefined
		const importedColor = importedLabel
			? normalizeTagColor(item.labelColor)
			: undefined
		const importedMemo =
			typeof item.memo === 'string' && item.memo.trim()
				? item.memo.trim()
				: undefined
		const finalLabel = importedLabel ?? existing?.label

		nextProfiles[id] = {
			id,
			username,
			discriminator:
				typeof item.discriminator === 'string' && item.discriminator
					? item.discriminator
					: '0',
			avatar: typeof item.avatar === 'string' ? item.avatar : null,
			displayName:
				typeof item.displayName === 'string' && item.displayName.trim()
					? item.displayName.trim()
					: username,
			token,
			addedAt:
				existing?.addedAt ??
				(typeof item.addedAt === 'number' && Number.isFinite(item.addedAt)
					? item.addedAt
					: now),
			updatedAt: now,
			lastUsedAt:
				typeof item.lastUsedAt === 'number' && Number.isFinite(item.lastUsedAt)
					? item.lastUsedAt
					: existing?.lastUsedAt,
			label: finalLabel,
			labelColor: finalLabel
				? (importedColor ?? existing?.labelColor)
				: undefined,
			memo: importedMemo ?? existing?.memo,
			health: 'unknown',
		}

		if (!nextOrder.includes(id)) {
			nextOrder.push(id)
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
