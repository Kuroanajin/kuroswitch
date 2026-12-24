import { describe, expect, it } from 'bun:test'
import {
	applyImportedRecords,
	collectProfileTags,
	detectBackupFormat,
	filterProfiles,
	formatProfileName,
	formatRelativeTime,
	mergeProfileRecord,
	normalizeTagColor,
	removeExpiredProfilesFromConfig,
	removeProfileFromConfig,
	reorderProfileIds,
	selectProfileList,
	sortProfileList,
} from '../plugins/kuroswitch/js/core/profileState'
import { DefaultConfig } from '../plugins/kuroswitch/js/core/schema'
import {
	mutateConfig,
	readConfigFlag,
} from '../plugins/kuroswitch/js/core/storageQueue'
import type { JsonStorage } from '@valenced/json-storage'
import type { KuroSwitchConfig } from '../plugins/kuroswitch/js/core/schema'

describe('KuroSwitch profile state reducers', () => {
	it('adds new profiles and refreshes existing tokens while preserving tag & order', () => {
		const first = mergeProfileRecord(
			DefaultConfig,
			{
				id: '100',
				username: 'kuroana',
				discriminator: '0',
				avatar: 'av1',
				displayName: 'Kuro',
				token: 'aaa.bbb.ccc',
				label: 'Main',
			},
			1000,
		)
		expect(first.updated).toBe(false)
		expect(first.next.order).toEqual(['100'])
		expect(first.next.profiles['100'].label).toBe('Main')

		const second = mergeProfileRecord(
			first.next,
			{
				id: '200',
				username: 'alt_user',
				discriminator: '0',
				avatar: null,
				displayName: 'Alt',
				token: 'ddd.eee.fff',
			},
			2000,
		)
		expect(second.next.order).toEqual(['100', '200'])

		const refreshed = mergeProfileRecord(
			second.next,
			{
				id: '100',
				username: 'kuroana',
				discriminator: '0',
				avatar: 'av2',
				displayName: 'Kuro Updated',
				token: 'new.tok.en1',
			},
			3000,
		)
		expect(refreshed.updated).toBe(true)
		expect(refreshed.next.order).toEqual(['100', '200'])
		expect(refreshed.next.profiles['100'].token).toBe('new.tok.en1')
		expect(refreshed.next.profiles['100'].label).toBe('Main')
		expect(refreshed.next.profiles['100'].addedAt).toBe(1000)
	})

	it('removes profiles completely and clears matching lastActiveId', () => {
		const seeded = mergeProfileRecord(DefaultConfig, {
			id: '100',
			username: 'kuroana',
			discriminator: '0',
			avatar: null,
			displayName: 'Kuro',
			token: 'aaa.bbb.ccc',
		}).next
		const withLast = { ...seeded, lastActiveId: '100' }

		const removed = removeProfileFromConfig(withLast, '100')
		expect(removed.profiles['100']).toBeUndefined()
		expect(removed.order).toEqual([])
		expect(removed.lastActiveId).toBeNull()
	})

	it('reorders profile IDs cleanly with up, down, and top', () => {
		expect(reorderProfileIds(['a', 'b', 'c'], 'c', 'up')).toEqual([
			'a',
			'c',
			'b',
		])
		expect(reorderProfileIds(['a', 'b', 'c'], 'a', 'down')).toEqual([
			'b',
			'a',
			'c',
		])
		expect(reorderProfileIds(['a', 'b', 'c'], 'c', 'top')).toEqual([
			'c',
			'a',
			'b',
		])
		expect(reorderProfileIds(['a', 'b'], 'a', 'up')).toBeNull()
		expect(reorderProfileIds(['a', 'b'], 'b', 'down')).toBeNull()
	})

	it('formats profile names according to preferUsername flag', () => {
		const profile = {
			username: 'kuroana',
			discriminator: '0',
			displayName: 'Kuro',
		}
		expect(formatProfileName(profile, false)).toBe('Kuro')
		expect(formatProfileName(profile, true)).toBe('@kuroana')
		expect(formatProfileName({ ...profile, discriminator: '1337' }, true)).toBe(
			'@kuroana#1337',
		)
	})

	it('detects backup formats and imports with overwrite / skip / invalid-token filtering', () => {
		expect(
			detectBackupFormat('{"format":"kuroswitch-backup","encrypted":true}'),
		).toBe('encrypted')
		expect(
			detectBackupFormat(
				'{"format":"kuroswitch-backup","encrypted":false,"profiles":[]}',
			),
		).toBe('plain')
		expect(detectBackupFormat('{"accounts":[]}')).toBe('generic-json')
		expect(detectBackupFormat('not-json')).toBe('invalid')

		const records = [
			{
				id: '1',
				username: 'one',
				token: 'a.b.c',
				note: 'ImportedTag',
			},
			{
				id: '2',
				username: 'invalid_native',
				token: 'no-dots-token',
			},
		]

		const firstImport = applyImportedRecords(
			DefaultConfig,
			records,
			['1', '2'],
			false,
			5000,
		)
		expect(firstImport.imported).toBe(1)
		expect(firstImport.skipped).toBe(1)
		expect(firstImport.next.profiles['1'].label).toBe('ImportedTag')

		const secondNoOverwrite = applyImportedRecords(
			firstImport.next,
			[{ id: '1', username: 'one', token: 'x.y.z' }],
			['1'],
			false,
			6000,
		)
		expect(secondNoOverwrite.skipped).toBe(1)
		expect(secondNoOverwrite.next.profiles['1'].token).toBe('a.b.c')

		const thirdOverwrite = applyImportedRecords(
			firstImport.next,
			[{ id: '1', username: 'one', token: 'x.y.z' }],
			['1'],
			true,
			7000,
		)
		expect(thirdOverwrite.updated).toBe(1)
		expect(thirdOverwrite.next.profiles['1'].token).toBe('x.y.z')
		expect(thirdOverwrite.next.profiles['1'].label).toBe('ImportedTag')
	})

	it('exposes clean default hygiene flags', () => {
		expect(DefaultConfig.cleanReloadOnSwitch).toBe(true)
		expect(DefaultConfig.rememberLastProfile).toBe(true)
		expect(DefaultConfig.isolateNotifications).toBe(true)
		expect(DefaultConfig.holdProfileTabForKuroSwitch).toBe(true)
		expect(DefaultConfig.autoSyncActiveProfile).toBe(true)
		expect(DefaultConfig.autoClearClipboard).toBe(true)
		expect(DefaultConfig.verifyBeforeSwitch).toBe(false)
		expect(DefaultConfig.sortMode).toBe('manual')
		expect(DefaultConfig.pinDigest).toBeNull()
		expect(DefaultConfig.pendingAutoCapture).toBe(false)
		expect(DefaultConfig.pendingCaptureExcludeId).toBeNull()
		expect(DefaultConfig.pendingAutoCaptureStartedAt).toBeNull()
		expect(DefaultConfig.pendingReturnProfileId).toBeNull()
	})

	it('sorts profiles by manual, recent, and alphabetical modes and formats relative times', () => {
		const profiles = [
			{
				id: '1',
				username: 'zoe',
				discriminator: '0',
				avatar: null,
				displayName: 'Zoe',
				token: 'a.b.c',
				addedAt: 1000,
				lastUsedAt: 5000,
			},
			{
				id: '2',
				username: 'alpha',
				discriminator: '0',
				avatar: null,
				displayName: 'Alpha',
				token: 'd.e.f',
				addedAt: 2000,
				lastUsedAt: 9000,
			},
			{
				id: '3',
				username: 'mike',
				discriminator: '0',
				avatar: null,
				displayName: 'Mike',
				token: 'g.h.i',
				addedAt: 3000,
			},
		]

		expect(sortProfileList(profiles, 'manual', false).map(p => p.id)).toEqual([
			'1',
			'2',
			'3',
		])
		expect(sortProfileList(profiles, 'recent', false).map(p => p.id)).toEqual([
			'2',
			'1',
			'3',
		])
		expect(sortProfileList(profiles, 'alpha', false).map(p => p.id)).toEqual([
			'2',
			'3',
			'1',
		])

		const now = 1_000_000_000
		expect(formatRelativeTime(undefined, now)).toBeNull()
		expect(formatRelativeTime(now - 20_000, now)).toBe('just now')
		expect(formatRelativeTime(now - 5 * 60_000, now)).toBe('5m ago')
		expect(formatRelativeTime(now - 3 * 3_600_000, now)).toBe('3h ago')
		expect(formatRelativeTime(now - 4 * 86_400_000, now)).toBe('4d ago')
		expect(formatRelativeTime(now - 21 * 86_400_000, now)).toBe('3w ago')
		expect(formatRelativeTime(now - 90 * 86_400_000, now)).toBe('3mo ago')
		expect(formatRelativeTime(now - 400 * 86_400_000, now)).toBe('1y ago')
	})

	it('preserves tag colors, private notes, and lastUsedAt across refreshes and imports', () => {
		expect(normalizeTagColor('green')).toBe('green')
		expect(normalizeTagColor('neon-invalid')).toBeUndefined()

		const imported = applyImportedRecords(
			DefaultConfig,
			[
				{
					id: '50',
					username: 'kuro',
					token: 'a.b.c',
					label: 'Main',
					labelColor: 'blurple',
					memo: 'Primary personal account',
					lastUsedAt: 42_000,
				},
			],
			['50'],
			true,
			50_000,
		)

		expect(imported.next.profiles['50'].label).toBe('Main')
		expect(imported.next.profiles['50'].labelColor).toBe('blurple')
		expect(imported.next.profiles['50'].memo).toBe('Primary personal account')
		expect(imported.next.profiles['50'].lastUsedAt).toBe(42_000)

		const refreshed = mergeProfileRecord(
			imported.next,
			{
				id: '50',
				username: 'kuro_new',
				discriminator: '0',
				avatar: 'new_av',
				displayName: 'Kuro',
				token: 'x.y.z',
			},
			60_000,
		)
		expect(refreshed.next.profiles['50'].label).toBe('Main')
		expect(refreshed.next.profiles['50'].labelColor).toBe('blurple')
		expect(refreshed.next.profiles['50'].memo).toBe('Primary personal account')
		expect(refreshed.next.profiles['50'].lastUsedAt).toBe(42_000)

		const withReturn = { ...refreshed.next, pendingReturnProfileId: '50' }
		expect(
			removeProfileFromConfig(withReturn, '50').pendingReturnProfileId,
		).toBeNull()
	})

	it('rejects bot records and Bot-prefixed tokens during import', () => {
		const res = applyImportedRecords(
			DefaultConfig,
			[
				{
					id: '70',
					username: 'helper_bot',
					token: 'a.b.c',
					isBot: true,
				},
				{
					id: '71',
					username: 'prefixed_bot',
					token: 'Bot aaa.bbb.ccc',
				},
				{
					id: '72',
					username: 'real_user',
					token: 'user.tok.en1',
				},
			],
			['70', '71', '72'],
			true,
			80_000,
		)

		expect(res.imported).toBe(1)
		expect(res.skipped).toBe(2)
		expect(Object.keys(res.next.profiles)).toEqual(['72'])
	})

	it('collects unique colored tags, filters profiles, and bulk-removes expired profiles', () => {
		const p1 = {
			id: '1',
			username: 'main_acc',
			discriminator: '0',
			avatar: null,
			displayName: 'Main One',
			token: 'a.b.c',
			addedAt: 1000,
			label: 'Main',
			labelColor: 'green' as const,
			memo: 'daily driver',
			health: 'valid' as const,
		}
		const p2 = {
			id: '2',
			username: 'alt_gamer',
			discriminator: '0',
			avatar: null,
			displayName: 'Gamer',
			token: 'd.e.f',
			addedAt: 2000,
			label: 'Gaming',
			labelColor: 'blurple' as const,
			health: 'invalid' as const,
		}
		const p3 = {
			id: '3',
			username: 'main_backup',
			discriminator: '0',
			avatar: null,
			displayName: 'Backup',
			token: 'g.h.i',
			addedAt: 3000,
			label: 'main',
			labelColor: 'amber' as const,
			health: 'invalid' as const,
		}

		const list = [p1, p2, p3]
		expect(collectProfileTags(list)).toEqual([
			{ label: 'Main', color: 'green', count: 2 },
			{ label: 'Gaming', color: 'blurple', count: 1 },
		])

		expect(filterProfiles(list, '', 'main').map(p => p.id)).toEqual(['1', '3'])
		expect(filterProfiles(list, 'daily', 'main').map(p => p.id)).toEqual(['1'])
		expect(filterProfiles(list, 'gamer', null).map(p => p.id)).toEqual(['2'])

		const cfg = {
			...DefaultConfig,
			profiles: { '1': p1, '2': p2, '3': p3 },
			order: ['1', '2', '3'],
			lastActiveId: '2',
			pendingCaptureExcludeId: '2',
			pendingReturnProfileId: '3',
		}
		const cleaned = removeExpiredProfilesFromConfig(cfg)
		expect(cleaned.removed).toBe(2)
		expect(Object.keys(cleaned.next.profiles)).toEqual(['1'])
		expect(cleaned.next.order).toEqual(['1'])
		expect(cleaned.next.lastActiveId).toBeNull()
		expect(cleaned.next.pendingCaptureExcludeId).toBeNull()
		expect(cleaned.next.pendingReturnProfileId).toBeNull()

		// Tag color upgrades from default 'slate' when another profile defines an explicit color
		expect(
			collectProfileTags([
				{ ...p1, label: 'Work', labelColor: undefined },
				{ ...p2, label: 'work', labelColor: 'cyan' },
			]),
		).toEqual([{ label: 'Work', color: 'cyan', count: 2 }])
	})

	it('handles malformed import records safely without crashing and trims blank tags', () => {
		const malformed = [
			null,
			{ username: 'no_id', token: 'a.b.c' },
			{ id: 12345, username: 'num_id', token: 'a.b.c' },
			{ id: '80', username: 'bad_tok', token: { nested: true } },
			{
				id: '81',
				username: 'clean_user',
				token: 'good.tok.en',
				label: '   ',
				labelColor: 'green',
			},
		] as unknown as Parameters<typeof applyImportedRecords>[1]

		const res = applyImportedRecords(DefaultConfig, malformed, [], true, 90_000)
		expect(res.imported).toBe(1)
		expect(res.skipped).toBe(4)
		expect(res.next.profiles['81'].label).toBeUndefined()
		expect(res.next.profiles['81'].labelColor).toBeUndefined()
	})

	it('selects deduplicated profiles with live active overlay and bot filtering', () => {
		const cfg: KuroSwitchConfig = {
			...DefaultConfig,
			profiles: {
				'1': {
					id: '1',
					username: 'old_name',
					discriminator: '0',
					avatar: null,
					displayName: 'Old',
					token: 'a.b.c',
					addedAt: 1000,
				},
				'2': {
					id: '2',
					username: 'bot_acc',
					discriminator: '0',
					avatar: null,
					displayName: 'Bot',
					token: 'Bot x.y.z',
					addedAt: 2000,
				},
			},
			order: ['1', '1', '2'],
		}

		const list = selectProfileList(cfg, {
			id: '1',
			username: 'new_name',
			globalName: 'New Display',
			avatar: 'av99',
		})
		expect(list.length).toBe(1)
		expect(list[0].username).toBe('new_name')
		expect(list[0].displayName).toBe('New Display')
		expect(list[0].avatar).toBe('av99')
	})

	it('serializes concurrent storage mutations and hydrates unloaded storage before writing', async () => {
		const disk: KuroSwitchConfig = {
			...DefaultConfig,
			profiles: {
				persisted: {
					id: 'persisted',
					username: 'saved_user',
					discriminator: '0',
					avatar: null,
					displayName: 'Saved',
					token: 'saved.tok.en',
					addedAt: 100,
				},
			},
			order: ['persisted'],
		}

		let currentDisk = { ...disk }
		const mockStorage = {
			loaded: false,
			cache: { ...DefaultConfig } as KuroSwitchConfig,
			async get() {
				await new Promise(r => setTimeout(r, 15))
				this.loaded = true
				this.cache = { ...currentDisk }
				return this.cache
			},
			async set(val: KuroSwitchConfig) {
				await new Promise(r => setTimeout(r, 5))
				currentDisk = { ...val }
				this.cache = { ...val }
			},
		} as unknown as JsonStorage<KuroSwitchConfig>

		expect(readConfigFlag(mockStorage, 'cleanReloadOnSwitch')).toBe(true)

		// Fire concurrent mutations BEFORE storage.loaded is true, plus one throwing mutation
		const p1 = mutateConfig(mockStorage, cur => ({
			next: { ...cur, preferUsername: true },
			result: 'flag1',
		}))
		const p2 = mutateConfig(mockStorage, () => {
			throw new Error('simulated error')
		})
		const p3 = mutateConfig(mockStorage, cur => ({
			next: mergeProfileRecord(cur, {
				id: 'added',
				username: 'second',
				discriminator: '0',
				avatar: null,
				displayName: 'Second',
				token: 'two.tok.en',
			}).next,
			result: 'added',
		}))
		const p4 = mutateConfig(mockStorage, cur => ({
			next: { ...cur, verifyBeforeSwitch: true },
			result: 'flag2',
		}))

		expect(await p1).toBe('flag1')
		await expect(p2).rejects.toThrow('simulated error')
		expect(await p3).toBe('added')
		expect(await p4).toBe('flag2')

		// Persisted profile was NOT wiped and all concurrent updates survived
		expect(Object.keys(currentDisk.profiles).sort()).toEqual([
			'added',
			'persisted',
		])
		expect(currentDisk.preferUsername).toBe(true)
		expect(currentDisk.verifyBeforeSwitch).toBe(true)
		expect(readConfigFlag(mockStorage, 'verifyBeforeSwitch')).toBe(true)
	})
})
