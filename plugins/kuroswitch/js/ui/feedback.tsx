import {
	AlertActionCreators,
	ToastActionCreators,
} from '@valenced/discord/actions'
import { Design } from '@valenced/discord/design'
import { lookupGeneratedIconComponent } from '@valenced/utils/discord'

const { AlertActionButton, AlertModal, Text } = Design

export function notify(
	key: string,
	text: string,
	variant: 'default' | 'success' | 'critical' = 'default',
	iconName?: string,
): void {
	try {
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
