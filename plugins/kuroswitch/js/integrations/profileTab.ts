import { getModules, lookupModule } from '@valenced/modules/finders'
import {
	createFilterGenerator,
	FilterScopes,
} from '@valenced/modules/finders/filters'
import { after } from '@valenced/patcher'
import { cloneElement, isValidElement } from 'react'
import { readConfigFlag } from '../core/profiles'
import { formatSafeError } from '../core/security'
import type { JsonStorage } from '@valenced/json-storage'
import type { ReactElement } from 'react'
import type { KuroSwitchConfig } from '../core/schema'

const PROFILE_TAB_COMPONENTS = new Set([
	'TabBarItem',
	'BottomTabBarItem',
	'BottomTabItem',
	'MobileBottomTabItem',
	'TabButton',
	'BottomTabButton',
	'NavigationTabButton',
	'YouTab',
	'UserAccountTab',
])

interface TabButtonProps {
	accessibilityLabel?: string
	name?: string
	id?: string
	route?: { name?: string }
	tab?: { id?: string }
	onLongPress?: (...args: unknown[]) => void
}

/**
 * Single-pass filter matching any known Discord bottom-tab component name,
 * avoiding multiple separate Metro scans at startup.
 */
const withProfileTabComponent = createFilterGenerator<[]>(
	(_, __, exports) => {
		const target = exports?.default ?? exports
		if (!target) return false
		const name =
			target.name ??
			target.displayName ??
			target.type?.name ??
			target.type?.displayName
		return typeof name === 'string' && PROFILE_TAB_COMPONENTS.has(name)
	},
	() => 'kuroswitchProfileTabComponent',
	FilterScopes.Initialized,
)

const PROFILE_TAB_LABEL_RE = /\b(you|profile|account)\b/i

function matchesProfileTab(
	element: unknown,
): element is ReactElement<TabButtonProps> {
	if (!isValidElement<TabButtonProps>(element)) return false
	const props = element.props
	if (!props) return false

	if (
		props.name === 'you' ||
		props.id === 'you' ||
		props.route?.name === 'you' ||
		props.tab?.id === 'you'
	) {
		return true
	}

	const label = props.accessibilityLabel
	return typeof label === 'string' && PROFILE_TAB_LABEL_RE.test(label)
}

export function attachProfileTabTrigger(
	storage: JsonStorage<KuroSwitchConfig>,
	onOpenSwitcher: () => void,
): () => void {
	const teardowns: Array<() => void> = []
	const patched = new WeakSet<object>()
	let stopped = false

	const patchModule = (mod: Record<string, any> | undefined) => {
		if (stopped || !mod) return
		const hasDefault = typeof mod === 'object' && 'default' in mod
		const target = hasDefault ? mod.default : mod
		if (
			!target ||
			(typeof target !== 'function' && typeof target !== 'object')
		) {
			return
		}
		if (patched.has(target)) return
		patched.add(target)

		const intercept = (result: unknown) => {
			if (!matchesProfileTab(result)) return result

			const nativeLongPress = result.props.onLongPress
			if (!readConfigFlag(storage, 'holdProfileTabForKuroSwitch')) {
				return result
			}

			return cloneElement(result, {
				onLongPress: (...args: unknown[]) => {
					if (!readConfigFlag(storage, 'holdProfileTabForKuroSwitch')) {
						nativeLongPress?.(...args)
						return
					}
					try {
						onOpenSwitcher()
					} catch (error) {
						console.error(
							'[KuroSwitch] Profile tab trigger failed:',
							formatSafeError(error),
						)
					}
				},
			})
		}

		try {
			if (typeof target === 'function' && hasDefault) {
				teardowns.push(after(mod, 'default', intercept))
			} else if (
				typeof target === 'object' &&
				typeof target.type === 'function'
			) {
				teardowns.push(after(target, 'type', intercept))
			}
		} catch (error) {
			console.error(
				'[KuroSwitch] Failed to patch profile tab:',
				formatSafeError(error),
			)
		}
	}

	try {
		const filter = withProfileTabComponent()
		const [initial] = lookupModule(filter, { returnNamespace: true })
		if (initial) patchModule(initial as Record<string, any>)
		teardowns.push(
			getModules(filter, mod => patchModule(mod as Record<string, any>), {
				returnNamespace: true,
			}),
		)
	} catch {}

	return () => {
		stopped = true
		for (const teardown of teardowns.splice(0)) {
			try {
				teardown()
			} catch {}
		}
	}
}
