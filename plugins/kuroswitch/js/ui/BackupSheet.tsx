import { ActionSheetActionCreators } from '@valenced/discord/actions'
import { Design } from '@valenced/discord/design'
import { Clipboard } from '@valenced/externals/react-native-clipboard'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ScrollView, View } from 'react-native'
import {
	buildBackupJson,
	checkLocalBackupFile,
	detectBackupFormat,
	exportBackupToFile,
	listProfiles,
	loadBackupFromFile,
	readConfig,
	removeLocalBackupFile,
	restoreBackupJson,
} from '../core/profiles'
import { copySecretToClipboard, notify } from './feedback'
import { SheetCloseButton, StatusBanner } from './ProfileBadge'
import type { JsonStorage } from '@valenced/json-storage'
import type { KuroSwitchConfig } from '../core/schema'

const {
	ActionSheet,
	BottomSheetTitleHeader,
	Button,
	Stack,
	TableRowGroup,
	TableSwitchRow,
	Text,
	TextArea,
	TextInput,
} = Design

const SHEET_KEY = 'kuroswitch-backup'

type BackupTab = 'export' | 'import'

interface BackupSheetProps {
	storage: JsonStorage<KuroSwitchConfig>
	pluginId: string
	initialTab?: BackupTab
}

function BackupSheetContent({
	storage,
	pluginId,
	initialTab = 'export',
}: BackupSheetProps) {
	storage.use()

	const config = readConfig(storage)
	const exportableCount = listProfiles(storage).length

	const [tab, setTab] = useState<BackupTab>(initialTab)
	const [exportPass, setExportPass] = useState('')
	const [exportPassConfirm, setExportPassConfirm] = useState('')
	const [importInput, setImportInput] = useState('')
	const [importPass, setImportPass] = useState('')
	const [overwriteExisting, setOverwriteExisting] = useState(false)
	const [hasLocalFile, setHasLocalFile] = useState(false)
	const [error, setError] = useState<string | null>(null)
	const [busy, setBusy] = useState(false)
	const unmountedRef = useRef(false)

	useEffect(() => {
		unmountedRef.current = false
		void checkLocalBackupFile(pluginId).then(found => {
			if (!unmountedRef.current) setHasLocalFile(found)
		})
		return () => {
			unmountedRef.current = true
		}
	}, [pluginId])

	const detected = useMemo(() => {
		if (!importInput.trim()) return null
		return detectBackupFormat(importInput)
	}, [importInput])

	const close = () => {
		setExportPass('')
		setExportPassConfirm('')
		setImportPass('')
		ActionSheetActionCreators.hideActionSheet(SHEET_KEY)
	}

	const copyResult = (json: string, count: number, encrypted: boolean) => {
		try {
			copySecretToClipboard(json, config.autoClearClipboard, 60_000)
			const suffix = config.autoClearClipboard ? ' (clears in 60s)' : ''
			notify(
				'KUROSWITCH_EXPORTED',
				encrypted
					? `Copied encrypted backup (${count} profiles)${suffix}.`
					: `Copied plaintext backup (${count} profiles)${suffix}.`,
				'success',
				'CopyIcon',
			)
			close()
		} catch {
			setError('Could not write backup to clipboard.')
		}
	}

	const validateExportPassword = (): string | null => {
		if (exportableCount === 0) {
			return 'No saved profiles with tokens to export.'
		}
		if (exportPass.trim().length < 4) {
			return 'Use a password of at least 4 characters.'
		}
		if (exportPass !== exportPassConfirm) {
			return 'Passwords do not match.'
		}
		return null
	}

	const handleEncryptedExport = async () => {
		if (busy) return
		setError(null)
		const err = validateExportPassword()
		if (err) {
			setError(err)
			return
		}

		setBusy(true)
		try {
			const { json, count } = await buildBackupJson(storage, exportPass.trim())
			if (unmountedRef.current) return
			copyResult(json, count, true)
		} catch (e) {
			if (!unmountedRef.current) {
				setError(e instanceof Error ? e.message : 'Encryption failed.')
			}
		} finally {
			if (!unmountedRef.current) setBusy(false)
		}
	}

	const handleSaveEncryptedFile = async () => {
		if (busy) return
		setError(null)
		const err = validateExportPassword()
		if (err) {
			setError(err)
			return
		}

		setBusy(true)
		try {
			const { count } = await exportBackupToFile(
				storage,
				pluginId,
				exportPass.trim(),
			)
			if (unmountedRef.current) return
			setHasLocalFile(true)
			notify(
				'KUROSWITCH_FILE_EXPORTED',
				`Saved encrypted backup file (${count} profiles).`,
				'success',
				'FileIcon',
			)
			close()
		} catch (e) {
			if (!unmountedRef.current) {
				setError(e instanceof Error ? e.message : 'Could not save backup file.')
			}
		} finally {
			if (!unmountedRef.current) setBusy(false)
		}
	}

	const handleLoadBackupFile = async () => {
		if (busy) return
		setError(null)
		setBusy(true)
		try {
			const res = await loadBackupFromFile(pluginId)
			if (unmountedRef.current) return
			if (res.exists && res.content?.trim()) {
				setImportInput(res.content.trim())
				setHasLocalFile(true)
			} else {
				setHasLocalFile(false)
				setError('No saved backup file found.')
			}
		} catch {
			if (!unmountedRef.current) setError('Could not read saved backup file.')
		} finally {
			if (!unmountedRef.current) setBusy(false)
		}
	}

	const handleDeleteBackupFile = async () => {
		if (busy) return
		setError(null)
		setBusy(true)
		try {
			await removeLocalBackupFile(pluginId)
			if (unmountedRef.current) return
			setHasLocalFile(false)
			notify(
				'KUROSWITCH_FILE_DELETED',
				'Deleted saved local backup file.',
				'default',
				'TrashIcon',
			)
		} catch {
			if (!unmountedRef.current) setError('Could not delete backup file.')
		} finally {
			if (!unmountedRef.current) setBusy(false)
		}
	}

	const handlePlainExport = async () => {
		if (busy) return
		setError(null)
		if (!config.allowRawTokenAccess) {
			setError('Enable "Allow Raw Token Access" to export plaintext JSON.')
			return
		}
		if (exportableCount === 0) {
			setError('No saved profiles with tokens to export.')
			return
		}
		setBusy(true)
		try {
			const { json, count } = await buildBackupJson(storage)
			if (unmountedRef.current) return
			copyResult(json, count, false)
		} catch {
			if (!unmountedRef.current) setError('Could not export plaintext backup.')
		} finally {
			if (!unmountedRef.current) setBusy(false)
		}
	}

	const handlePasteClipboard = async () => {
		setError(null)
		try {
			const clip = await Clipboard.getString()
			if (unmountedRef.current) return
			if (!clip?.trim()) {
				setError('Clipboard is empty.')
				return
			}
			setImportInput(clip.trim())
		} catch {
			if (!unmountedRef.current) setError('Unable to read clipboard.')
		}
	}

	const handleImport = async () => {
		if (busy) return
		setError(null)
		if (!importInput.trim()) {
			setError('Paste a backup JSON or load it from clipboard.')
			return
		}

		setBusy(true)
		try {
			const summary = await restoreBackupJson(
				storage,
				pluginId,
				importInput,
				importPass,
				overwriteExisting,
			)
			if (unmountedRef.current) return

			if (summary.success) {
				setImportPass('')
				setImportInput('')
				notify(
					'KUROSWITCH_IMPORTED',
					summary.message,
					'success',
					'CircleCheckIcon',
				)
				close()
			} else {
				setError(summary.message)
			}
		} catch {
			if (!unmountedRef.current) setError('Failed to restore backup.')
		} finally {
			if (!unmountedRef.current) setBusy(false)
		}
	}

	const requiresPassword = detected === 'encrypted'

	return (
		<ActionSheet
			header={
				<BottomSheetTitleHeader
					title="Encrypted Backup"
					subtitle="PBKDF2-SHA256 + HMAC-SHA256 Encrypt-then-MAC"
					trailing={<SheetCloseButton onPress={close} />}
				/>
			}
		>
			<ScrollView
				style={{ maxHeight: 560 }}
				contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
				keyboardShouldPersistTaps="handled"
			>
				<Stack spacing={16}>
					<View style={{ flexDirection: 'row', gap: 8 }}>
						<Button
							size="sm"
							variant={tab === 'export' ? 'primary' : 'secondary'}
							text="Export"
							style={{ flex: 1 }}
							disabled={busy}
							onPress={() => {
								setError(null)
								setTab('export')
							}}
						/>
						<Button
							size="sm"
							variant={tab === 'import' ? 'primary' : 'secondary'}
							text="Restore"
							style={{ flex: 1 }}
							disabled={busy}
							onPress={() => {
								setError(null)
								setTab('import')
							}}
						/>
					</View>

					{error ? <StatusBanner kind="error" message={error} /> : null}

					{tab === 'export' ? (
						<>
							<Text variant="body-sm/normal" color="text-muted">
								{exportableCount === 0
									? 'Save at least one token-backed profile before exporting.'
									: `Ready to back up ${exportableCount} profile${exportableCount === 1 ? '' : 's'} with tags and custom order.`}
							</Text>

							<Stack spacing={12}>
								<TextInput
									label="Encryption Password"
									value={exportPass}
									onChange={setExportPass}
									placeholder="Minimum 4 characters..."
									secureTextEntry
									editable={!busy}
								/>
								<TextInput
									label="Confirm Password"
									value={exportPassConfirm}
									onChange={setExportPassConfirm}
									placeholder="Repeat password..."
									secureTextEntry
									editable={!busy}
								/>
							</Stack>

							<View style={{ flexDirection: 'row', gap: 8 }}>
								<Button
									variant="primary"
									text={busy ? 'Encrypting...' : 'Save to File'}
									style={{ flex: 1 }}
									loading={busy}
									disabled={
										busy ||
										exportableCount === 0 ||
										exportPass.trim().length < 4 ||
										exportPass !== exportPassConfirm
									}
									onPress={handleSaveEncryptedFile}
								/>
								<Button
									variant="secondary"
									text="Copy JSON"
									style={{ flex: 1 }}
									disabled={
										busy ||
										exportableCount === 0 ||
										exportPass.trim().length < 4 ||
										exportPass !== exportPassConfirm
									}
									onPress={handleEncryptedExport}
								/>
							</View>

							{hasLocalFile && (
								<Text variant="body-xs/medium" color="text-muted">
									Local encrypted file exists in plugin storage
									(kuroswitch.backup.json).
								</Text>
							)}

							{config.allowRawTokenAccess && (
								<Button
									variant="destructive"
									text="Copy Unencrypted JSON"
									disabled={busy || exportableCount === 0}
									onPress={handlePlainExport}
								/>
							)}
						</>
					) : (
						<>
							<View style={{ flexDirection: 'row', gap: 8 }}>
								{hasLocalFile && (
									<Button
										size="sm"
										variant="primary"
										text="Load Saved File"
										style={{ flex: 1 }}
										disabled={busy}
										onPress={handleLoadBackupFile}
									/>
								)}
								<Button
									size="sm"
									variant="secondary"
									text={
										hasLocalFile ? 'Paste Clipboard' : 'Load from Clipboard'
									}
									style={{ flex: 1 }}
									disabled={busy}
									onPress={handlePasteClipboard}
								/>
							</View>

							<TextArea
								label="Backup Payload"
								value={importInput}
								onChange={setImportInput}
								placeholder='{"format":"kuroswitch-backup",...}'
								editable={!busy}
							/>

							{detected && (
								<Text
									variant="body-xs/medium"
									color={
										detected === 'invalid'
											? 'text-feedback-critical'
											: 'text-muted'
									}
								>
									{detected === 'encrypted'
										? 'Encrypted KuroSwitch backup detected — password required.'
										: detected === 'plain'
											? 'Plain KuroSwitch backup detected.'
											: detected === 'generic-json'
												? 'Generic JSON account list detected.'
												: 'Unrecognized JSON format.'}
								</Text>
							)}

							{requiresPassword && (
								<TextInput
									label="Backup Password"
									value={importPass}
									onChange={setImportPass}
									placeholder="Enter encryption password..."
									secureTextEntry
									editable={!busy}
								/>
							)}

							<TableRowGroup>
								<TableSwitchRow
									label="Overwrite Existing Profiles"
									subLabel="Replace stored tokens when a matching profile ID already exists"
									value={overwriteExisting}
									onValueChange={setOverwriteExisting}
								/>
							</TableRowGroup>

							<Button
								variant="primary"
								text={busy ? 'Restoring...' : 'Restore Profiles'}
								loading={busy}
								disabled={
									busy ||
									!importInput.trim() ||
									detected === 'invalid' ||
									(requiresPassword && !importPass.trim())
								}
								onPress={handleImport}
							/>

							{hasLocalFile && (
								<Button
									size="sm"
									variant="destructive"
									text="Delete Saved Backup File"
									disabled={busy}
									onPress={handleDeleteBackupFile}
								/>
							)}
						</>
					)}
				</Stack>
			</ScrollView>
		</ActionSheet>
	)
}

export function openBackupSheet(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
	initialTab: BackupTab = 'export',
): void {
	ActionSheetActionCreators.openLazy(
		Promise.resolve({ default: BackupSheetContent }),
		SHEET_KEY,
		{ storage, pluginId, initialTab },
		'stack',
	)
}
