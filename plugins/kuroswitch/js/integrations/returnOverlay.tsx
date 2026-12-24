import { ToastActionCreators } from '@valenced/discord/actions'
import {
	getModuleWithImportedPath,
	lookupModuleWithImportedPath,
} from '@valenced/discord/utils/modules/finders'
import { before, instead } from '@valenced/patcher'
import { React, ReactJSXRuntime } from '@valenced/react'
import { FloatingReturnPill } from '../ui/FloatingReturnPill'
import {
	markToastHidden,
	markToastVisible,
	resetToastVisibility,
} from '../ui/feedback'
import type { JsonStorage } from '@valenced/json-storage'
import type { KuroSwitchConfig } from '../core/schema'

const PATHS = {
	toastContainer: 'design/mana/components/Toast/ToastContainer.native.tsx',
	toastActions: 'modules/toast/native/ToastActionCreators.tsx',
	safeAreaStore: 'modules/safe_area/SafeAreaStore.native.tsx',
} as const

const INSET_NUDGE = 0.0001

function extractToastDuration(args: readonly unknown[]): number | undefined {
	const second = args[1] as { duration?: unknown } | undefined
	if (typeof second?.duration === 'number') return second.duration
	const first = args[0] as
		| { duration?: unknown; toastDurationMs?: unknown }
		| undefined
	if (typeof first?.duration === 'number') return first.duration
	if (typeof first?.toastDurationMs === 'number') return first.toastDurationMs
	return undefined
}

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
			if (
				insets &&
				typeof insets === 'object' &&
				typeof insets.top === 'number'
			) {
				const frac = Math.abs(insets.top - Math.round(insets.top))
				const delta = frac < INSET_NUDGE * 0.5 ? INSET_NUDGE : -INSET_NUDGE
				next[key] = {
					...entry,
					safeAreaInsets: { ...insets, top: insets.top + delta },
				}
			} else {
				next[key] = entry
			}
		}
		store.setState({ byAppEntry: next })
	} catch {}
}

/**
 * Mounts the floating return pill behind Discord's root ToastContainer overlay
 * so it remains accessible on the Login / Register screens while never covering
 * or overlapping toast notifications.
 */
export function attachReturnOverlay(
	storage: JsonStorage<KuroSwitchConfig>,
): () => void {
	const disposers: Array<() => void> = []
	const watchedToastTargets = new WeakSet<object>()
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

	const watchToastActions = (target: Record<string, any> | undefined) => {
		if (stopped || !target || typeof target !== 'object') return
		if (watchedToastTargets.has(target)) return
		watchedToastTargets.add(target)

		if (typeof target.open === 'function') {
			try {
				track(
					before(target, 'open', args => {
						markToastVisible(extractToastDuration(args))
						return args
					}),
				)
			} catch {}
		}

		if (typeof target.openMana === 'function') {
			try {
				track(
					before(target, 'openMana', args => {
						markToastVisible(extractToastDuration(args))
						return args
					}),
				)
			} catch {}
		}

		if (typeof target.close === 'function') {
			try {
				track(
					before(target, 'close', args => {
						markToastHidden()
						return args
					}),
				)
			} catch {}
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
						if (args[0] !== host) return Reflect.apply(original, this, args)
						const element = Reflect.apply(original, this, args)
						const props = args[1] as
							| {
									overlay?: boolean
									offset?: { top?: number; bottom?: number }
							  }
							| undefined
						if (props?.overlay !== true) return element

						// Render the return pill BEFORE ToastContainer so toasts always
						// draw cleanly above it and are never hidden under the button.
						return React.createElement(
							React.Fragment,
							null,
							React.createElement(FloatingReturnPill, {
								storage,
								topOffset: props.offset?.top ?? 0,
							}),
							element,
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

	watchToastActions(ToastActionCreators as unknown as Record<string, any>)

	try {
		track(
			getModuleWithImportedPath<any>(PATHS.toastActions, ns => {
				watchToastActions(ns?.default)
			}),
		)
	} catch {}

	try {
		track(getModuleWithImportedPath(PATHS.toastContainer, ns => patchHost(ns)))
	} catch {}

	return () => {
		stopped = true
		resetToastVisibility()
		for (const dispose of disposers.splice(0)) {
			try {
				dispose()
			} catch {}
		}
	}
}
