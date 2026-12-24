import {
	AlertActionCreators,
	ToastActionCreators,
} from '@valenced/discord/actions'
import { Design } from '@valenced/discord/design'
import { lookupGeneratedIconComponent } from '@valenced/utils/discord'
import { useEffect, useState } from 'react'

const { AlertActionButton, AlertModal, Text } = Design

const DEFAULT_TOAST_DURATION_MS = 3500
const TOAST_EXIT_GRACE_MS = 280

let activeToastVisible = false
let toastClearTimer: ReturnType<typeof setTimeout> | null = null
let lastKuroSwitchToastAt = 0
const toastListeners = new Set<() => void>()

function emitToastVisibility(): void {
	for (const listener of toastListeners) {
		try {
			listener()
		} catch {}
	}
}

export function markToastVisible(durationMs = DEFAULT_TOAST_DURATION_MS): void {
	const safeMs =
		Math.min(
			Math.max(Number(durationMs) || DEFAULT_TOAST_DURATION_MS, 1500),
			8000,
		) + TOAST_EXIT_GRACE_MS

	if (toastClearTimer !== null) {
		clearTimeout(toastClearTimer)
	}

	if (!activeToastVisible) {
		activeToastVisible = true
		emitToastVisibility()
	}

	toastClearTimer = setTimeout(() => {
		toastClearTimer = null
		if (activeToastVisible) {
			activeToastVisible = false
			emitToastVisibility()
		}
	}, safeMs)
}

export function markToastHidden(delayMs = TOAST_EXIT_GRACE_MS): void {
	if (!activeToastVisible && toastClearTimer === null) return
	if (toastClearTimer !== null) {
		clearTimeout(toastClearTimer)
	}
	if (delayMs <= 0) {
		toastClearTimer = null
		if (activeToastVisible) {
			activeToastVisible = false
			emitToastVisibility()
		}
		return
	}
	toastClearTimer = setTimeout(() => {
		toastClearTimer = null
		if (activeToastVisible) {
			activeToastVisible = false
			emitToastVisibility()
		}
	}, delayMs)
}

export function resetToastVisibility(): void {
	if (toastClearTimer !== null) {
		clearTimeout(toastClearTimer)
		toastClearTimer = null
	}
	if (activeToastVisible) {
		activeToastVisible = false
		emitToastVisibility()
	}
}

export function useToastVisible(): boolean {
	const [visible, setVisible] = useState(activeToastVisible)
	useEffect(() => {
		const sync = () => setVisible(activeToastVisible)
		toastListeners.add(sync)
		sync()
		return () => {
			toastListeners.delete(sync)
		}
	}, [])
	return visible
}

export function notify(
	key: string,
	text: string,
	variant: 'default' | 'success' | 'critical' = 'default',
	iconName?: string,
): void {
	try {
		const now = Date.now()
		// Close any previous KuroSwitch toast before opening a new one so
		// notifications never stack or overlap each other.
		if (now - lastKuroSwitchToastAt < DEFAULT_TOAST_DURATION_MS + 300) {
			try {
				ToastActionCreators.close()
			} catch {}
		}
		lastKuroSwitchToastAt = now
		markToastVisible(DEFAULT_TOAST_DURATION_MS)
		const icon = iconName ? lookupGeneratedIconComponent(iconName) : undefined
		ToastActionCreators.open(key, { text, variant, icon })
	} catch (error) {
		console.warn('[KuroSwitch] Toast failed:', error)
	}
}

export interface ConfirmDialogOptions {
	key: string
	title: string
	message: string
	confirmLabel?: string
	cancelLabel?: string
	destructive?: boolean
	onConfirm: () => void | Promise<void>
}

export function confirmDialog({
	key,
	title,
	message,
	confirmLabel = 'Confirm',
	cancelLabel = 'Cancel',
	destructive = false,
	onConfirm,
}: ConfirmDialogOptions): void {
	const dismiss = () => {
		try {
			AlertActionCreators.dismissAlert(key)
		} catch {}
	}

	AlertActionCreators.openAlert(
		key,
		<AlertModal
			title={title}
			content={<Text color="text-default">{message}</Text>}
			actions={
				<>
					<AlertActionButton
						text={confirmLabel}
						variant={destructive ? 'destructive' : 'primary'}
						onPress={() => {
							dismiss()
							void onConfirm()
						}}
					/>
					<AlertActionButton
						text={cancelLabel}
						variant="secondary"
						onPress={dismiss}
					/>
				</>
			}
		/>,
	)
}
