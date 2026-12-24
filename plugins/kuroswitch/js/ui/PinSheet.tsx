import { ActionSheetActionCreators } from '@valenced/discord/actions'
import { Design } from '@valenced/discord/design'
import { useState } from 'react'
import { ScrollView, View } from 'react-native'
import {
	clearPinCode,
	isPinUnlocked,
	setPinCode,
	touchPinSession,
	verifyAndUnlockPin,
} from '../core/profiles'
import { notify } from './feedback'
import { SheetCloseButton, StatusBanner } from './ProfileBadge'
import type { JsonStorage } from '@valenced/json-storage'
import type { KuroSwitchConfig } from '../core/schema'

const { ActionSheet, BottomSheetTitleHeader, Button, Stack, Text, TextInput } =
	Design

const SHEET_KEY = 'kuroswitch-pin-lock'

export type PinSheetMode = 'unlock' | 'setup' | 'disable'

interface PinSheetProps {
	storage: JsonStorage<KuroSwitchConfig>
	mode: PinSheetMode
	subtitle?: string
	onSuccess?: () => void
}

function PinSheetContent({
	storage,
	mode,
	subtitle,
	onSuccess,
}: PinSheetProps) {
	const [pin, setPin] = useState('')
	const [confirmPin, setConfirmPin] = useState('')
	const [error, setError] = useState<string | null>(null)
	const [busy, setBusy] = useState(false)

	const close = () => {
		setPin('')
		setConfirmPin('')
		ActionSheetActionCreators.hideActionSheet(SHEET_KEY)
	}

	const finishWithSuccess = () => {
		close()
		if (onSuccess) {
			// Let the PIN sheet dismiss animation finish before opening the next sheet.
			setTimeout(() => onSuccess(), 120)
		}
	}

	const handleSubmit = async () => {
		setError(null)
		const clean = pin.trim()
		if (!clean) {
			setError('Enter your PIN.')
			return
		}

		if (mode === 'setup') {
			if (clean.length < 4 || clean.length > 16) {
				setError('PIN must be between 4 and 16 characters.')
				return
			}
			if (clean !== confirmPin.trim()) {
				setError('PINs do not match.')
				return
			}
			setBusy(true)
			const res = await setPinCode(storage, clean)
			setBusy(false)
			if (res.success) {
				notify('KUROSWITCH_PIN_SET', res.message, 'success', 'CircleCheckIcon')
				finishWithSuccess()
			} else {
				setError(res.message)
			}
			return
		}

		if (mode === 'disable') {
			setBusy(true)
			const res = await clearPinCode(storage, clean)
			setBusy(false)
			if (res.success) {
				notify(
					'KUROSWITCH_PIN_CLEARED',
					res.message,
					'default',
					'CircleCheckIcon',
				)
				finishWithSuccess()
			} else {
				setError(res.message)
			}
			return
		}

		setBusy(true)
		const ok = await verifyAndUnlockPin(storage, clean)
		setBusy(false)
		if (ok) {
			finishWithSuccess()
		} else {
			setError('Incorrect PIN. Try again.')
		}
	}

	const title =
		mode === 'setup'
			? 'Set PIN Lock'
			: mode === 'disable'
				? 'Disable PIN Lock'
				: 'Unlock KuroSwitch'

	const resolvedSubtitle =
		subtitle ??
		(mode === 'setup'
			? 'Protects account switching, backups, and sensitive actions'
			: mode === 'disable'
				? 'Enter your current PIN to turn off lock'
				: 'Enter your local PIN to continue')

	const buttonText = busy
		? 'Checking...'
		: mode === 'setup'
			? 'Enable PIN'
			: mode === 'disable'
				? 'Disable PIN'
				: 'Unlock'

	return (
		<ActionSheet
			header={
				<BottomSheetTitleHeader
					title={title}
					subtitle={resolvedSubtitle}
					trailing={<SheetCloseButton onPress={close} />}
				/>
			}
		>
			<ScrollView
				style={{ maxHeight: 440 }}
				contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
				keyboardShouldPersistTaps="handled"
			>
				<Stack spacing={14}>
					{error ? <StatusBanner kind="error" message={error} /> : null}

					{mode === 'setup' && (
						<Text variant="body-xs/medium" color="text-muted">
							Stored locally as a salted SHA-256 hash. Unlocks stay active for 5
							minutes or until you tap Lock Now.
						</Text>
					)}

					<TextInput
						label={mode === 'disable' ? 'Current PIN' : 'PIN'}
						value={pin}
						onChange={setPin}
						placeholder="4–16 characters..."
						secureTextEntry
						editable={!busy}
					/>

					{mode === 'setup' && (
						<TextInput
							label="Confirm PIN"
							value={confirmPin}
							onChange={setConfirmPin}
							placeholder="Repeat PIN..."
							secureTextEntry
							editable={!busy}
						/>
					)}

					<View style={{ flexDirection: 'row', gap: 10 }}>
						<Button
							variant="secondary"
							text="Cancel"
							style={{ flex: 1 }}
							disabled={busy}
							onPress={close}
						/>
						<Button
							variant={mode === 'disable' ? 'destructive' : 'primary'}
							text={buttonText}
							style={{ flex: 2 }}
							loading={busy}
							disabled={
								busy || !pin.trim() || (mode === 'setup' && !confirmPin.trim())
							}
							onPress={handleSubmit}
						/>
					</View>
				</Stack>
			</ScrollView>
		</ActionSheet>
	)
}

export function openPinSheet(
	storage: JsonStorage<KuroSwitchConfig>,
	mode: PinSheetMode,
	options?: { subtitle?: string; onSuccess?: () => void },
): void {
	ActionSheetActionCreators.openLazy(
		Promise.resolve({ default: PinSheetContent }),
		SHEET_KEY,
		{ storage, mode, ...options },
		'stack',
	)
}

/**
 * Runs `onUnlocked` immediately if PIN lock is disabled or already unlocked;
 * otherwise opens the PIN prompt sheet and continues automatically on success.
 */
export function requirePinUnlocked(
	storage: JsonStorage<KuroSwitchConfig>,
	onUnlocked: () => void,
	subtitle?: string,
): void {
	if (isPinUnlocked(storage)) {
		touchPinSession()
		onUnlocked()
		return
	}
	openPinSheet(storage, 'unlock', { subtitle, onSuccess: onUnlocked })
}
