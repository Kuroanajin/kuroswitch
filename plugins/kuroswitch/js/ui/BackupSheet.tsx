import { ActionSheetActionCreators } from '@valenced/discord/actions'
import { Design } from '@valenced/discord/design'
import { Clipboard } from '@valenced/externals/react-native-clipboard'
import { useMemo, useState } from 'react'
import { ScrollView, View } from 'react-native'
import {
	buildBackupJson,
	detectBackupFormat,
	listProfiles,
	readConfig,
	restoreBackupJson,
} from '../core/profiles'
import { notify } from './feedback'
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
	const [error, setError] = useState<string | null>(null)
	const [busy, setBusy] = useState(false)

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
			Clipboard.setString(json)
			notify(
				'KUROSWITCH_EXPORTED',
				encrypted
					? `Copied encrypted backup (${count} profiles).`
					: `Copied plaintext backup (${count} profiles).`,
				'success',
				'CopyIcon',
			)
			close()
		} catch {
			setError('Could not write backup to clipboard.')
		}
	}

	const handleEncryptedExport = async () => {
		setError(null)
		if (exportableCount === 0) {
			setError('No saved profiles with tokens to export.')
			return
		}
		if (exportPass.trim().length < 4) {
			setError('Use a password of at least 4 characters.')
			return
		}
		if (exportPass !== exportPassConfirm) {
			setError('Passwords do not match.')
			return
		}

		setBusy(true)
		try {
			const { json, count } = await buildBackupJson(storage, exportPass.trim())
			copyResult(json, count, true)
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Encryption failed.')
		} finally {
			setBusy(false)
		}
	}

	const handlePlainExport = async () => {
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
			copyResult(json, count, false)
		} finally {
			setBusy(false)
		}
	}

	const handlePasteClipboard = async () => {
		setError(null)
		try {
			const clip = await Clipboard.getString()
			if (!clip?.trim()) {
				setError('Clipboard is empty.')
				return
			}
			setImportInput(clip.trim())
		} catch {
			setError('Unable to read clipboard.')
		}
	}

	const handleImport = async () => {
		setError(null)
		if (!importInput.trim()) {
			setError('Paste a backup JSON or load it from clipboard.')
			return
		}

		setBusy(true)
		const summary = await restoreBackupJson(
			storage,
			pluginId,
			importInput,
			importPass,
			overwriteExisting,
		)
		setBusy(false)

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

							<Button
								variant="primary"
								text={busy ? 'Encrypting...' : 'Copy Encrypted Backup'}
								loading={busy}
								disabled={
									busy ||
									exportableCount === 0 ||
									exportPass.trim().length < 4 ||
									exportPass !== exportPassConfirm
								}
								onPress={handleEncryptedExport}
							/>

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
							<Button
								size="sm"
								variant="secondary"
								text="Load JSON from Clipboard"
								disabled={busy}
								onPress={handlePasteClipboard}
							/>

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
