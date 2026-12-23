import { useReRender } from '@valenced/utils/react'
import { useEffect } from 'react'
import { getUserStore } from '../core/gateway'

/**
 * Re-renders the calling component whenever Discord's UserStore
 * emits a change (e.g. account switch or profile edit).
 */
export function useDiscordStores(): void {
	const rerender = useReRender()

	useEffect(() => {
		const userStore = getUserStore()
		const onChange = () => rerender()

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
