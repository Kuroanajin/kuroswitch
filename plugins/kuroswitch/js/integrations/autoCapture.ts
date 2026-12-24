import { onFluxEventDispatched } from '@valenced/discord/flux'
import { getUserStore } from '../core/gateway'
import { tryCompleteAutoCapture } from '../core/profiles'
import type { JsonStorage } from '@valenced/json-storage'
import type { KuroSwitchConfig, Profile } from '../core/schema'

/**
 * Watches Discord auth & UserStore transitions so that when the user finishes
 * signing up or logging in through Discord's official flow, KuroSwitch
 * automatically captures and saves the new profile.
 */
export function attachAutoCapture(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
	onCaptured: (profile: Profile) => void,
): () => void {
	const teardowns: Array<() => void> = []
	let pendingTimer: ReturnType<typeof setTimeout> | null = null

	const check = () => {
		void tryCompleteAutoCapture(storage, pluginId).then(profile => {
			if (profile) {
				onCaptured(profile)
			}
		})
	}

	const scheduleCheck = (delayMs = 250) => {
		if (pendingTimer !== null) clearTimeout(pendingTimer)
		pendingTimer = setTimeout(() => {
			pendingTimer = null
			check()
		}, delayMs)
	}

	const userStore = getUserStore()
	if (userStore?.addChangeListener) {
		const onUserStoreChange = () => scheduleCheck(200)
		try {
			userStore.addChangeListener(onUserStoreChange)
			teardowns.push(() => {
				try {
					userStore.removeChangeListener?.(onUserStoreChange)
				} catch {}
			})
		} catch {}
	}

	teardowns.push(
		onFluxEventDispatched('CONNECTION_OPEN', payload => {
			scheduleCheck(300)
			return payload
		}),
		onFluxEventDispatched('LOGIN_SUCCESS', payload => {
			scheduleCheck(400)
			return payload
		}),
	)

	// Re-check shortly after startup in case Discord reloaded right after signup.
	scheduleCheck(800)

	return () => {
		if (pendingTimer !== null) {
			clearTimeout(pendingTimer)
			pendingTimer = null
		}
		for (const teardown of teardowns) {
			try {
				teardown()
			} catch {}
		}
	}
}
