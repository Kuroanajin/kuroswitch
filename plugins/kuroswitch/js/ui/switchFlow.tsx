import {
	ActionSheetActionCreators,
	AlertActionCreators,
} from '@valenced/discord/actions'
import { Design } from '@valenced/discord/design'
import {
	getActiveToken,
	getActiveUser,
	isLocalResetPlaceholder,
} from '../core/gateway'
import {
	activateProfile,
	captureActiveProfile,
	readConfig,
	startNativeAuthAutoCapture,
} from '../core/profiles'
import { openAddProfileSheet } from './AddProfileSheet'
import { notify } from './feedback'
import type { JsonStorage } from '@valenced/json-storage'
import type { KuroSwitchConfig, Profile } from '../core/schema'

const { AlertActionButton, AlertModal, Text } = Design

export interface SwitchFlowOptions {
	storage: JsonStorage<KuroSwitchConfig>
	pluginId: string
	target: Profile
	onBusyChange?: (busy: boolean) => void
}

async function performSwitch({
	storage,
	pluginId,
	target,
	onBusyChange,
}: SwitchFlowOptions): Promise<void> {
	onBusyChange?.(true)
	const ok = await activateProfile(storage, target, pluginId)
	onBusyChange?.(false)
	if (ok) {
		ActionSheetActionCreators.hideAllActionSheets()
	} else {
		notify(
			'KUROSWITCH_SWITCH_FAIL',
			`Could not switch to @${target.username}. Try refreshing its token.`,
			'critical',
			'CircleXIcon',
		)
	}
}

function proceedWithUnsavedCheck(options: SwitchFlowOptions): void {
	const { storage, pluginId, target, onBusyChange } = options
	const config = readConfig(storage)
	const activeUser = getActiveUser()
	const activeToken = getActiveToken()
	const hasReadableActive = Boolean(
		activeUser?.id &&
			activeUser.id !== target.id &&
			activeToken &&
			!isLocalResetPlaceholder(activeToken),
	)
	const isActiveSaved = Boolean(
		activeUser?.id && config.profiles[activeUser.id]?.token,
	)

	if (!hasReadableActive || isActiveSaved || !activeUser) {
		void performSwitch(options)
		return
	}

	const key = `kuroswitch-unsaved-guard-${activeUser.id}`
	const dismiss = () => {
		try {
			AlertActionCreators.dismissAlert(key)
		} catch {}
	}

	AlertActionCreators.openAlert(
		key,
		<AlertModal
			title="Current Account Not Saved"
			content={
				<Text color="text-default">
					{`@${activeUser.username} isn't saved in KuroSwitch yet. Save it first so you don't lose access to this session?`}
				</Text>
			}
			actions={
				<>
					<AlertActionButton
						text="Save & Switch"
						variant="primary"
						onPress={() => {
							dismiss()
							void (async () => {
								onBusyChange?.(true)
								const saved = await captureActiveProfile(storage, pluginId)
								if (!saved.success) {
									onBusyChange?.(false)
									notify(
										'KUROSWITCH_SAVE_BEFORE_SWITCH_ERR',
										saved.message,
										'critical',
										'CircleXIcon',
									)
									return
								}
								await performSwitch(options)
							})()
						}}
					/>
					<AlertActionButton
						text="Switch Without Saving"
						variant="destructive"
						onPress={() => {
							dismiss()
							void performSwitch(options)
						}}
					/>
					<AlertActionButton
						text="Cancel"
						variant="secondary"
						onPress={dismiss}
					/>
				</>
			}
		/>,
	)
}

/**
 * Starts a safe account switch with two built-in guards:
 * 1. Warns if the target profile is marked EXPIRED, offering Sign-In Refresh or
 *    Token Replacement before risking a logout.
 * 2. Warns if the currently active Discord session is not yet saved in
 *    KuroSwitch, offering 1-tap Save & Switch.
 */
export function runSwitchFlow(options: SwitchFlowOptions): void {
	const { storage, pluginId, target, onBusyChange } = options
	if (target.id === getActiveUser()?.id) return

	if (target.health === 'invalid') {
		const key = `kuroswitch-expired-guard-${target.id}`
		const dismiss = () => {
			try {
				AlertActionCreators.dismissAlert(key)
			} catch {}
		}

		AlertActionCreators.openAlert(
			key,
			<AlertModal
				title="Token Expired"
				content={
					<Text color="text-default">
						{`@${target.username}'s saved token failed its last check. Switching now may log you out.`}
					</Text>
				}
				actions={
					<>
						<AlertActionButton
							text="Sign In to Refresh"
							variant="primary"
							onPress={() => {
								dismiss()
								void (async () => {
									onBusyChange?.(true)
									ActionSheetActionCreators.hideAllActionSheets()
									const res = await startNativeAuthAutoCapture(
										storage,
										pluginId,
									)
									onBusyChange?.(false)
									if (!res.success) {
										notify(
											'KUROSWITCH_REFRESH_SIGNIN_ERR',
											res.message,
											'critical',
											'CircleXIcon',
										)
									}
								})()
							}}
						/>
						<AlertActionButton
							text="Replace Token"
							variant="secondary"
							onPress={() => {
								dismiss()
								openAddProfileSheet(storage, pluginId, {
									initialStage: 'token',
									initialLabel: target.label ?? '',
									titleOverride: `Refresh @${target.username}`,
								})
							}}
						/>
						<AlertActionButton
							text="Switch Anyway"
							variant="destructive"
							onPress={() => {
								dismiss()
								proceedWithUnsavedCheck(options)
							}}
						/>
						<AlertActionButton
							text="Cancel"
							variant="secondary"
							onPress={dismiss}
						/>
					</>
				}
			/>,
		)
		return
	}

	proceedWithUnsavedCheck(options)
}
