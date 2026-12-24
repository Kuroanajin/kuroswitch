import { onFluxEventDispatched } from '@valenced/discord/flux'
import { getActiveUser } from '../core/gateway'
import { readConfigFlag } from '../core/profiles'
import type { JsonStorage } from '@valenced/json-storage'
import type { KuroSwitchConfig } from '../core/schema'

interface NotificationEvent {
	userId?: string
	user_id?: string
	recipientId?: string
	recipient_id?: string
	accountId?: string
	account_id?: string
}

/**
 * Suppresses in-app Flux NOTIFICATION_CREATE events whose target account ID
 * does not match the currently signed-in user.
 */
export function attachNotificationIsolation(
	storage: JsonStorage<KuroSwitchConfig>,
): () => void {
	return onFluxEventDispatched<NotificationEvent>(
		'NOTIFICATION_CREATE',
		payload => {
			if (!readConfigFlag(storage, 'isolateNotifications')) {
				return payload
			}

			const activeId = getActiveUser()?.id
			if (!activeId) return payload

			const targetId =
				payload.userId ??
				payload.user_id ??
				payload.recipientId ??
				payload.recipient_id ??
				payload.accountId ??
				payload.account_id

			if (targetId && targetId !== activeId) {
				return undefined
			}

			return payload
		},
	)
}
