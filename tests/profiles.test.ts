import { describe, expect, it } from 'bun:test'
import {
	applyImportedRecords,
	detectBackupFormat,
	formatProfileName,
	formatRelativeTime,
	mergeProfileRecord,
	normalizeTagColor,
	removeProfileFromConfig,
	reorderProfileIds,
	sortProfileList,
} from '../plugins/kuroswitch/js/core/profileState'
import { DefaultConfig } from '../plugins/kuroswitch/js/core/schema'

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
})
