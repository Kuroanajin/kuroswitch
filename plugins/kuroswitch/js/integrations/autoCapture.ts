import { onFluxEventDispatched } from '@valenced/discord/flux'
import { getUserStore } from '../core/gateway'
import {
	handleStartupAutoCapture,
	tryCompleteAutoCapture,
} from '../core/profiles'
import type { JsonStorage } from '@valenced/json-storage'
import type { KuroSwitchConfig, Profile } from '../core/schema'

export interface AutoCaptureCallbacks {
	onCaptured: (profile: Profile) => void
	onRestored: (profile: Profile) => void
}

/**
 * Watches Discord auth & UserStore transitions:
 * - Auto-captures newly signed-up / logged-in accounts when armed.
 * - On cold restart while still logged out, restores the previously active
 *   profile automatically so closing Discord never leaves you logged out.
 */
export function attachAutoCapture(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
	callbacks: AutoCaptureCallbacks,
): () => void {
	const teardowns: Array<() => void> = []
	let pendingTimer: ReturnType<typeof setTimeout> | null = null
	let startupTimer: ReturnType<typeof setTimeout> | null = null

	const checkLiveCapture = () => {
		void tryCompleteAutoCapture(storage, pluginId).then(profile => {
			if (profile) {
				callbacks.onCaptured(profile)
			}
		})
	}

	const scheduleLiveCheck = (delayMs = 250) => {
		if (pendingTimer !== null) clearTimeout(pendingTimer)
		pendingTimer = setTimeout(() => {
			pendingTimer = null
			checkLiveCapture()
		}, delayMs)
	}

	const userStore = getUserStore()
	if (userStore?.addChangeListener) {
		const onUserStoreChange = () => scheduleLiveCheck(200)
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
			scheduleLiveCheck(300)
			return payload
		}),
		onFluxEventDispatched('LOGIN_SUCCESS', payload => {
			scheduleLiveCheck(400)
			return payload
		}),
	)

	// Wait briefly on startup for Discord stores & JsonStorage to hydrate,
	// then either capture a newly created account or restore the previous one.
	startupTimer = setTimeout(() => {
		startupTimer = null
		void handleStartupAutoCapture(storage, pluginId).then(outcome => {
			if (outcome.action === 'captured') {
				callbacks.onCaptured(outcome.profile)
			} else if (outcome.action === 'restored') {
				callbacks.onRestored(outcome.profile)
			}
		})
	}, 900)

	return () => {
		if (pendingTimer !== null) {
			clearTimeout(pendingTimer)
			pendingTimer = null
		}
		if (startupTimer !== null) {
			clearTimeout(startupTimer)
			startupTimer = null
		}
		for (const teardown of teardowns) {
			try {
				teardown()
			} catch {}
		}
	}
}
