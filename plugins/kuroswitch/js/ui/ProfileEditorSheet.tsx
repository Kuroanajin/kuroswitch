import TableRowAssetIcon from '@valenced/components/TableRowAssetIcon'
import { ActionSheetActionCreators } from '@valenced/discord/actions'
import { Design } from '@valenced/discord/design'
import { Clipboard } from '@valenced/externals/react-native-clipboard'
import { useRef, useState } from 'react'
import { ScrollView, View } from 'react-native'
import { getActiveUser } from '../core/gateway'
import {
	activateProfile,
	deleteProfile,
	formatProfileName,
	listProfiles,
	readConfig,
	reorderProfile,
	setProfileLabel,
	verifySingleProfile,
} from '../core/profiles'
import { useDiscordStores } from '../hooks/useDiscordStores'
import { openAddProfileSheet } from './AddProfileSheet'
import { confirmDialog, notify } from './feedback'
import {
	describeProfile,
	ProfileAvatar,
	SheetCloseButton,
} from './ProfileBadge'
import type { JsonStorage } from '@valenced/json-storage'
import type { KuroSwitchConfig, Profile } from '../core/schema'

const {
	ActionSheet,
	BottomSheetTitleHeader,
	Button,
	Stack,
	TableRow,
	TableRowGroup,
	TextInput,
} = Design

const SHEET_KEY = 'kuroswitch-profile-editor'

interface ProfileEditorSheetProps {
	storage: JsonStorage<KuroSwitchConfig>
	pluginId: string
	profileId: string
}

function ProfileEditorSheetContent({
	storage,
	pluginId,
	profileId,
}: ProfileEditorSheetProps) {
	storage.use()
	useDiscordStores()

	const config = readConfig(storage)
	const profiles = listProfiles(storage)
	const liveProfile = profiles.find(p => p.id === profileId)
	const lastSnapshot = useRef<Profile | undefined>(liveProfile)
	if (liveProfile) lastSnapshot.current = liveProfile
	const profile = liveProfile ?? lastSnapshot.current

	const profileIndex = profiles.findIndex(p => p.id === profileId)
	const activeId = getActiveUser()?.id
	const isActive = profile?.id === activeId

	const [editingLabel, setEditingLabel] = useState(false)
	const [labelDraft, setLabelDraft] = useState(profile?.label ?? '')
	const [busyTask, setBusyTask] = useState<string | null>(null)

	const close = () => {
		ActionSheetActionCreators.hideActionSheet(SHEET_KEY)
	}

	if (!profile) {
		return <ActionSheet />
	}

	const title = formatProfileName(profile, config.preferUsername)
	const canMoveUp = profileIndex > 0
	const canMoveDown = profileIndex >= 0 && profileIndex < profiles.length - 1

	const handleSwitch = async () => {
		if (isActive) return
		setBusyTask('switch')
		const ok = await activateProfile(storage, profile)
		setBusyTask(null)
		if (ok) {
			ActionSheetActionCreators.hideAllActionSheets()
		} else {
			notify(
				'KUROSWITCH_SWITCH_ERR',
				`Could not switch to @${profile.username}.`,
				'critical',
				'CircleXIcon',
			)
		}
	}

	const handleSaveLabel = async () => {
		setBusyTask('label')
		await setProfileLabel(storage, pluginId, profile.id, labelDraft)
		setBusyTask(null)
		setEditingLabel(false)
		notify(
			'KUROSWITCH_LABEL',
			labelDraft.trim() ? 'Profile tag saved.' : 'Profile tag cleared.',
			'success',
			'CircleCheckIcon',
		)
	}

	const handleReorder = async (direction: 'up' | 'down' | 'top') => {
		setBusyTask(`move-${direction}`)
		const moved = await reorderProfile(storage, pluginId, profile.id, direction)
		setBusyTask(null)
		if (moved) {
			notify(
				'KUROSWITCH_REORDER',
				'Profile order updated.',
				'default',
				'ArrowsUpDownIcon',
			)
		}
	}

	const handleVerify = async () => {
		setBusyTask('verify')
		const res = await verifySingleProfile(storage, pluginId, profile.id)
		setBusyTask(null)
		notify(
			'KUROSWITCH_VERIFY',
			res.message,
			res.status === 'valid' ? 'success' : 'critical',
			res.status === 'valid' ? 'CircleCheckIcon' : 'CircleXIcon',
		)
	}

	const handleCopyToken = () => {
		if (!config.allowRawTokenAccess || !profile.token) return
		try {
			Clipboard.setString(profile.token)
			notify(
				'KUROSWITCH_TOKEN_COPIED',
				`Copied raw token for @${profile.username}. Keep it secret!`,
				'default',
				'CopyIcon',
			)
		} catch {
			notify('KUROSWITCH_COPY_ERR', 'Clipboard access failed.', 'critical')
		}
	}

	const executeRemoval = async () => {
		await deleteProfile(storage, pluginId, profile.id)
		notify(
			'KUROSWITCH_REMOVED',
			`Removed @${profile.username}.`,
			'default',
			'TrashIcon',
		)
		close()
	}

	const handleRemove = () => {
		if (!config.confirmRemoval) {
			void executeRemoval()
			return
		}
		confirmDialog({
			key: `kuroswitch-remove-${profile.id}`,
			title: 'Remove Profile',
			message: `Remove @${profile.username} from KuroSwitch?`,
			confirmLabel: 'Remove',
			destructive: true,
			onConfirm: executeRemoval,
		})
	}

	return (
		<ActionSheet
			header={
				<BottomSheetTitleHeader
					leading={
						<ProfileAvatar
							id={profile.id}
							avatar={profile.avatar}
							discriminator={profile.discriminator}
							size={30}
							isActive={isActive}
							health={profile.health}
						/>
					}
					title={title}
					subtitle={describeProfile(profile, isActive)}
					trailing={<SheetCloseButton onPress={close} />}
				/>
			}
		>
			<ScrollView
				style={{ maxHeight: 540 }}
				contentContainerStyle={{ padding: 16, paddingBottom: 28 }}
				keyboardShouldPersistTaps="handled"
			>
				<Stack spacing={16}>
					{!isActive && (
						<Button
							variant="primary"
							text={
								busyTask === 'switch'
									? 'Switching...'
									: `Switch to @${profile.username}`
							}
							loading={busyTask === 'switch'}
							disabled={busyTask !== null}
							onPress={handleSwitch}
						/>
					)}

					<TableRowGroup title="ORGANIZATION">
						{editingLabel ? (
							<View style={{ padding: 12, gap: 10 }}>
								<TextInput
									label="Custom Tag"
									value={labelDraft}
									onChange={setLabelDraft}
									placeholder="e.g. Main, Gaming, Dev"
									editable={busyTask === null}
								/>
								<View style={{ flexDirection: 'row', gap: 8 }}>
									<Button
										size="sm"
										variant="secondary"
										text="Cancel"
										style={{ flex: 1 }}
										onPress={() => {
											setLabelDraft(profile.label ?? '')
											setEditingLabel(false)
										}}
									/>
									<Button
										size="sm"
										variant="primary"
										text="Save Tag"
										style={{ flex: 2 }}
										loading={busyTask === 'label'}
										onPress={handleSaveLabel}
									/>
								</View>
							</View>
						) : (
							<TableRow
								icon={<TableRowAssetIcon name="PencilIcon" />}
								label={
									profile.label ? `Tag: ${profile.label}` : 'Add Custom Tag'
								}
								subLabel="Label this profile for fast recognition"
								arrow
								onPress={() => {
									setLabelDraft(profile.label ?? '')
									setEditingLabel(true)
								}}
							/>
						)}

						{canMoveUp && (
							<TableRow
								icon={<TableRowAssetIcon name="ArrowLargeUpIcon" />}
								label="Move Up"
								disabled={busyTask !== null}
								onPress={() => handleReorder('up')}
							/>
						)}
						{canMoveUp && profileIndex > 1 && (
							<TableRow
								icon={<TableRowAssetIcon name="ArrowsUpDownIcon" />}
								label="Pin to Top"
								disabled={busyTask !== null}
								onPress={() => handleReorder('top')}
							/>
						)}
						{canMoveDown && (
							<TableRow
								icon={<TableRowAssetIcon name="ArrowLargeDownIcon" />}
								label="Move Down"
								disabled={busyTask !== null}
								onPress={() => handleReorder('down')}
							/>
						)}
					</TableRowGroup>

					<TableRowGroup title="CREDENTIALS">
						<TableRow
							icon={<TableRowAssetIcon name="RetryIcon" />}
							label={
								busyTask === 'verify'
									? 'Checking Token...'
									: 'Check Token Health'
							}
							subLabel="Verifies session validity and refreshes username & avatar"
							disabled={busyTask !== null}
							onPress={handleVerify}
						/>
						<TableRow
							icon={<TableRowAssetIcon name="ShieldUserIcon" />}
							label="Replace Token"
							subLabel="Update an expired token without losing tag or order"
							arrow
							disabled={busyTask !== null}
							onPress={() =>
								openAddProfileSheet(storage, pluginId, {
									initialStage: 'token',
									initialLabel: profile.label ?? '',
									titleOverride: `Refresh @${profile.username}`,
								})
							}
						/>
						{config.allowRawTokenAccess && (
							<TableRow
								icon={<TableRowAssetIcon name="CopyIcon" />}
								label="Copy Raw Token"
								subLabel="Copies the secret token directly to clipboard"
								disabled={busyTask !== null}
								onPress={handleCopyToken}
							/>
						)}
					</TableRowGroup>

					<TableRowGroup>
						<TableRow
							icon={<TableRowAssetIcon variant="danger" name="TrashIcon" />}
							label="Remove Profile"
							subLabel="Deletes credentials from KuroSwitch and disk mirror"
							variant="danger"
							disabled={busyTask !== null}
							onPress={handleRemove}
						/>
					</TableRowGroup>
				</Stack>
			</ScrollView>
		</ActionSheet>
	)
}

export function openProfileEditorSheet(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
	profileId: string,
): void {
	ActionSheetActionCreators.openLazy(
		Promise.resolve({ default: ProfileEditorSheetContent }),
		SHEET_KEY,
		{ storage, pluginId, profileId },
		'stack',
	)
}
