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
	formatProfileName,
	listProfiles,
	readConfig,
	resetActiveSession,
	setConfigFlag,
	verifyAllProfiles,
} from '../core/profiles'
import { useDiscordStores } from '../hooks/useDiscordStores'
import { refreshYouBar } from '../integrations/youbar'
import { openAddProfileSheet } from './AddProfileSheet'
import { openBackupSheet } from './BackupSheet'
import { confirmDialog, notify } from './feedback'
import { describeProfile, ProfileAvatar, ProfileHeadline } from './ProfileBadge'
import { openProfileEditorSheet } from './ProfileEditorSheet'
import { openSwitcherSheet } from './SwitcherSheet'
import type { PluginSettingsComponent } from '@valenced/plugins/types'
import type { ComponentProps } from 'react'
import type { BulkCheckProgress, KuroSwitchConfig } from '../core/schema'

const { Button, Card, Stack, TableRow, TableRowGroup, TableSwitchRow, Text } =
	Design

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
	const [checkProgress, setCheckProgress] = useState<BulkCheckProgress | null>(
		null,
	)

	const unmountedRef = useRef(false)
	useEffect(() => {
		unmountedRef.current = false
		return () => {
			unmountedRef.current = true
		}
	}, [])

	const filteredProfiles = useMemo(() => {
		const term = search.trim().toLowerCase()
		if (!term) return profiles
		return profiles.filter(
			p =>
				p.username.toLowerCase().includes(term) ||
				p.displayName.toLowerCase().includes(term) ||
				(p.label?.toLowerCase().includes(term) ?? false),
		)
	}, [profiles, search])

	const handleCaptureActive = async () => {
		setCapturing(true)
		const res = await captureActiveProfile(storage, pluginId)
		if (!unmountedRef.current) setCapturing(false)
		notify(
			'KUROSWITCH_CAPTURE_ACTIVE',
			res.message,
			res.success ? 'success' : 'critical',
			res.success ? 'CircleCheckIcon' : 'CircleXIcon',
		)
	}

	const handleBulkVerify = async () => {
		if (checkProgress || verifiableCount === 0) return
		setCheckProgress({ completed: 0, total: verifiableCount, username: '' })

		const summary = await verifyAllProfiles(storage, pluginId, {
			onProgress: p => {
				if (!unmountedRef.current) setCheckProgress(p)
			},
			isCancelled: () => unmountedRef.current,
		})

		if (!unmountedRef.current) setCheckProgress(null)
		if (summary.cancelled) return

		const hasIssues = summary.invalid > 0 || summary.error > 0
		notify(
			'KUROSWITCH_BULK_VERIFY',
			`Verified ${verifiableCount}: ${summary.valid} ok, ${summary.invalid} expired, ${summary.error} failed.`,
			hasIssues ? 'critical' : 'success',
			hasIssues ? 'WarningIcon' : 'CircleCheckIcon',
		)
	}

	const handleResetSession = () => {
		confirmDialog({
			key: 'kuroswitch-reset-session',
			title: 'Reset Active Session',
			message:
				'Drops only the active local session without revoking saved tokens on Discord. Your profiles stay intact.',
			confirmLabel: 'Reset Session',
			destructive: true,
			onConfirm: async () => {
				const ok = await resetActiveSession()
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
								<View style={{ flex: 1 }}>
									<Text variant="heading-md/semibold" color="text-strong">
										{activeUser?.globalName ||
											activeUser?.username ||
											'Signed-in Session'}
									</Text>
									<Text variant="body-sm/normal" color="text-muted">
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
									onPress={() => openSwitcherSheet(storage, pluginId)}
								/>
								<Button
									size="sm"
									variant="secondary"
									text={
										capturing
											? 'Saving...'
											: isActiveSaved
												? 'Refresh'
												: 'Capture'
									}
									style={{ flex: 1 }}
									loading={capturing}
									disabled={capturing}
									onPress={handleCaptureActive}
								/>
								<Button
									size="sm"
									variant="secondary"
									text="+ Add"
									style={{ flex: 1 }}
									onPress={() => openAddProfileSheet(storage, pluginId)}
								/>
							</View>
						</Stack>
					</Card>

					{config.pendingAutoCapture && (
						<TableRowGroup title="AUTO-ADD ARMED">
							<TableRow
								icon={<TableRowAssetIcon name="UserPlusIcon" />}
								label="Waiting for New Sign-Up / Login"
								subLabel="The next new account signed into Discord will be added automatically"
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
							placeholder="Search profiles or tags..."
							size="md"
							isClearable
							onClear={() => setSearch('')}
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
										? 'Tap "Capture" or "+ Add" above to build your switcher list.'
										: 'Try a different filter.'
								}
							/>
						) : (
							filteredProfiles.map(profile => {
								const isActive = profile.id === activeId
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
										arrow
										onPress={() =>
											openProfileEditorSheet(storage, pluginId, profile.id)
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
								subLabel="Checks validity with rate-limit protection and refreshes avatars"
								disabled={checkProgress !== null}
								onPress={handleBulkVerify}
							/>
						)}
					</TableRowGroup>

					<TableRowGroup title="TRIGGERS">
						<TableSwitchRow
							icon={<TableRowAssetIcon name="GroupIcon" />}
							label="YouBar Shortcut"
							subLabel="Tap to open KuroSwitch • Long-press to Quick Flip to last profile"
							value={config.youBarShortcut}
							onValueChange={value => {
								void setConfigFlag(storage, pluginId, 'youBarShortcut', value)
								refreshYouBar()
							}}
						/>
						<TableSwitchRow
							icon={<TableRowAssetIcon name="ArrowsUpDownIcon" />}
							label="Hold Profile Tab for KuroSwitch"
							subLabel="Long-pressing the bottom You tab opens KuroSwitch"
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
							label="Prefer @username"
							subLabel="Show @username instead of global display name in lists"
							value={config.preferUsername}
							onValueChange={value => {
								void setConfigFlag(storage, pluginId, 'preferUsername', value)
							}}
						/>
					</TableRowGroup>

					<TableRowGroup title="SECURITY & VAULT">
						<TableSwitchRow
							icon={<TableRowAssetIcon name="RetryIcon" />}
							label="Clean Reload on Switch"
							subLabel="Reloads the app after switching to clear in-memory caches and UI state"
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
							label="Remember Last Profile"
							subLabel="Saves the previous profile ID locally for YouBar Quick Flip"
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
							label="Isolate Active Notifications"
							subLabel="Filters out in-app notifications from non-active accounts"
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
							label="Local Disk Mirror"
							subLabel="Mirrors profiles to plugin storage to survive settings resets"
							value={config.diskMirror}
							onValueChange={value => {
								void setConfigFlag(storage, pluginId, 'diskMirror', value)
							}}
						/>
						<TableSwitchRow
							icon={<TableRowAssetIcon name="WarningIcon" />}
							label="Confirm Profile Removal"
							subLabel="Prompt before deleting a profile from KuroSwitch"
							value={config.confirmRemoval}
							onValueChange={value => {
								void setConfigFlag(storage, pluginId, 'confirmRemoval', value)
							}}
						/>
						<TableSwitchRow
							icon={<TableRowAssetIcon name="ShieldUserIcon" />}
							label="Allow Raw Token Access"
							subLabel="Enables copying raw tokens and unencrypted JSON export"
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

					<TableRowGroup title="PORTABILITY & SESSION">
						<TableRow
							icon={<TableRowAssetIcon name="CopyIcon" />}
							label="Encrypted Backup & Restore"
							subLabel="Export or restore password-encrypted backups via clipboard"
							arrow
							onPress={() => openBackupSheet(storage, pluginId, 'export')}
						/>
						<TableRow
							icon={<TableRowAssetIcon variant="danger" name="DoorExitIcon" />}
							label="Reset Active Session"
							subLabel="Drops the current local session while keeping saved tokens valid"
							variant="danger"
							arrow
							onPress={handleResetSession}
						/>
					</TableRowGroup>
				</Stack>
			</ScrollView>
		</Page>
	)
}
