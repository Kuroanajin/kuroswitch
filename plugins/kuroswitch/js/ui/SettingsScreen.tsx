import { getAssetIdByName } from '@valenced/assets'
import Page from '@valenced/components/Page'
import SearchInput from '@valenced/components/SearchInput'
import TableRowAssetIcon from '@valenced/components/TableRowAssetIcon'
import { Design } from '@valenced/discord/design'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ScrollView, View } from 'react-native'
import { getActiveUser } from '../core/gateway'
import {
	cancelAutoCapture,
	captureActiveProfile,
	deleteProfile,
	formatProfileName,
	isPinEnabled,
	isPinUnlocked,
	listProfiles,
	lockPinSession,
	readConfig,
	resetActiveSession,
	setConfigFlag,
	verifyAllProfiles,
	wipeAllData,
} from '../core/profiles'
import { useDiscordStores } from '../hooks/useDiscordStores'
import { refreshYouBar } from '../integrations/youbar'
import { openAddProfileSheet } from './AddProfileSheet'
import { openBackupSheet } from './BackupSheet'
import { confirmDialog, notify } from './feedback'
import { openPinSheet, requirePinUnlocked } from './PinSheet'
import {
	describeProfile,
	ProfileAvatar,
	ProfileHeadline,
	SortModeBar,
} from './ProfileBadge'
import { openProfileEditorSheet } from './ProfileEditorSheet'
import { openSwitcherSheet } from './SwitcherSheet'
import { runSwitchFlow } from './switchFlow'
import type { PluginSettingsComponent } from '@valenced/plugins/types'
import type { ComponentProps } from 'react'
import type {
	BulkCheckProgress,
	KuroSwitchConfig,
	Profile,
} from '../core/schema'

const {
	Button,
	Card,
	IconButton,
	Stack,
	TableRow,
	TableRowGroup,
	TableSwitchRow,
	Text,
} = Design

type SettingsScreenProps = ComponentProps<
	PluginSettingsComponent<{ jsonStorage: KuroSwitchConfig }>
>

export default function SettingsScreen({
	api: { jsonStorage: storage, plugin },
}: SettingsScreenProps) {
	storage.use()
	useDiscordStores()

	const pluginId = plugin.manifest.id
	const config = readConfig(storage)
	const activeUser = getActiveUser()
	const activeId = activeUser?.id
	const profiles = listProfiles(storage)

	const isActiveSaved = Boolean(activeId && config.profiles[activeId]?.token)
	const verifiableCount = profiles.length

	const [search, setSearch] = useState('')
	const [capturing, setCapturing] = useState(false)
	const [switchingId, setSwitchingId] = useState<string | null>(null)
	const [lastVerifyNote, setLastVerifyNote] = useState<string | null>(null)
	const [, setPinTick] = useState(0)
	const [checkProgress, setCheckProgress] = useState<BulkCheckProgress | null>(
		null,
	)

	const pinEnabled = isPinEnabled(storage)
	const pinUnlocked = isPinUnlocked(storage)
	const vaultLocked = pinEnabled && !pinUnlocked
	const editIcon =
		getAssetIdByName('PencilIcon') ?? getAssetIdByName('MoreHorizontalIcon')
	const trashIcon = getAssetIdByName('TrashIcon')

	const unmountedRef = useRef(false)
	useEffect(() => {
		unmountedRef.current = false
		if (!storage.loaded) {
			void storage.get()
		}
		return () => {
			unmountedRef.current = true
		}
	}, [storage])

	const filteredProfiles = useMemo(() => {
		const term = search.trim().toLowerCase()
		if (!term) return profiles
		return profiles.filter(
			p =>
				p.username.toLowerCase().includes(term) ||
				p.displayName.toLowerCase().includes(term) ||
				(p.label?.toLowerCase().includes(term) ?? false) ||
				(p.memo?.toLowerCase().includes(term) ?? false),
		)
	}, [profiles, search])

	const handleDirectSwitch = (profile: Profile) => {
		if (profile.id === activeId || switchingId) return
		requirePinUnlocked(storage, () => {
			setPinTick(t => t + 1)
			runSwitchFlow({
				storage,
				pluginId,
				target: profile,
				onBusyChange: busy => {
					if (!unmountedRef.current) {
						setSwitchingId(busy ? profile.id : null)
					}
				},
			})
		})
	}

	const handleCaptureActive = async () => {
		if (capturing) return
		setCapturing(true)
		try {
			const res = await captureActiveProfile(storage, pluginId)
			notify(
				'KUROSWITCH_CAPTURE_ACTIVE',
				res.message,
				res.success ? 'success' : 'critical',
				res.success ? 'CircleCheckIcon' : 'CircleXIcon',
			)
		} catch {
			notify(
				'KUROSWITCH_CAPTURE_ACTIVE',
				'Could not refresh active session.',
				'critical',
				'CircleXIcon',
			)
		} finally {
			if (!unmountedRef.current) setCapturing(false)
		}
	}

	const handleBulkVerify = async () => {
		if (checkProgress || verifiableCount === 0) return
		setCheckProgress({ completed: 0, total: verifiableCount, username: '' })

		try {
			const summary = await verifyAllProfiles(storage, pluginId, {
				onProgress: p => {
					if (!unmountedRef.current) setCheckProgress(p)
				},
				isCancelled: () => unmountedRef.current,
			})

			if (summary.cancelled) return

			const summaryText = `Verified ${verifiableCount}: ${summary.valid} ok, ${summary.invalid} expired, ${summary.error} failed.`
			if (!unmountedRef.current) setLastVerifyNote(summaryText)

			const hasIssues = summary.invalid > 0 || summary.error > 0
			notify(
				'KUROSWITCH_BULK_VERIFY',
				summaryText,
				hasIssues ? 'critical' : 'success',
				hasIssues ? 'WarningIcon' : 'CircleCheckIcon',
			)
		} catch {
			notify(
				'KUROSWITCH_BULK_VERIFY',
				'Token verification failed. Try again.',
				'critical',
				'CircleXIcon',
			)
		} finally {
			if (!unmountedRef.current) setCheckProgress(null)
		}
	}

	const handleRemoveProfile = (profile: Profile) => {
		const execute = async () => {
			await deleteProfile(storage, pluginId, profile.id)
			notify(
				'KUROSWITCH_REMOVED',
				`Removed @${profile.username}.`,
				'default',
				'TrashIcon',
			)
		}

		if (!config.confirmRemoval) {
			void execute()
			return
		}

		confirmDialog({
			key: `kuroswitch-remove-${profile.id}`,
			title: 'Remove Profile',
			message: `Remove @${profile.username} from KuroSwitch?`,
			confirmLabel: 'Remove',
			destructive: true,
			onConfirm: execute,
		})
	}

	const handleResetSession = () => {
		confirmDialog({
			key: 'kuroswitch-reset-session',
			title: 'Reset Active Session',
			message:
				'Drops only the active local session without revoking saved tokens on Discord. You can tap the top-right pill on the login screen to return any time.',
			confirmLabel: 'Reset Session',
			destructive: true,
			onConfirm: async () => {
				const ok = await resetActiveSession(storage)
				if (!ok) {
					notify(
						'KUROSWITCH_RESET_ERR',
						'Could not reset active session.',
						'critical',
					)
				}
			},
		})
	}

	const handleWipeAll = () => {
		requirePinUnlocked(
			storage,
			() => {
				setPinTick(t => t + 1)
				confirmDialog({
					key: 'kuroswitch-wipe-all',
					title: 'Wipe All KuroSwitch Data',
					message:
						'Permanently deletes all saved accounts, custom tags, notes, PIN lock, local disk mirror, and saved backup file. Your active Discord session will not be logged out.',
					confirmLabel: 'Wipe Everything',
					destructive: true,
					onConfirm: async () => {
						await wipeAllData(storage, pluginId)
						refreshYouBar()
						setPinTick(t => t + 1)
						notify(
							'KUROSWITCH_WIPED',
							'All KuroSwitch data wiped.',
							'default',
							'TrashIcon',
						)
					},
				})
			},
			'Enter PIN to wipe all KuroSwitch data',
		)
	}

	if (vaultLocked) {
		return (
			<Page>
				<ScrollView
					contentContainerStyle={{ paddingBottom: 48 }}
					keyboardShouldPersistTaps="handled"
				>
					<Stack spacing={16}>
						<Card variant="primary" border="subtle" style={{ padding: 18 }}>
							<Stack spacing={12}>
								<Text variant="heading-md/semibold" color="text-strong">
									KuroSwitch Locked
								</Text>
								<Text variant="body-sm/normal" color="text-muted">
									Saved accounts, private notes, and vault controls are hidden
									until you unlock with your local PIN.
								</Text>
								<Button
									variant="primary"
									text="Unlock KuroSwitch"
									onPress={() =>
										openPinSheet(storage, 'unlock', {
											onSuccess: () => setPinTick(t => t + 1),
										})
									}
								/>
							</Stack>
						</Card>
					</Stack>
				</ScrollView>
			</Page>
		)
	}

	return (
		<Page>
			<ScrollView
				contentContainerStyle={{ paddingBottom: 48 }}
				keyboardShouldPersistTaps="handled"
			>
				<Stack spacing={20}>
					<Card variant="primary" border="subtle" style={{ padding: 14 }}>
						<Stack spacing={14}>
							<View
								style={{
									flexDirection: 'row',
									alignItems: 'center',
									gap: 12,
								}}
							>
								<ProfileAvatar
									id={activeUser?.id}
									avatar={activeUser?.avatar}
									discriminator={activeUser?.discriminator}
									size={44}
									isActive
								/>
								<View style={{ flex: 1, minWidth: 0 }}>
									<Text
										variant="heading-md/semibold"
										color="text-strong"
										numberOfLines={1}
									>
										{activeUser?.globalName ||
											activeUser?.username ||
											'Signed-in Session'}
									</Text>
									<Text
										variant="body-sm/normal"
										color="text-muted"
										numberOfLines={1}
									>
										{activeUser?.username
											? `@${activeUser.username} • ${isActiveSaved ? 'Saved in KuroSwitch' : 'Not saved yet'}`
											: 'Active Discord session'}
									</Text>
								</View>
							</View>

							<View style={{ flexDirection: 'row', gap: 8 }}>
								<Button
									size="sm"
									variant="primary"
									text="Switch"
									style={{ flex: 1 }}
									onPress={() =>
										requirePinUnlocked(storage, () => {
											setPinTick(t => t + 1)
											openSwitcherSheet(storage, pluginId)
										})
									}
								/>
								<Button
									size="sm"
									variant="secondary"
									text={
										capturing ? 'Saving...' : isActiveSaved ? 'Refresh' : 'Save'
									}
									style={{ flex: 1 }}
									loading={capturing}
									disabled={capturing}
									onPress={handleCaptureActive}
								/>
								<Button
									size="sm"
									variant="secondary"
									text="Add"
									style={{ flex: 1 }}
									onPress={() => openAddProfileSheet(storage, pluginId)}
								/>
							</View>
						</Stack>
					</Card>

					{config.pendingAutoCapture && (
						<TableRowGroup title="SIGN-UP ACTIVE">
							<TableRow
								icon={<TableRowAssetIcon name="UserPlusIcon" />}
								label="Auto-Add Armed"
								subLabel="Next new account will be saved automatically"
								trailing={
									<Button
										size="sm"
										variant="secondary"
										text="Cancel"
										onPress={() => {
											void cancelAutoCapture(storage)
										}}
									/>
								}
							/>
						</TableRowGroup>
					)}

					{profiles.length >= 5 && (
						<SearchInput
							value={search}
							onChange={setSearch}
							placeholder="Search profiles, tags, or notes..."
							size="md"
							isClearable
							onClear={() => setSearch('')}
						/>
					)}

					{profiles.length >= 2 && (
						<SortModeBar
							value={config.sortMode}
							onChange={next => {
								void setConfigFlag(storage, pluginId, 'sortMode', next)
							}}
						/>
					)}

					<TableRowGroup title={`PROFILES (${filteredProfiles.length})`}>
						{filteredProfiles.length === 0 ? (
							<TableRow
								icon={<TableRowAssetIcon name="GroupIcon" />}
								label={
									profiles.length === 0
										? 'No Profiles Saved'
										: 'No Matching Profiles'
								}
								subLabel={
									profiles.length === 0
										? 'Tap "Save" or "Add" above to build your switcher list.'
										: 'Try a different filter.'
								}
							/>
						) : (
							filteredProfiles.map(profile => {
								const isActive = profile.id === activeId
								const isBusy = switchingId === profile.id
								const title = formatProfileName(profile, config.preferUsername)

								return (
									<TableRow
										key={profile.id}
										icon={
											<ProfileAvatar
												id={profile.id}
												avatar={profile.avatar}
												discriminator={profile.discriminator}
												size={36}
												isActive={isActive}
												health={profile.health}
											/>
										}
										label={<ProfileHeadline title={title} profile={profile} />}
										subLabel={describeProfile(profile, isActive)}
										onPress={() => {
											if (isActive) {
												openProfileEditorSheet(storage, pluginId, profile.id)
											} else {
												handleDirectSwitch(profile)
											}
										}}
										trailing={
											isBusy ? (
												<Text variant="body-sm/normal" color="text-muted">
													Switching...
												</Text>
											) : (
												<View
													style={{
														flexDirection: 'row',
														alignItems: 'center',
														gap: 4,
													}}
												>
													{editIcon != null && (
														<IconButton
															size="sm"
															variant="tertiary"
															icon={editIcon}
															accessibilityLabel={`Edit ${profile.username}`}
															onPress={() =>
																openProfileEditorSheet(
																	storage,
																	pluginId,
																	profile.id,
																)
															}
														/>
													)}
													{trashIcon != null ? (
														<IconButton
															size="sm"
															variant="destructive"
															icon={trashIcon}
															accessibilityLabel={`Remove ${profile.username}`}
															onPress={() => handleRemoveProfile(profile)}
														/>
													) : (
														<Button
															size="sm"
															variant="destructive"
															text="Remove"
															onPress={() => handleRemoveProfile(profile)}
														/>
													)}
												</View>
											)
										}
									/>
								)
							})
						)}

						{verifiableCount > 0 && (
							<TableRow
								icon={<TableRowAssetIcon name="RetryIcon" />}
								label={
									checkProgress
										? `Checking ${checkProgress.completed + 1}/${checkProgress.total}${checkProgress.username ? ` (@${checkProgress.username})` : ''}...`
										: 'Verify All Tokens'
								}
								subLabel={
									lastVerifyNote ??
									'Checks validity with rate-limit protection and refreshes avatars'
								}
								disabled={checkProgress !== null}
								onPress={handleBulkVerify}
							/>
						)}
					</TableRowGroup>

					<TableRowGroup title="SHORTCUTS">
						<TableSwitchRow
							icon={<TableRowAssetIcon name="GroupIcon" />}
							label="YouBar Button"
							subLabel="Tap to switch • Hold to Quick Flip"
							value={config.youBarShortcut}
							onValueChange={value => {
								void setConfigFlag(storage, pluginId, 'youBarShortcut', value)
								refreshYouBar()
							}}
						/>
						<TableSwitchRow
							icon={<TableRowAssetIcon name="ArrowsUpDownIcon" />}
							label="Hold Profile Tab"
							subLabel="Long-press the You tab to open KuroSwitch"
							value={config.holdProfileTabForKuroSwitch}
							onValueChange={value => {
								void setConfigFlag(
									storage,
									pluginId,
									'holdProfileTabForKuroSwitch',
									value,
								)
							}}
						/>
						<TableSwitchRow
							icon={<TableRowAssetIcon name="AtIcon" />}
							label="Show @username"
							subLabel="Use handles instead of display names"
							value={config.preferUsername}
							onValueChange={value => {
								void setConfigFlag(storage, pluginId, 'preferUsername', value)
							}}
						/>
					</TableRowGroup>

					<TableRowGroup title="PRIVACY & SESSION">
						<TableSwitchRow
							icon={<TableRowAssetIcon name="RetryIcon" />}
							label="Auto-Sync Active"
							subLabel="Silently refresh saved active account token & avatar"
							value={config.autoSyncActiveProfile}
							onValueChange={value => {
								void setConfigFlag(
									storage,
									pluginId,
									'autoSyncActiveProfile',
									value,
								)
							}}
						/>
						<TableRow
							icon={<TableRowAssetIcon name="EyeSlashIcon" />}
							label={pinEnabled ? 'PIN Lock (Enabled)' : 'PIN Lock'}
							subLabel={
								pinEnabled
									? 'Tap to disable local PIN protection'
									: 'Require a local PIN to switch accounts or export'
							}
							arrow={!pinEnabled || !pinUnlocked}
							trailing={
								pinEnabled && pinUnlocked ? (
									<Button
										size="sm"
										variant="secondary"
										text="Lock Now"
										onPress={() => {
											lockPinSession()
											setPinTick(t => t + 1)
											notify(
												'KUROSWITCH_LOCKED',
												'KuroSwitch locked.',
												'default',
												'EyeSlashIcon',
											)
										}}
									/>
								) : undefined
							}
							onPress={() =>
								openPinSheet(storage, pinEnabled ? 'disable' : 'setup', {
									onSuccess: () => setPinTick(t => t + 1),
								})
							}
						/>
						<TableSwitchRow
							icon={<TableRowAssetIcon name="CopyIcon" />}
							label="Auto-Clear Clipboard"
							subLabel="Wipe copied tokens (30s) & backups (60s) automatically"
							value={config.autoClearClipboard}
							onValueChange={value => {
								void setConfigFlag(
									storage,
									pluginId,
									'autoClearClipboard',
									value,
								)
							}}
						/>
						<TableSwitchRow
							icon={<TableRowAssetIcon name="RetryIcon" />}
							label="Clean Reload"
							subLabel="Reload Discord after switching to clear RAM state"
							value={config.cleanReloadOnSwitch}
							onValueChange={value => {
								void setConfigFlag(
									storage,
									pluginId,
									'cleanReloadOnSwitch',
									value,
								)
							}}
						/>
						<TableSwitchRow
							icon={<TableRowAssetIcon name="ArrowsUpDownIcon" />}
							label="Quick Flip History"
							subLabel="Remember last profile for YouBar long-press"
							value={config.rememberLastProfile}
							onValueChange={value => {
								void setConfigFlag(
									storage,
									pluginId,
									'rememberLastProfile',
									value,
								)
							}}
						/>
						<TableSwitchRow
							icon={<TableRowAssetIcon name="BellSlashIcon" />}
							label="Isolate Notifications"
							subLabel="Hide in-app alerts from other accounts"
							value={config.isolateNotifications}
							onValueChange={value => {
								void setConfigFlag(
									storage,
									pluginId,
									'isolateNotifications',
									value,
								)
							}}
						/>
						<TableSwitchRow
							icon={<TableRowAssetIcon name="FileIcon" />}
							label="Disk Backup Vault"
							subLabel="Mirror saved accounts to local plugin storage"
							value={config.diskMirror}
							onValueChange={value => {
								void setConfigFlag(storage, pluginId, 'diskMirror', value)
							}}
						/>
						<TableSwitchRow
							icon={<TableRowAssetIcon name="WarningIcon" />}
							label="Confirm Removal"
							subLabel="Ask before deleting a saved account"
							value={config.confirmRemoval}
							onValueChange={value => {
								void setConfigFlag(storage, pluginId, 'confirmRemoval', value)
							}}
						/>
						<TableSwitchRow
							icon={<TableRowAssetIcon name="ShieldUserIcon" />}
							label="Raw Token Access"
							subLabel="Allow copying tokens & plaintext exports"
							value={config.allowRawTokenAccess}
							onValueChange={value => {
								void setConfigFlag(
									storage,
									pluginId,
									'allowRawTokenAccess',
									value,
								)
							}}
						/>
					</TableRowGroup>

					<TableRowGroup title="BACKUP & RESET">
						<TableRow
							icon={<TableRowAssetIcon name="FileIcon" />}
							label="Encrypted Backup"
							subLabel="Save to file, copy JSON, or restore with password"
							arrow
							onPress={() =>
								requirePinUnlocked(
									storage,
									() => {
										setPinTick(t => t + 1)
										openBackupSheet(storage, pluginId, 'export')
									},
									'Enter PIN to access encrypted backups',
								)
							}
						/>
						<TableRow
							icon={<TableRowAssetIcon variant="danger" name="DoorExitIcon" />}
							label="Reset Session"
							subLabel="Drop active session while keeping tokens valid"
							variant="danger"
							arrow
							onPress={handleResetSession}
						/>
						<TableRow
							icon={<TableRowAssetIcon variant="danger" name="TrashIcon" />}
							label="Wipe All Data"
							subLabel="Delete all saved profiles, disk mirror, and backup file"
							variant="danger"
							arrow
							onPress={handleWipeAll}
						/>
					</TableRowGroup>
				</Stack>
			</ScrollView>
		</Page>
	)
}
