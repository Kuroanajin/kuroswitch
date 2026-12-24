import {
	ActionSheetActionCreators,
	AlertActionCreators,
	ToastActionCreators,
} from '@valenced/discord/actions'
import { Design } from '@valenced/discord/design'
import { Clipboard } from '@valenced/externals/react-native-clipboard'
import { lookupGeneratedIconComponent } from '@valenced/utils/discord'
import { useEffect, useState } from 'react'
import { bytesToBase64, sha256, utf8Encode } from '../core/cipher'
import { formatSafeError, zeroBytes } from '../core/security'

const { AlertActionButton, AlertModal, Text } = Design

const KUROSWITCH_SENSITIVE_SHEETS = [
	'kuroswitch-quick-switcher',
	'kuroswitch-profile-editor',
	'kuroswitch-add-profile',
	'kuroswitch-backup',
] as const

/**
 * Dismisses all open KuroSwitch sheets (used when local PIN lock engages on
 * app background, manual Lock Now, or TTL expiry) without touching unrelated
 * Discord sheets.
 */
export function dismissKuroSwitchSheets(): void {
	for (const key of KUROSWITCH_SENSITIVE_SHEETS) {
		try {
			ActionSheetActionCreators.hideActionSheet(key)
		} catch {}
	}
}

let clipboardWipeTimer: ReturnType<typeof setTimeout> | null = null
let lastCopiedHash: string | null = null

function hashSecret(secret: string): string {
	const bytes = utf8Encode(secret)
	const digest = sha256(bytes)
	try {
		return bytesToBase64(digest)
	} finally {
		zeroBytes(bytes, digest)
	}
}

export function cancelPendingClipboardWipes(): void {
	if (clipboardWipeTimer !== null) {
		clearTimeout(clipboardWipeTimer)
		clipboardWipeTimer = null
	}
	lastCopiedHash = null
}

/**
 * Copies a sensitive secret to the system clipboard and, when `autoClear` is
 * enabled, stores only its SHA-256 digest in memory and overwrites the
 * clipboard with an empty string after `ttlMs` ONLY if the clipboard still
 * matches the copied value.
 */
export function copySecretToClipboard(
	secret: string,
	autoClear: boolean,
	ttlMs: number,
): void {
	Clipboard.setString(secret)
	cancelPendingClipboardWipes()
	if (!autoClear) return

	lastCopiedHash = hashSecret(secret)
	clipboardWipeTimer = setTimeout(() => {
		const expectedHash = lastCopiedHash
		clipboardWipeTimer = null
		lastCopiedHash = null
		if (!expectedHash) return
		void Promise.resolve(Clipboard.getString())
			.then(current => {
				if (current && hashSecret(current) === expectedHash) {
					Clipboard.setString('')
				}
			})
			.catch(() => {})
	}, ttlMs)
}

const DEFAULT_TOAST_DURATION_MS = 3500
const TOAST_EXIT_GRACE_MS = 280

let activeToastVisible = false
let toastClearTimer: ReturnType<typeof setTimeout> | null = null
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

const MULTI_ASSET_ICONS: Record<string, string[]> = {
	CircleCheckIcon: [
		'CircleCheckIcon',
		'CircleCheckIcon-secondary',
		'CircleCheckIcon-primary',
	],
	CircleXIcon: [
		'CircleErrorIcon',
		'CircleErrorIcon-secondary',
		'CircleErrorIcon-primary',
	],
	CircleErrorIcon: [
		'CircleErrorIcon',
		'CircleErrorIcon-secondary',
		'CircleErrorIcon-primary',
	],
}

const toastIconCache = new Map<
	string,
	ReturnType<typeof lookupGeneratedIconComponent>
>()

function resolveToastIcon(iconName?: string) {
	if (!iconName) return undefined
	const cached = toastIconCache.get(iconName)
	if (cached) return cached
	try {
		const multi = MULTI_ASSET_ICONS[iconName]
		const resolved = multi
			? lookupGeneratedIconComponent(multi[0], ...multi.slice(1))
			: lookupGeneratedIconComponent(iconName)
		if (resolved) {
			toastIconCache.set(iconName, resolved)
		}
		return resolved
	} catch {
		return undefined
	}
}

export function notify(
	key: string,
	text: string,
	variant: 'default' | 'success' | 'critical' = 'default',
	iconName?: string,
): void {
	try {
		markToastVisible(DEFAULT_TOAST_DURATION_MS)
		const icon = resolveToastIcon(iconName)
		ToastActionCreators.open(key, {
			text,
			variant,
			...(icon ? { icon } : {}),
		})
	} catch (error) {
		markToastHidden(0)
		console.warn('[KuroSwitch] Toast failed:', formatSafeError(error))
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
