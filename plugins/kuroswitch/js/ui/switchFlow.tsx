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
	deleteProfile,
	preflightVerifyProfile,
	readConfig,
	startNativeAuthAutoCapture,
} from '../core/profiles'
import { openAddProfileSheet } from './AddProfileSheet'
import { confirmDialog, notify } from './feedback'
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
	try {
		const freshTarget = readConfig(storage).profiles[target.id] ?? target
		const ok = await activateProfile(storage, freshTarget, pluginId)
		if (ok) {
			ActionSheetActionCreators.hideAllActionSheets()
		} else {
			notify(
				'KUROSWITCH_SWITCH_FAIL',
				`Could not switch to @${freshTarget.username}. Try refreshing its token.`,
				'critical',
				'CircleXIcon',
			)
		}
	} finally {
		onBusyChange?.(false)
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
								try {
									const saved = await captureActiveProfile(storage, pluginId)
									if (!saved.success) {
										notify(
											'KUROSWITCH_SAVE_BEFORE_SWITCH_ERR',
											saved.message,
											'critical',
											'CircleXIcon',
										)
										return
									}
									await performSwitch(options)
								} finally {
									onBusyChange?.(false)
								}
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

function openExpiredTokenAlert(
	options: SwitchFlowOptions,
	reason?: string,
): void {
	const { storage, pluginId, target, onBusyChange } = options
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
					{reason
						? `@${target.username}: ${reason} Switching now may log you out.`
						: `@${target.username}'s saved token failed its last check. Switching now may log you out.`}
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
								try {
									ActionSheetActionCreators.hideAllActionSheets()
									const res = await startNativeAuthAutoCapture(
										storage,
										pluginId,
									)
									if (!res.success) {
										notify(
											'KUROSWITCH_REFRESH_SIGNIN_ERR',
											res.message,
											'critical',
											'CircleXIcon',
										)
									}
								} finally {
									onBusyChange?.(false)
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
								expectedProfileId: target.id,
								expectedUsername: target.username,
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
}

function openPreflightErrorAlert(
	options: SwitchFlowOptions,
	reason: string,
): void {
	const { target } = options
	confirmDialog({
		key: `kuroswitch-preflight-err-${target.id}`,
		title: 'Pre-Switch Check Failed',
		message: `Could not verify @${target.username} (${reason}). Switch anyway?`,
		confirmLabel: 'Switch Anyway',
		destructive: true,
		onConfirm: () => {
			proceedWithUnsavedCheck(options)
		},
	})
}

/**
 * Starts a safe account switch with three built-in guards:
 * 1. Warns immediately if the target profile is marked EXPIRED.
 * 2. When `verifyBeforeSwitch` is enabled, runs a fast pre-flight `/users/@me`
 *    check (cached for 10 min) so revoked alts are caught before dropping the
 *    current session.
 * 3. Warns if the currently active Discord session is not yet saved in
 *    KuroSwitch, offering 1-tap Save & Switch.
 */
export function runSwitchFlow(options: SwitchFlowOptions): void {
	const { storage, pluginId, target, onBusyChange } = options
	if (target.id === getActiveUser()?.id) return

	if (target.health === 'invalid') {
		openExpiredTokenAlert(options)
		return
	}

	if (readConfig(storage).verifyBeforeSwitch) {
		onBusyChange?.(true)
		void preflightVerifyProfile(storage, pluginId, target)
			.then(check => {
				onBusyChange?.(false)
				if (check.status === 'invalid') {
					openExpiredTokenAlert(options, check.message)
					return
				}
				if (check.status === 'error') {
					openPreflightErrorAlert(options, check.message)
					return
				}
				proceedWithUnsavedCheck(options)
			})
			.catch(() => {
				onBusyChange?.(false)
				openPreflightErrorAlert(options, 'Network request failed')
			})
		return
	}

	proceedWithUnsavedCheck(options)
}

/**
 * Shared profile removal handler with optional confirmation modal, reused by
 * SettingsScreen, SwitcherSheet, and ProfileEditorSheet.
 */
export function confirmRemoveProfile(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
	profile: Profile,
	onRemoved?: () => void,
): void {
	const execute = async () => {
		await deleteProfile(storage, pluginId, profile.id)
		notify(
			'KUROSWITCH_REMOVED',
			`Removed @${profile.username}.`,
			'default',
			'TrashIcon',
		)
		onRemoved?.()
	}

	if (!readConfig(storage).confirmRemoval) {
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
