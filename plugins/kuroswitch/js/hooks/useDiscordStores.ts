import { useReRender } from '@valenced/utils/react'
import { useEffect, useRef, useState } from 'react'
import { getActiveUser, getUserStore } from '../core/gateway'
import { isPinUnlocked, subscribePinSession } from '../core/profiles'
import type { JsonStorage } from '@valenced/json-storage'
import type { KuroSwitchConfig } from '../core/schema'

function activeUserSignature(): string {
	const u = getActiveUser()
	if (!u?.id) return ''
	return `${u.id}|${u.username}|${u.globalName ?? ''}|${u.avatar ?? ''}|${u.discriminator ?? ''}`
}

/**
 * Re-renders the calling component ONLY when the currently signed-in user's
 * own identity or profile metadata changes — ignoring unrelated UserStore
 * traffic from guilds, member lists, and DMs.
 */
export function useDiscordStores(): void {
	const rerender = useReRender()
	const lastSigRef = useRef<string>(activeUserSignature())

	useEffect(() => {
		const userStore = getUserStore()
		const onChange = () => {
			const nextSig = activeUserSignature()
			if (nextSig !== lastSigRef.current) {
				lastSigRef.current = nextSig
				rerender()
			}
		}

		// Sync once in case the active user changed between render and effect.
		onChange()

		try {
			userStore?.addChangeListener?.(onChange)
		} catch {}

		return () => {
			try {
				userStore?.removeChangeListener?.(onChange)
			} catch {}
		}
	}, [rerender])
}

/**
 * Reactively tracks whether the local PIN vault is currently unlocked,
 * re-rendering immediately when the app backgrounds, Lock Now is tapped,
 * or the 5-minute unlock TTL expires.
 */
export function usePinUnlocked(
	storage: JsonStorage<KuroSwitchConfig>,
): boolean {
	const [unlocked, setUnlocked] = useState(() => isPinUnlocked(storage))

	useEffect(() => {
		const sync = () => setUnlocked(isPinUnlocked(storage))
		sync()
		const unsubPin = subscribePinSession(sync)
		const unsubStorage = storage.subscribe(sync)
		return () => {
			unsubPin()
			unsubStorage()
		}
	}, [storage])

	return unlocked
}
