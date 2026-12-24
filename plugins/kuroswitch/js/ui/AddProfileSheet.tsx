import TableRowAssetIcon from '@valenced/components/TableRowAssetIcon'
import { ActionSheetActionCreators } from '@valenced/discord/actions'
import { Design } from '@valenced/discord/design'
import { Clipboard } from '@valenced/externals/react-native-clipboard'
import { useState } from 'react'
import { ScrollView, View } from 'react-native'
import { getActiveUser, requestSmsMfa } from '../core/gateway'
import {
	captureActiveProfile,
	completeMfaAndSaveProfile,
	saveProfileByToken,
	signInAndSaveProfile,
	startNativeAuthAutoCapture,
} from '../core/profiles'
import { confirmDialog, notify } from './feedback'
import { SheetCloseButton, StatusBanner } from './ProfileBadge'
import type { JsonStorage } from '@valenced/json-storage'
import type { KuroSwitchConfig, MfaChallenge, MfaChannel } from '../core/schema'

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

const SHEET_KEY = 'kuroswitch-add-profile'

export type AddProfileStage = 'menu' | 'password' | 'mfa' | 'token'

interface AddProfileSheetProps {
	storage: JsonStorage<KuroSwitchConfig>
	pluginId: string
	initialStage?: AddProfileStage
	initialLabel?: string
	titleOverride?: string
}

function AddProfileSheetContent({
	storage,
	pluginId,
	initialStage = 'menu',
	initialLabel = '',
	titleOverride,
}: AddProfileSheetProps) {
	const [stage, setStage] = useState<AddProfileStage>(initialStage)
	const [login, setLogin] = useState('')
	const [password, setPassword] = useState('')
	const [token, setToken] = useState('')
	const [label, setLabel] = useState(initialLabel)
	const [challenge, setChallenge] = useState<MfaChallenge | null>(null)
	const [mfaChannel, setMfaChannel] = useState<MfaChannel>('totp')
	const [mfaCode, setMfaCode] = useState('')
	const [error, setError] = useState<string | null>(null)
	const [notice, setNotice] = useState<string | null>(null)
	const [busy, setBusy] = useState(false)

	const activeUser = getActiveUser()

	const close = () => {
		ActionSheetActionCreators.hideActionSheet(SHEET_KEY)
	}

	const handleCaptureActive = async () => {
		setBusy(true)
		setError(null)
		const res = await captureActiveProfile(storage, pluginId)
		setBusy(false)
		if (res.success) {
			notify('KUROSWITCH_CAPTURED', res.message, 'success', 'CircleCheckIcon')
			close()
		} else {
			setError(res.message)
		}
	}

	const handlePasswordSignIn = async () => {
		setBusy(true)
		setError(null)
		setNotice(null)
		const outcome = await signInAndSaveProfile(
			storage,
			pluginId,
			login,
			password,
			label,
		)
		setBusy(false)

		if (outcome.status === 'success') {
			notify('KUROSWITCH_ADDED', outcome.message, 'success', 'CircleCheckIcon')
			close()
			return
		}

		if (outcome.status === 'mfa') {
			setChallenge(outcome.challenge)
			setMfaChannel(
				outcome.challenge.totp
					? 'totp'
					: outcome.challenge.sms
						? 'sms'
						: 'backup',
			)
			setMfaCode('')
			setStage('mfa')
			return
		}

		setError(outcome.message)
	}

	const handleRequestSms = async () => {
		if (!challenge) return
		setBusy(true)
		setError(null)
		setNotice(null)
		const res = await requestSmsMfa(challenge.ticket)
		setBusy(false)
		if (res.success) {
			setNotice(res.message)
		} else {
			setError(res.message)
		}
	}

	const handleVerifyMfa = async () => {
		if (!challenge) return
		setBusy(true)
		setError(null)
		const res = await completeMfaAndSaveProfile(
			storage,
			pluginId,
			mfaChannel,
			challenge.ticket,
			mfaCode,
			label,
		)
		setBusy(false)

		if (res.success) {
			notify('KUROSWITCH_ADDED', res.message, 'success', 'CircleCheckIcon')
			close()
		} else {
			setError(res.message)
		}
	}

	const handleSaveToken = async () => {
		setBusy(true)
		setError(null)
		const res = await saveProfileByToken(storage, pluginId, token, label)
		setBusy(false)

		if (res.success) {
			notify('KUROSWITCH_ADDED', res.message, 'success', 'CircleCheckIcon')
			close()
		} else {
			setError(res.message)
		}
	}

	const handlePasteClipboard = async () => {
		try {
			const clip = await Clipboard.getString()
			if (clip?.trim()) {
				setToken(clip.trim())
				setError(null)
			} else {
				setError('Clipboard is empty.')
			}
		} catch {
			setError('Unable to read clipboard.')
		}
	}

	const handleNativeSignUpOrLogin = () => {
		const returnHint = activeUser
			? `If you close and reopen Discord without finishing, KuroSwitch will automatically log you back into @${activeUser.username}.`
			: 'If you close and reopen Discord without finishing, KuroSwitch will restore your previous account automatically.'

		confirmDialog({
			key: 'kuroswitch-native-signup-add',
			title: 'Sign Up / Native Login + Auto-Add',
			message: `KuroSwitch will save your current account first, then open Discord’s official Register / Login screen and auto-add the new account when you finish.\n\n${returnHint}`,
			confirmLabel: 'Continue',
			onConfirm: async () => {
				setBusy(true)
				setError(null)
				ActionSheetActionCreators.hideAllActionSheets()
				const res = await startNativeAuthAutoCapture(storage, pluginId)
				setBusy(false)
				if (res.success) {
					notify(
						'KUROSWITCH_ARMED_CAPTURE',
						'Current account saved — finish Sign Up/Login or reopen Discord to return.',
						'default',
						'UserPlusIcon',
					)
				} else {
					notify(
						'KUROSWITCH_CAPTURE_ABORT',
						res.message,
						'critical',
						'CircleXIcon',
					)
				}
			},
		})
	}

	const headerTitle =
		titleOverride ??
		(stage === 'mfa'
			? 'Two-Factor Verification'
			: stage === 'password'
				? 'Sign In'
				: stage === 'token'
					? 'Add or Refresh Token'
					: 'Add Profile')

	return (
		<ActionSheet
			header={
				<BottomSheetTitleHeader
					title={headerTitle}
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
					{notice ? <StatusBanner kind="success" message={notice} /> : null}

					{stage === 'menu' && (
						<>
							<TableRowGroup title="ACTIVE SESSION">
								<TableRow
									icon={<TableRowAssetIcon name="UserCircleIcon" />}
									label="Capture / Refresh Active Session"
									subLabel={
										activeUser
											? `Store or update @${activeUser.username}'s current token`
											: 'Save the currently signed-in account'
									}
									disabled={busy}
									arrow
									onPress={handleCaptureActive}
								/>
							</TableRowGroup>

							<TableRowGroup title="ADD PROFILE">
								<TableRow
									icon={<TableRowAssetIcon name="PlusMediumIcon" />}
									label="Sign Up / Native Login + Auto-Add"
									subLabel="Opens Discord's official Register / Login screen and saves the new account automatically"
									disabled={busy}
									arrow
									onPress={handleNativeSignUpOrLogin}
								/>
								<TableRow
									icon={<TableRowAssetIcon name="UserPlusIcon" />}
									label="Email & Password"
									subLabel="Direct sign-in with 2FA support (Authenticator, SMS, Backup Codes)"
									arrow
									onPress={() => {
										setError(null)
										setNotice(null)
										setStage('password')
									}}
								/>
								<TableRow
									icon={<TableRowAssetIcon name="ShieldUserIcon" />}
									label="User or Bot Token"
									subLabel="Verify and store a raw token directly"
									arrow
									onPress={() => {
										setError(null)
										setNotice(null)
										setStage('token')
									}}
								/>
							</TableRowGroup>
						</>
					)}

					{stage === 'password' && (
						<>
							{error?.includes('CAPTCHA') ? (
								<Button
									size="sm"
									variant="secondary"
									text="Continue with Native Login + Auto-Add"
									disabled={busy}
									onPress={handleNativeSignUpOrLogin}
								/>
							) : null}

							<Stack spacing={12}>
								<TextInput
									label="Email or Phone"
									value={login}
									onChange={setLogin}
									placeholder="name@example.com"
									editable={!busy}
								/>
								<TextInput
									label="Password"
									value={password}
									onChange={setPassword}
									placeholder="••••••••••••"
									secureTextEntry
									editable={!busy}
								/>
								<TextInput
									label="Tag / Label (Optional)"
									value={label}
									onChange={setLabel}
									placeholder="e.g. Main, Gaming, Dev"
									editable={!busy}
								/>
							</Stack>

							<View style={{ flexDirection: 'row', gap: 10 }}>
								<Button
									variant="secondary"
									text="Back"
									style={{ flex: 1 }}
									disabled={busy}
									onPress={() => {
										setError(null)
										setStage('menu')
									}}
								/>
								<Button
									variant="primary"
									text={busy ? 'Signing in...' : 'Continue'}
									style={{ flex: 2 }}
									loading={busy}
									disabled={busy || !login.trim() || !password.trim()}
									onPress={handlePasswordSignIn}
								/>
							</View>
						</>
					)}

					{stage === 'mfa' && challenge && (
						<>
							<Text variant="body-sm/normal" color="text-muted">
								Select a 2FA method and enter your verification code.
							</Text>

							<View style={{ flexDirection: 'row', gap: 8 }}>
								{challenge.totp && (
									<Button
										size="sm"
										variant={mfaChannel === 'totp' ? 'primary' : 'secondary'}
										text="Authenticator"
										style={{ flex: 1 }}
										disabled={busy}
										onPress={() => {
											setMfaChannel('totp')
											setError(null)
										}}
									/>
								)}
								{challenge.sms && (
									<Button
										size="sm"
										variant={mfaChannel === 'sms' ? 'primary' : 'secondary'}
										text="SMS"
										style={{ flex: 1 }}
										disabled={busy}
										onPress={() => {
											setMfaChannel('sms')
											setError(null)
										}}
									/>
								)}
								{challenge.backup && (
									<Button
										size="sm"
										variant={mfaChannel === 'backup' ? 'primary' : 'secondary'}
										text="Backup"
										style={{ flex: 1 }}
										disabled={busy}
										onPress={() => {
											setMfaChannel('backup')
											setError(null)
										}}
									/>
								)}
							</View>

							{mfaChannel === 'sms' && (
								<Button
									size="sm"
									variant="secondary"
									text="Send SMS Code"
									disabled={busy}
									onPress={handleRequestSms}
								/>
							)}

							<TextInput
								label={
									mfaChannel === 'backup'
										? '8-Character Backup Code'
										: mfaChannel === 'sms'
											? 'SMS Code'
											: '6-Digit Authenticator Code'
								}
								value={mfaCode}
								onChange={setMfaCode}
								placeholder={mfaChannel === 'backup' ? 'abcd-efgh' : '123456'}
								editable={!busy}
							/>

							<View style={{ flexDirection: 'row', gap: 10 }}>
								<Button
									variant="secondary"
									text="Back"
									style={{ flex: 1 }}
									disabled={busy}
									onPress={() => {
										setError(null)
										setNotice(null)
										setStage('password')
									}}
								/>
								<Button
									variant="primary"
									text={busy ? 'Verifying...' : 'Verify'}
									style={{ flex: 2 }}
									loading={busy}
									disabled={busy || !mfaCode.trim()}
									onPress={handleVerifyMfa}
								/>
							</View>
						</>
					)}

					{stage === 'token' && (
						<>
							<Stack spacing={12}>
								<TextInput
									label="Discord Token"
									value={token}
									onChange={setToken}
									placeholder="Paste user or bot token..."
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
									label="Tag / Label (Optional)"
									value={label}
									onChange={setLabel}
									placeholder="e.g. Main, Alt, Bot"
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
											setStage('menu')
										}}
									/>
								)}
								<Button
									variant="primary"
									text={busy ? 'Verifying...' : 'Save Profile'}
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
