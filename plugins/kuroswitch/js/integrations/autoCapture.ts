import { onFluxEventDispatched } from '@valenced/discord/flux'
import {
	getActiveToken,
	getActiveUser,
	getUserStore,
	isLocalResetPlaceholder,
} from '../core/gateway'
import {
	clearReturnOffer,
	handleStartupAutoCapture,
	markAutoCaptureLogoutObserved,
	readConfigFlag,
	syncActiveSavedProfile,
	tryCompleteAutoCapture,
} from '../core/profiles'
import { formatSafeError } from '../core/security'
import type { JsonStorage } from '@valenced/json-storage'
import type { KuroSwitchConfig, Profile } from '../core/schema'

export interface AutoCaptureCallbacks {
	onCaptured: (profile: Profile) => void
	onRestored: (profile: Profile) => void
}

function currentSessionSignature(): string {
	const u = getActiveUser()
	const tok = getActiveToken()
	const hasRealToken = Boolean(tok && !isLocalResetPlaceholder(tok))
	if (!u?.id) return hasRealToken ? ':tok' : ''
	return `${u.id}|${u.username}|${u.globalName ?? ''}|${u.avatar ?? ''}|${u.discriminator ?? ''}|${hasRealToken ? 1 : 0}`
}

/**
 * Watches Discord auth & UserStore transitions:
 * - Auto-captures newly signed-up / logged-in accounts when armed.
 * - On cold restart while still logged out, restores the previously active
 *   profile automatically so closing Discord never leaves you logged out.
 * - Silently keeps saved active profile tokens/avatars fresh and clears stale
 *   Reset Session return offers once signed in.
 */
export function attachAutoCapture(
	storage: JsonStorage<KuroSwitchConfig>,
	pluginId: string,
	callbacks: AutoCaptureCallbacks,
): () => void {
	const teardowns: Array<() => void> = []
	let pendingTimer: ReturnType<typeof setTimeout> | null = null
	let startupTimer: ReturnType<typeof setTimeout> | null = null
	let lastSig = currentSessionSignature()

	const checkLiveCapture = () => {
		void tryCompleteAutoCapture(storage, pluginId)
			.then(profile => {
				if (profile) {
					callbacks.onCaptured(profile)
					return
				}
				if (getActiveUser()?.id) {
					void clearReturnOffer(storage).catch(() => {})
					void syncActiveSavedProfile(storage, pluginId).catch(() => {})
				}
			})
			.catch(error => {
				console.error(
					'[KuroSwitch] Auto-capture check failed:',
					formatSafeError(error),
				)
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
		const onUserStoreChange = () => {
			const pendingCapture = readConfigFlag(storage, 'pendingAutoCapture')
			const pendingReturn = readConfigFlag(storage, 'pendingReturnProfileId')
			const u = getActiveUser()
			const tok = getActiveToken()

			if (pendingCapture && (!u?.id || isLocalResetPlaceholder(tok))) {
				markAutoCaptureLogoutObserved()
			}

			const nextSig = currentSessionSignature()
			if (nextSig === lastSig && !pendingCapture && !pendingReturn) {
				return
			}
			lastSig = nextSig
			scheduleLiveCheck(200)
		}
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
			lastSig = currentSessionSignature()
			scheduleLiveCheck(300)
			return payload
		}),
		onFluxEventDispatched('LOGIN_SUCCESS', payload => {
			lastSig = currentSessionSignature()
			scheduleLiveCheck(400)
			return payload
		}),
	)

	// Wait briefly on startup for Discord stores & JsonStorage to hydrate,
	// then either capture a newly created account, restore a cancelled flow,
	// or silently sync the active saved profile.
	startupTimer = setTimeout(() => {
		startupTimer = null
		void handleStartupAutoCapture(storage, pluginId)
			.then(outcome => {
				if (outcome.action === 'captured') {
					callbacks.onCaptured(outcome.profile)
				} else if (outcome.action === 'restored') {
					callbacks.onRestored(outcome.profile)
				} else if (getActiveUser()?.id) {
					void clearReturnOffer(storage).catch(() => {})
					void syncActiveSavedProfile(storage, pluginId).catch(() => {})
				}
			})
			.catch(error => {
				console.error(
					'[KuroSwitch] Startup auto-capture failed:',
					formatSafeError(error),
				)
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
