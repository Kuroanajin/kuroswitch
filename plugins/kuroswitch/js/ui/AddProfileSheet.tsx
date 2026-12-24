import TableRowAssetIcon from '@valenced/components/TableRowAssetIcon'
import { ActionSheetActionCreators } from '@valenced/discord/actions'
import { Design } from '@valenced/discord/design'
import { Clipboard } from '@valenced/externals/react-native-clipboard'
import { useEffect, useRef, useState } from 'react'
import { ScrollView, View } from 'react-native'
import { getActiveUser } from '../core/gateway'
import {
	captureActiveProfile,
	readConfig,
	saveProfileByToken,
	startNativeAuthAutoCapture,
} from '../core/profiles'
import { confirmDialog, notify } from './feedback'
import { ProfileAvatar, SheetCloseButton, StatusBanner } from './ProfileBadge'
import type { JsonStorage } from '@valenced/json-storage'
import type { KuroSwitchConfig } from '../core/schema'

const {
	ActionSheet,
	BottomSheetTitleHeader,
	Button,
	Card,
	Stack,
	TableRow,
	TableRowGroup,
	Text,
	TextInput,
} = Design

const SHEET_KEY = 'kuroswitch-add-profile'

export type AddProfileStage = 'menu' | 'token'

interface AddProfileSheetProps {
	storage: JsonStorage<KuroSwitchConfig>
	pluginId: string
	initialStage?: AddProfileStage
	initialLabel?: string
	titleOverride?: string
	expectedProfileId?: string
	expectedUsername?: string
}

function AddProfileSheetContent({
	storage,
	pluginId,
	initialStage = 'menu',
	initialLabel = '',
	titleOverride,
	expectedProfileId,
	expectedUsername,
}: AddProfileSheetProps) {
	storage.use()

	const [stage, setStage] = useState<AddProfileStage>(initialStage)
	const [token, setToken] = useState('')
	const [label, setLabel] = useState(initialLabel)
	const [error, setError] = useState<string | null>(null)
	const [busy, setBusy] = useState(false)
	const unmountedRef = useRef(false)

	useEffect(() => {
		unmountedRef.current = false
		return () => {
			unmountedRef.current = true
		}
	}, [])

	useEffect(() => {
		setStage(initialStage)
		setLabel(initialLabel)
		setToken('')
		setError(null)
	}, [initialStage, initialLabel, expectedProfileId])

	const config = readConfig(storage)
	const activeUser = getActiveUser()
	const isActiveSaved = Boolean(
		activeUser?.id && config.profiles[activeUser.id]?.token,
	)

	const close = () => {
		setToken('')
		ActionSheetActionCreators.hideActionSheet(SHEET_KEY)
	}

	const handleCaptureActive = async () => {
		if (busy) return
		setBusy(true)
		setError(null)
		try {
			const res = await captureActiveProfile(storage, pluginId)
			if (unmountedRef.current) return
			if (res.success) {
				notify('KUROSWITCH_CAPTURED', res.message, 'success', 'CircleCheckIcon')
				close()
			} else {
				setError(res.message)
			}
		} catch {
			if (!unmountedRef.current) setError('Could not save active account.')
		} finally {
			if (!unmountedRef.current) setBusy(false)
		}
	}

	const handleSaveToken = async () => {
		if (busy) return
		setBusy(true)
		setError(null)
		try {
			const expectedUser =
				expectedProfileId && expectedUsername
					? { id: expectedProfileId, username: expectedUsername }
					: undefined
			const res = await saveProfileByToken(
				storage,
				pluginId,
				token,
				label,
				expectedUser,
			)
			if (unmountedRef.current) return
			if (res.success) {
				notify('KUROSWITCH_ADDED', res.message, 'success', 'CircleCheckIcon')
				close()
			} else {
				setError(res.message)
			}
		} catch {
			if (!unmountedRef.current) setError('Could not validate token.')
		} finally {
			if (!unmountedRef.current) setBusy(false)
		}
	}

	const handlePasteClipboard = async () => {
		try {
			const clip = await Clipboard.getString()
			if (unmountedRef.current) return
			if (clip?.trim()) {
				setToken(clip.trim())
				setError(null)
			} else {
				setError('Clipboard is empty.')
			}
		} catch {
			if (!unmountedRef.current) setError('Unable to read clipboard.')
		}
	}

	const handleSignInOrSignUp = () => {
		if (busy) return
		const backLabel = activeUser
			? `← Back to @${activeUser.username}`
			: '← Back'

		confirmDialog({
			key: 'kuroswitch-native-auth',
			title: 'Sign In / Sign Up',
			message: `Your current account is saved first, then Discord’s official Sign In / Register screen opens and saves the new account automatically.\n\nTap "${backLabel}" in the top-right corner any time if you change your mind.`,
			confirmLabel: 'Continue',
			onConfirm: async () => {
				if (!unmountedRef.current) {
					setBusy(true)
					setError(null)
					setToken('')
				}
				ActionSheetActionCreators.hideAllActionSheets()
				try {
					const res = await startNativeAuthAutoCapture(storage, pluginId)
					if (!res.success) {
						notify(
							'KUROSWITCH_CAPTURE_ABORT',
							res.message,
							'critical',
							'CircleXIcon',
						)
					}
				} finally {
					if (!unmountedRef.current) setBusy(false)
				}
			},
		})
	}

	const headerTitle =
		titleOverride ?? (stage === 'token' ? 'Use Token' : 'Add Account')
	const headerSubtitle =
		stage === 'menu' ? 'Sign in, create an account, or use a token' : undefined

	return (
		<ActionSheet
			header={
				<BottomSheetTitleHeader
					title={headerTitle}
					subtitle={headerSubtitle}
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
					{error ? <StatusBanner kind="error" message={error} /> : null}

					{stage === 'menu' && (
						<>
							{activeUser && (
								<Card
									variant="secondary"
									border="subtle"
									style={{ padding: 12 }}
								>
									<View
										style={{
											flexDirection: 'row',
											alignItems: 'center',
											gap: 12,
										}}
									>
										<ProfileAvatar
											id={activeUser.id}
											avatar={activeUser.avatar}
											discriminator={activeUser.discriminator}
											size={38}
											isActive
										/>
										<View style={{ flex: 1, minWidth: 0 }}>
											<Text
												variant="heading-sm/semibold"
												color="text-strong"
												numberOfLines={1}
											>
												{activeUser.globalName || activeUser.username}
											</Text>
											<Text
												variant="body-xs/medium"
												color="text-muted"
												numberOfLines={1}
											>
												{isActiveSaved
													? `@${activeUser.username} • Saved`
													: `@${activeUser.username} • Current session`}
											</Text>
										</View>
										<View style={{ flexShrink: 0 }}>
											<Button
												size="sm"
												variant={isActiveSaved ? 'secondary' : 'primary'}
												text={
													busy ? 'Saving...' : isActiveSaved ? 'Update' : 'Save'
												}
												loading={busy}
												disabled={busy}
												onPress={handleCaptureActive}
											/>
										</View>
									</View>
								</Card>
							)}

							<TableRowGroup title="ADD ACCOUNT">
								<TableRow
									icon={<TableRowAssetIcon name="UserPlusIcon" />}
									label="Sign In / Sign Up"
									subLabel="Sign in or register via Discord and save automatically"
									disabled={busy}
									arrow
									onPress={handleSignInOrSignUp}
								/>
								<TableRow
									icon={<TableRowAssetIcon name="ShieldUserIcon" />}
									label="Use Token"
									subLabel="Add a Discord user token directly"
									arrow
									onPress={() => {
										setError(null)
										setStage('token')
									}}
								/>
							</TableRowGroup>
						</>
					)}

					{stage === 'token' && (
						<>
							<Stack spacing={12}>
								<TextInput
									label="Discord Token"
									value={token}
									onChange={setToken}
									placeholder="Paste user token..."
									secureTextEntry
									editable={!busy}
								/>
								<Button
									size="sm"
									variant="secondary"
									text="Paste from Clipboard"
									disabled={busy}
									onPress={handlePasteClipboard}
								/>
								<TextInput
									label="Tag (Optional)"
									value={label}
									onChange={setLabel}
									placeholder="e.g. Main, Alt, Gaming"
									editable={!busy}
								/>
							</Stack>

							<View style={{ flexDirection: 'row', gap: 10 }}>
								{initialStage === 'menu' && (
									<Button
										variant="secondary"
										text="Back"
										style={{ flex: 1 }}
										disabled={busy}
										onPress={() => {
											setError(null)
											setToken('')
											setStage('menu')
										}}
									/>
								)}
								<Button
									variant="primary"
									text={busy ? 'Checking...' : 'Save Account'}
									style={{ flex: 2 }}
									loading={busy}
									disabled={busy || !token.trim()}
									onPress={handleSaveToken}
								/>
							</View>
						</>
					)}
				</Stack>
			</ScrollView>
		</ActionSheet>
	)
}

export function openAddProfileSheet(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
	options?: Omit<AddProfileSheetProps, 'storage' | 'pluginId'>,
): void {
	ActionSheetActionCreators.openLazy(
		Promise.resolve({ default: AddProfileSheetContent }),
		SHEET_KEY,
		{ storage, pluginId, ...options },
		'stack',
	)
}
