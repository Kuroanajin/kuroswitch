import { getAssetIdByName } from '@valenced/assets'
import SearchInput from '@valenced/components/SearchInput'
import { ActionSheetActionCreators } from '@valenced/discord/actions'
import { Design } from '@valenced/discord/design'
import { useEffect, useMemo, useState } from 'react'
import { ScrollView, View } from 'react-native'
import { getActiveUser } from '../core/gateway'
import {
	captureActiveProfile,
	deleteProfile,
	formatProfileName,
	listProfiles,
	readConfig,
	setConfigFlag,
} from '../core/profiles'
import { useDiscordStores } from '../hooks/useDiscordStores'
import { openAddProfileSheet } from './AddProfileSheet'
import { confirmDialog, notify } from './feedback'
import {
	describeProfile,
	ProfileAvatar,
	ProfileHeadline,
	SheetCloseButton,
	SortModeBar,
} from './ProfileBadge'
import { openProfileEditorSheet } from './ProfileEditorSheet'
import { runSwitchFlow } from './switchFlow'
import type { JsonStorage } from '@valenced/json-storage'
import type { KuroSwitchConfig, Profile } from '../core/schema'

const {
	ActionSheet,
	BottomSheetTitleHeader,
	Button,
	IconButton,
	Stack,
	TableRow,
	TableRowGroup,
	Text,
} = Design

const SHEET_KEY = 'kuroswitch-quick-switcher'

interface SwitcherSheetProps {
	storage: JsonStorage<KuroSwitchConfig>
	pluginId: string
}

function SwitcherSheetContent({ storage, pluginId }: SwitcherSheetProps) {
	storage.use()
	useDiscordStores()

	useEffect(() => {
		if (!storage.loaded) {
			void storage.get()
		}
	}, [storage])

	const [switchingId, setSwitchingId] = useState<string | null>(null)
	const [capturing, setCapturing] = useState(false)
	const [query, setQuery] = useState('')

	const config = readConfig(storage)
	const activeUser = getActiveUser()
	const activeId = activeUser?.id
	const profiles = listProfiles(storage)

	const isActiveSaved = Boolean(activeId && config.profiles[activeId]?.token)

	const visibleProfiles = useMemo(() => {
		const term = query.trim().toLowerCase()
		if (!term) return profiles
		return profiles.filter(
			p =>
				p.username.toLowerCase().includes(term) ||
				p.displayName.toLowerCase().includes(term) ||
				(p.label?.toLowerCase().includes(term) ?? false) ||
				(p.memo?.toLowerCase().includes(term) ?? false),
		)
	}, [profiles, query])

	const close = () => {
		ActionSheetActionCreators.hideActionSheet(SHEET_KEY)
	}

	const handleSelect = (profile: Profile) => {
		if (profile.id === activeId || switchingId) return
		runSwitchFlow({
			storage,
			pluginId,
			target: profile,
			onBusyChange: busy => setSwitchingId(busy ? profile.id : null),
		})
	}

	const handleCapture = async () => {
		if (capturing) return
		setCapturing(true)
		try {
			const res = await captureActiveProfile(storage, pluginId)
			notify(
				'KUROSWITCH_CAPTURE',
				res.message,
				res.success ? 'success' : 'critical',
				res.success ? 'CircleCheckIcon' : 'CircleXIcon',
			)
		} finally {
			setCapturing(false)
		}
	}

	const handleRemove = (profile: Profile) => {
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

	const editIcon =
		getAssetIdByName('PencilIcon') ?? getAssetIdByName('MoreHorizontalIcon')
	const trashIcon = getAssetIdByName('TrashIcon')
	const subtitle =
		profiles.length >= 2 && config.youBarShortcut && config.rememberLastProfile
			? 'Tap to switch • Hold YouBar icon to Quick Flip'
			: activeUser
				? `Active: @${activeUser.username}`
				: 'Choose a profile'

	return (
		<ActionSheet
			header={
				<BottomSheetTitleHeader
					title="KuroSwitch"
					subtitle={subtitle}
					trailing={<SheetCloseButton onPress={close} />}
				/>
			}
		>
			<ScrollView
				style={{ maxHeight: 540 }}
				contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
				keyboardShouldPersistTaps="handled"
			>
				<Stack spacing={14}>
					{profiles.length >= 4 && (
						<SearchInput
							value={query}
							onChange={setQuery}
							placeholder="Filter by username, tag, or note..."
							size="md"
							isClearable
							onClear={() => setQuery('')}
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

					<TableRowGroup title={`PROFILES (${visibleProfiles.length})`}>
						{visibleProfiles.length === 0 ? (
							<TableRow
								label={
									profiles.length === 0
										? 'No Profiles Yet'
										: 'No Matching Profiles'
								}
								subLabel={
									profiles.length === 0
										? 'Capture your current session or add another profile below.'
										: 'Adjust your search query.'
								}
							/>
						) : (
							visibleProfiles.map(profile => {
								const isActive = profile.id === activeId
								const isBusy = switchingId === profile.id
								const display = formatProfileName(
									profile,
									config.preferUsername,
								)

								return (
									<TableRow
										key={profile.id}
										icon={
											<ProfileAvatar
												id={profile.id}
												avatar={profile.avatar}
												discriminator={profile.discriminator}
												size={40}
												isActive={isActive}
												health={profile.health}
											/>
										}
										label={
											<ProfileHeadline title={display} profile={profile} />
										}
										subLabel={describeProfile(profile, isActive)}
										onPress={
											isActive || switchingId !== null
												? undefined
												: () => handleSelect(profile)
										}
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
															onPress={() => handleRemove(profile)}
														/>
													) : (
														<Button
															size="sm"
															variant="destructive"
															text="Remove"
															onPress={() => handleRemove(profile)}
														/>
													)}
												</View>
											)
										}
									/>
								)
							})
						)}
					</TableRowGroup>

					<View style={{ flexDirection: 'row', gap: 10 }}>
						{!isActiveSaved && activeUser && (
							<Button
								variant="secondary"
								text={capturing ? 'Saving...' : 'Save Current'}
								style={{ flex: 1 }}
								loading={capturing}
								disabled={capturing || switchingId !== null}
								onPress={handleCapture}
							/>
						)}
						<Button
							variant="primary"
							text="Add Account"
							style={{ flex: 1 }}
							disabled={switchingId !== null}
							onPress={() => openAddProfileSheet(storage, pluginId)}
						/>
					</View>
				</Stack>
			</ScrollView>
		</ActionSheet>
	)
}

export function openSwitcherSheet(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
): void {
	ActionSheetActionCreators.openLazy(
		Promise.resolve({ default: SwitcherSheetContent }),
		SHEET_KEY,
		{ storage, pluginId },
	)
}
