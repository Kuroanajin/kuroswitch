import { describe, expect, it } from 'bun:test'
import {
	applyImportedRecords,
	detectBackupFormat,
	formatProfileName,
	mergeProfileRecord,
	removeProfileFromConfig,
	reorderProfileIds,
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
		expect(DefaultConfig.pendingAutoCapture).toBe(false)
		expect(DefaultConfig.pendingCaptureExcludeId).toBeNull()
		expect(DefaultConfig.pendingAutoCaptureStartedAt).toBeNull()
	})
})
