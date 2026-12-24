import { reconcileDiskMirror } from './core/mirror'
import { quickFlipProfile } from './core/profiles'
import { DefaultConfig } from './core/schema'
import { attachAutoCapture } from './integrations/autoCapture'
import { attachNotificationIsolation } from './integrations/notifications'
import { attachProfileTabTrigger } from './integrations/profileTab'
import { attachReturnOverlay } from './integrations/returnOverlay'
import { attachYouBarShortcut } from './integrations/youbar'
import { notify } from './ui/feedback'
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

		void reconcileDiskMirror(pluginId, jsonStorage).then(restored => {
			if (restored > 0) {
				logger.info(
					`[KuroSwitch] Restored ${restored} profile(s) from local disk mirror.`,
				)
			}
		})

		const openSwitcher = () => openSwitcherSheet(jsonStorage, pluginId)

		const handleQuickFlip = () => {
			void quickFlipProfile(jsonStorage).then(result => {
				if (result.switched && result.profile) {
					notify(
						'KUROSWITCH_QUICK_FLIP',
						`Flipped to @${result.profile.username}`,
						'success',
						'ArrowsUpDownIcon',
					)
				} else {
					openSwitcher()
				}
			})
		}

		cleanup(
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
