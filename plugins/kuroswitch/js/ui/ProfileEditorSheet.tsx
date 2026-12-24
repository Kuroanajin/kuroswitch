import TableRowAssetIcon from '@valenced/components/TableRowAssetIcon'
import { ActionSheetActionCreators } from '@valenced/discord/actions'
import { Design } from '@valenced/discord/design'
import { Clipboard } from '@valenced/externals/react-native-clipboard'
import { useEffect, useRef, useState } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import { getActiveUser } from '../core/gateway'
import {
	formatProfileName,
	listProfiles,
	readConfig,
	reorderProfile,
	setProfileMeta,
	startNativeAuthAutoCapture,
	verifySingleProfile,
} from '../core/profiles'
import { TAG_COLOR_KEYS, TAG_COLORS } from '../core/schema'
import { useDiscordStores } from '../hooks/useDiscordStores'
import { openAddProfileSheet } from './AddProfileSheet'
import { confirmDialog, copySecretToClipboard, notify } from './feedback'
import { requirePinUnlocked } from './PinSheet'
import {
	describeProfile,
	ProfileAvatar,
	SheetCloseButton,
	StatusBanner,
} from './ProfileBadge'
import { confirmRemoveProfile, runSwitchFlow } from './switchFlow'
import type { JsonStorage } from '@valenced/json-storage'
import type { KuroSwitchConfig, Profile, TagColorKey } from '../core/schema'

const {
	ActionSheet,
	BottomSheetTitleHeader,
	Button,
	Stack,
	TableRow,
	TableRowGroup,
	Text,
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
	const manualProfiles = listProfiles(storage, false)
	const liveProfile = manualProfiles.find(p => p.id === profileId)
	const lastSnapshot = useRef<Profile | undefined>(liveProfile)
	if (liveProfile) {
		lastSnapshot.current = liveProfile
	} else if (lastSnapshot.current?.id !== profileId) {
		lastSnapshot.current = undefined
	}
	const profile = liveProfile ?? lastSnapshot.current

	const profileIndex = manualProfiles.findIndex(p => p.id === profileId)
	const activeUser = getActiveUser()
	const activeId = activeUser?.id
	const isActive = profile?.id === activeId

	const [editingMeta, setEditingMeta] = useState(false)
	const [labelDraft, setLabelDraft] = useState(profile?.label ?? '')
	const [colorDraft, setColorDraft] = useState<TagColorKey>(
		profile?.labelColor ?? 'slate',
	)
	const [memoDraft, setMemoDraft] = useState(profile?.memo ?? '')
	const [busyTask, setBusyTask] = useState<string | null>(null)
	const [verifyFeedback, setVerifyFeedback] = useState<{
		kind: 'success' | 'error'
		message: string
	} | null>(null)

	const unmountedRef = useRef(false)
	useEffect(() => {
		unmountedRef.current = false
		return () => {
			unmountedRef.current = true
		}
	}, [])

	// Reset local draft & status state if the sheet instance is reused for a different profileId.
	const prevProfileIdRef = useRef(profileId)
	useEffect(() => {
		if (prevProfileIdRef.current !== profileId) {
			prevProfileIdRef.current = profileId
			setEditingMeta(false)
			setVerifyFeedback(null)
			setBusyTask(null)
			setLabelDraft(liveProfile?.label ?? '')
			setColorDraft(liveProfile?.labelColor ?? 'slate')
			setMemoDraft(liveProfile?.memo ?? '')
		}
	}, [profileId, liveProfile])

	const close = () => {
		ActionSheetActionCreators.hideActionSheet(SHEET_KEY)
	}

	if (!profile) {
		return <ActionSheet />
	}

	const title = formatProfileName(profile, config.preferUsername)
	const canMoveUp = profileIndex > 0
	const canMoveDown =
		profileIndex >= 0 && profileIndex < manualProfiles.length - 1

	const handleSwitch = () => {
		if (isActive || busyTask !== null) return
		runSwitchFlow({
			storage,
			pluginId,
			target: profile,
			onBusyChange: busy => {
				if (!unmountedRef.current) {
					setBusyTask(busy ? 'switch' : null)
				}
			},
		})
	}

	const handleSaveMeta = async () => {
		if (busyTask !== null) return
		setBusyTask('meta')
		try {
			await setProfileMeta(storage, pluginId, profile.id, {
				label: labelDraft,
				labelColor: colorDraft,
				memo: memoDraft,
			})
			if (!unmountedRef.current) setEditingMeta(false)
			notify(
				'KUROSWITCH_META',
				'Profile tag and note updated.',
				'success',
				'CircleCheckIcon',
			)
		} finally {
			if (!unmountedRef.current) setBusyTask(null)
		}
	}

	const handleReorder = async (direction: 'up' | 'down' | 'top') => {
		if (busyTask !== null) return
		setBusyTask(`move-${direction}`)
		try {
			const moved = await reorderProfile(
				storage,
				pluginId,
				profile.id,
				direction,
			)
			if (moved) {
				notify(
					'KUROSWITCH_REORDER',
					'Profile order updated.',
					'default',
					'ArrowsUpDownIcon',
				)
			}
		} finally {
			if (!unmountedRef.current) setBusyTask(null)
		}
	}

	const handleVerify = async () => {
		if (busyTask !== null) return
		setBusyTask('verify')
		setVerifyFeedback(null)
		try {
			const res = await verifySingleProfile(storage, pluginId, profile.id)
			const ok = res.status === 'valid'
			if (!unmountedRef.current) {
				setVerifyFeedback({
					kind: ok ? 'success' : 'error',
					message: res.message,
				})
			}
			notify(
				'KUROSWITCH_VERIFY',
				res.message,
				ok ? 'success' : 'critical',
				ok ? 'CircleCheckIcon' : 'CircleXIcon',
			)
		} catch {
			const message = 'Token check failed. Try again.'
			if (!unmountedRef.current) {
				setVerifyFeedback({ kind: 'error', message })
			}
			notify('KUROSWITCH_VERIFY', message, 'critical', 'CircleXIcon')
		} finally {
			if (!unmountedRef.current) setBusyTask(null)
		}
	}

	const handleSignInRefresh = () => {
		if (busyTask !== null) return
		const backLabel = activeUser
			? `← Back to @${activeUser.username}`
			: '← Back'

		confirmDialog({
			key: `kuroswitch-signin-refresh-${profile.id}`,
			title: `Refresh @${profile.username}`,
			message: `Your current session is saved first, then Discord's login screen opens. Sign back into @${profile.username} to refresh its token while keeping its tag, note, and order.\n\nTap "${backLabel}" in the top-right corner any time to cancel.`,
			confirmLabel: 'Continue',
			onConfirm: async () => {
				if (!unmountedRef.current) setBusyTask('refresh-signin')
				ActionSheetActionCreators.hideAllActionSheets()
				try {
					const res = await startNativeAuthAutoCapture(storage, pluginId)
					if (!res.success) {
						notify(
							'KUROSWITCH_REFRESH_SIGNIN_ERR',
							res.message,
							'critical',
							'CircleXIcon',
						)
					}
				} finally {
					if (!unmountedRef.current) setBusyTask(null)
				}
			},
		})
	}

	const handleCopyUserId = () => {
		try {
			Clipboard.setString(profile.id)
			notify(
				'KUROSWITCH_ID_COPIED',
				`Copied user ID for @${profile.username}.`,
				'default',
				'CopyIcon',
			)
		} catch {
			notify('KUROSWITCH_COPY_ERR', 'Clipboard access failed.', 'critical')
		}
	}

	const handleCopyToken = () => {
		if (!config.allowRawTokenAccess || !profile.token) return
		requirePinUnlocked(
			storage,
			() => {
				try {
					copySecretToClipboard(
						profile.token,
						config.autoClearClipboard,
						30_000,
					)
					notify(
						'KUROSWITCH_TOKEN_COPIED',
						config.autoClearClipboard
							? `Copied raw token for @${profile.username} (clears in 30s).`
							: `Copied raw token for @${profile.username}. Keep it secret!`,
						'default',
						'CopyIcon',
					)
				} catch {
					notify('KUROSWITCH_COPY_ERR', 'Clipboard access failed.', 'critical')
				}
			},
			'Enter PIN to copy raw token',
		)
	}

	const handleRemove = () => {
		confirmRemoveProfile(storage, pluginId, profile, close)
	}

	const signInRefreshRow = (
		<TableRow
			icon={<TableRowAssetIcon name="UserPlusIcon" />}
			label="Sign In to Refresh"
			subLabel={
				profile.health === 'invalid'
					? 'Re-authenticate via Discord to fix expired token'
					: 'Re-sign in via Discord while keeping tag & note'
			}
			arrow
			disabled={busyTask !== null}
			onPress={handleSignInRefresh}
		/>
	)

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
				style={{ maxHeight: 560 }}
				contentContainerStyle={{ padding: 16, paddingBottom: 36 }}
				keyboardShouldPersistTaps="handled"
			>
				<Stack spacing={16}>
					{verifyFeedback ? (
						<StatusBanner
							kind={verifyFeedback.kind}
							message={verifyFeedback.message}
						/>
					) : null}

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
						{editingMeta ? (
							<View style={{ padding: 12, gap: 12 }}>
								<TextInput
									label="Custom Tag"
									value={labelDraft}
									onChange={setLabelDraft}
									placeholder="e.g. Main, Gaming, Dev"
									editable={busyTask === null}
								/>

								<View style={{ gap: 6 }}>
									<Text variant="body-xs/semibold" color="text-muted">
										Tag Color
									</Text>
									<View
										style={{
											flexDirection: 'row',
											alignItems: 'center',
											flexWrap: 'wrap',
											gap: 10,
										}}
									>
										{TAG_COLOR_KEYS.map(key => {
											const selected = colorDraft === key
											return (
												<Pressable
													key={key}
													accessibilityRole="button"
													accessibilityLabel={`Tag color ${key}`}
													accessibilityState={{ selected }}
													onPress={() => setColorDraft(key)}
													style={{
														width: 28,
														height: 28,
														borderRadius: 14,
														backgroundColor: TAG_COLORS[key],
														borderWidth: selected ? 2.5 : 1,
														borderColor: selected
															? '#FFFFFF'
															: 'rgba(255, 255, 255, 0.16)',
													}}
												/>
											)
										})}
									</View>
								</View>

								<TextInput
									label="Private Note (Optional)"
									value={memoDraft}
									onChange={setMemoDraft}
									placeholder="Stored locally & in encrypted backups..."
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
											setColorDraft(profile.labelColor ?? 'slate')
											setMemoDraft(profile.memo ?? '')
											setEditingMeta(false)
										}}
									/>
									<Button
										size="sm"
										variant="primary"
										text="Save"
										style={{ flex: 2 }}
										loading={busyTask === 'meta'}
										onPress={handleSaveMeta}
									/>
								</View>
							</View>
						) : (
							<TableRow
								icon={<TableRowAssetIcon name="PencilIcon" />}
								label={
									profile.label ? `Tag: ${profile.label}` : 'Tag & Private Note'
								}
								subLabel={
									profile.memo
										? profile.memo
										: 'Set a colored tag or private note'
								}
								arrow
								onPress={() => {
									setLabelDraft(profile.label ?? '')
									setColorDraft(profile.labelColor ?? 'slate')
									setMemoDraft(profile.memo ?? '')
									setEditingMeta(true)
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
						{profile.health === 'invalid' && signInRefreshRow}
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
						{profile.health !== 'invalid' && signInRefreshRow}
						<TableRow
							icon={<TableRowAssetIcon name="ShieldUserIcon" />}
							label="Replace Token"
							subLabel="Paste a new token without losing tag, note, or order"
							arrow
							disabled={busyTask !== null}
							onPress={() =>
								openAddProfileSheet(storage, pluginId, {
									initialStage: 'token',
									initialLabel: profile.label ?? '',
									titleOverride: `Refresh @${profile.username}`,
									expectedProfileId: profile.id,
									expectedUsername: profile.username,
								})
							}
						/>
						<TableRow
							icon={<TableRowAssetIcon name="CopyIcon" />}
							label="Copy User ID"
							subLabel={profile.id}
							disabled={busyTask !== null}
							onPress={handleCopyUserId}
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
