import { AppState } from 'react-native'
import { cancelScheduledReload, getActiveUser } from './core/gateway'
import { reconcileDiskMirror } from './core/mirror'
import {
	isPinEnabled,
	isPinUnlocked,
	lockPinSession,
	purgeLegacyBotProfiles,
	quickFlipProfile,
	readConfig,
	resolveQuickFlipTarget,
	subscribePinSession,
} from './core/profiles'
import { DefaultConfig } from './core/schema'
import { formatSafeError } from './core/security'
import { attachAutoCapture } from './integrations/autoCapture'
import { attachNotificationIsolation } from './integrations/notifications'
import { attachProfileTabTrigger } from './integrations/profileTab'
import { attachReturnOverlay } from './integrations/returnOverlay'
import { attachYouBarShortcut } from './integrations/youbar'
import {
	cancelPendingClipboardWipes,
	dismissKuroSwitchSheets,
	notify,
} from './ui/feedback'
import { requirePinUnlocked } from './ui/PinSheet'
import SettingsScreen from './ui/SettingsScreen'
import { openSwitcherSheet } from './ui/SwitcherSheet'
import type { KuroSwitchConfig } from './core/schema'

export default plugin<{ jsonStorage: KuroSwitchConfig }>({
	jsonStorage: {
		load: true,
		default: DefaultConfig,
	},
	start({ cleanup, jsonStorage, logger, plugin: pluginMeta }) {
		if (pluginMeta.startedLate) {
			pluginMeta.requireReload()
		}

		const pluginId = pluginMeta.manifest.id

		void reconcileDiskMirror(pluginId, jsonStorage)
			.then(restored => {
				if (restored > 0) {
					logger.info(
						`[KuroSwitch] Restored ${restored} profile(s) from local disk mirror.`,
					)
				}
				return purgeLegacyBotProfiles(jsonStorage, pluginId)
			})
			.then(purged => {
				if (purged > 0) {
					logger.info(
						`[KuroSwitch] Purged ${purged} unsupported legacy bot profile(s).`,
					)
				}
			})
			.catch(error => {
				logger.error(
					`[KuroSwitch] Startup vault reconciliation failed: ${formatSafeError(error)}`,
				)
			})

		let quickFlipInFlight = false

		const openSwitcher = () => {
			requirePinUnlocked(jsonStorage, () => {
				openSwitcherSheet(jsonStorage, pluginId)
			})
		}

		const handleQuickFlip = () => {
			if (quickFlipInFlight) return
			requirePinUnlocked(jsonStorage, () => {
				if (quickFlipInFlight) return
				const config = readConfig(jsonStorage)
				const activeId = getActiveUser()?.id
				// If current account is unsaved, open the switcher so the user gets the Save & Switch guard.
				if (activeId && !config.profiles[activeId]?.token) {
					openSwitcherSheet(jsonStorage, pluginId)
					return
				}
				const target = resolveQuickFlipTarget(jsonStorage)
				if (
					!target ||
					target.health === 'invalid' ||
					config.verifyBeforeSwitch
				) {
					openSwitcherSheet(jsonStorage, pluginId)
					return
				}

				quickFlipInFlight = true
				void quickFlipProfile(jsonStorage, pluginId)
					.then(result => {
						if (result.switched && result.profile) {
							notify(
								'KUROSWITCH_QUICK_FLIP',
								`Flipped to @${result.profile.username}`,
								'success',
								'ArrowsUpDownIcon',
							)
						} else {
							openSwitcherSheet(jsonStorage, pluginId)
						}
					})
					.catch(error => {
						logger.error(
							`[KuroSwitch] Quick Flip failed: ${formatSafeError(error)}`,
						)
						openSwitcherSheet(jsonStorage, pluginId)
					})
					.finally(() => {
						quickFlipInFlight = false
					})
			})
		}

		const unsubPinDismiss = subscribePinSession(() => {
			if (isPinEnabled(jsonStorage) && !isPinUnlocked(jsonStorage)) {
				dismissKuroSwitchSheets()
			}
		})

		const appStateSub = AppState.addEventListener('change', nextState => {
			if (nextState === 'background') {
				lockPinSession()
				if (isPinEnabled(jsonStorage)) {
					dismissKuroSwitchSheets()
				}
			}
		})

		cleanup(
			() => {
				unsubPinDismiss()
				try {
					appStateSub.remove()
				} catch {}
				cancelScheduledReload()
				cancelPendingClipboardWipes()
				lockPinSession()
			},
			attachNotificationIsolation(jsonStorage),
			attachReturnOverlay(jsonStorage),
			attachAutoCapture(jsonStorage, pluginId, {
				onCaptured: profile => {
					notify(
						'KUROSWITCH_AUTO_CAPTURED',
						`Auto-added @${profile.username} to KuroSwitch!`,
						'success',
						'CircleCheckIcon',
					)
				},
				onRestored: profile => {
					notify(
						'KUROSWITCH_AUTO_RESTORED',
						`Cancelled sign-up — restored @${profile.username}.`,
						'default',
						'UserCircleIcon',
					)
				},
			}),
			attachYouBarShortcut(jsonStorage, {
				onPress: openSwitcher,
				onLongPress: handleQuickFlip,
			}),
			attachProfileTabTrigger(jsonStorage, openSwitcher),
		)
	},
	stop({ plugin: pluginMeta }) {
		pluginMeta.requireReload()
	},
	SettingsComponent: SettingsScreen,
})
