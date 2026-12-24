import {
	getModuleWithImportedPath,
	lookupModuleWithImportedPath,
} from '@valenced/discord/utils/modules/finders'
import { instead } from '@valenced/patcher'
import { React, ReactJSXRuntime } from '@valenced/react'
import { FloatingReturnPill } from '../ui/FloatingReturnPill'
import type { JsonStorage } from '@valenced/json-storage'
import type { KuroSwitchConfig } from '../core/schema'

const PATHS = {
	toastContainer: 'design/mana/components/Toast/ToastContainer.native.tsx',
	safeAreaStore: 'modules/safe_area/SafeAreaStore.native.tsx',
} as const

const INSET_NUDGE = 0.0001

function nudgeSafeAreaOnce(): void {
	try {
		const [ns] = lookupModuleWithImportedPath<any>(PATHS.safeAreaStore)
		const store = ns?.default
		if (
			typeof store?.getState !== 'function' ||
			typeof store?.setState !== 'function'
		) {
			return
		}
		const byAppEntry = store.getState()?.byAppEntry
		if (!byAppEntry || typeof byAppEntry !== 'object') return

		const keys = Object.keys(byAppEntry)
		if (keys.length === 0) return

		const next: Record<string, any> = {}
		for (const key of keys) {
			const entry = byAppEntry[key]
			const insets = entry?.safeAreaInsets
			next[key] =
				insets && typeof insets === 'object' && typeof insets.top === 'number'
					? {
							...entry,
							safeAreaInsets: { ...insets, top: insets.top + INSET_NUDGE },
						}
					: entry
		}
		store.setState({ byAppEntry: next })
	} catch {}
}

/**
 * Mounts the floating return pill alongside Discord's root ToastContainer
 * overlay so it remains accessible even on the Login / Register screens.
 */
export function attachReturnOverlay(
	storage: JsonStorage<KuroSwitchConfig>,
): () => void {
	const disposers: Array<() => void> = []
	let stopped = false
	let patched = false

	const track = (dispose: unknown) => {
		if (typeof dispose !== 'function') return
		if (stopped) {
			;(dispose as () => void)()
		} else {
			disposers.push(dispose as () => void)
		}
	}

	const patchHost = (ns: any) => {
		if (patched || stopped) return
		const host = ns?.ToastContainer
		if (
			host == null ||
			(typeof host !== 'function' && typeof host !== 'object')
		) {
			return
		}

		try {
			for (const method of ['jsx', 'jsxs'] as const) {
				track(
					instead(ReactJSXRuntime, method, function (args, original) {
						const element = Reflect.apply(original, this, args)
						const props = args[1] as
							| {
									overlay?: boolean
									offset?: { top?: number; bottom?: number }
							  }
							| undefined
						if (args[0] !== host || props?.overlay !== true) return element

						return React.createElement(
							React.Fragment,
							null,
							element,
							React.createElement(FloatingReturnPill, {
								storage,
								topOffset: props.offset?.top ?? 0,
							}),
						)
					}),
				)
			}
			patched = true
		} catch (error) {
			console.error('[KuroSwitch] Failed to mount return overlay:', error)
			return
		}

		const timer = setTimeout(() => {
			if (!stopped) nudgeSafeAreaOnce()
		}, 0)
		disposers.push(() => clearTimeout(timer))
	}

	try {
		track(getModuleWithImportedPath(PATHS.toastContainer, ns => patchHost(ns)))
	} catch {}

	return () => {
		stopped = true
		for (const dispose of disposers.splice(0)) {
			try {
				dispose()
			} catch {}
		}
	}
}
