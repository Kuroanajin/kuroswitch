import { Design } from '@valenced/discord/design'
import { getModules } from '@valenced/modules/finders'
import {
	createFilterGenerator,
	FilterScopes,
} from '@valenced/modules/finders/filters'
import { instead } from '@valenced/patcher'
import { useReRender } from '@valenced/utils/react'
import { Fragment, isValidElement, useEffect } from 'react'
import { readConfigFlag } from '../core/profiles'
import { getCachedAssetId } from '../ui/ProfileBadge'
import type { JsonStorage } from '@valenced/json-storage'
import type { Filter, FilterGenerator } from '@valenced/modules/finders/filters'
import type {
	ComponentProps,
	ComponentType,
	FC,
	MemoExoticComponent,
	ReactElement,
	ReactNode,
} from 'react'
import type { KuroSwitchConfig } from '../core/schema'

const { IconButton } = Design

const youBarListeners = new Set<() => void>()

export function refreshYouBar(): void {
	for (const listener of youBarListeners) {
		try {
			listener()
		} catch {}
	}
}

type IconButtonProps = ComponentProps<typeof IconButton>

type YouBarContainerElement = ReactElement<
	{ children?: ReactNode },
	ComponentType<{ children?: ReactNode }>
>

type WithMemoizedComponentName = FilterGenerator<
	<P = object>(
		name: string,
	) => Filter<{
		Result: MemoExoticComponent<FC<P>>
		Scopes: [typeof FilterScopes.Initialized]
	}>
>

const withMemoizedComponentName = createFilterGenerator(
	([name], _, exports) => exports?.type?.name === name,
	([name]) => `kuroswitchMemoName(${name})`,
	FilterScopes.Initialized,
) as WithMemoizedComponentName

function resolveShortcutIcon(): number | undefined {
	return (
		getCachedAssetId('GroupIcon') ??
		getCachedAssetId('UserCircleIcon') ??
		getCachedAssetId('UserIcon')
	)
}

/**
 * Safely locates the first concrete YouBar button container and its inner
 * IconButton props, even if another plugin (e.g. YouBar+) wrapped the output
 * in a React Fragment or array.
 */
function inspectYouBarElement(node: unknown): {
	Container: ComponentType<{ children?: ReactNode }>
	buttonProps: Partial<IconButtonProps>
} | null {
	if (!isValidElement<{ children?: ReactNode }>(node)) return null

	if (node.type === Fragment) {
		const children = node.props?.children
		if (Array.isArray(children)) {
			for (let i = children.length - 1; i >= 0; i--) {
				const found = inspectYouBarElement(children[i])
				if (found) return found
			}
			return null
		}
		return inspectYouBarElement(children)
	}

	if (typeof node.type === 'string') return null

	const inner = node.props?.children
	const innerProps = isValidElement<Partial<IconButtonProps>>(inner)
		? inner.props
		: {}

	return {
		Container: (node as YouBarContainerElement).type,
		buttonProps: innerProps ?? {},
	}
}

export function attachYouBarShortcut(
	storage: JsonStorage<KuroSwitchConfig>,
	handlers: {
		onPress: () => void
		onLongPress: () => void
	},
): () => void {
	const teardowns: Array<() => void> = []
	const patched = new WeakSet<object>()
	let stopped = false
	let lastYouBarEnabled = readConfigFlag(storage, 'youBarShortcut')

	teardowns.push(
		storage.subscribe(() => {
			const nextEnabled = readConfigFlag(storage, 'youBarShortcut')
			if (nextEnabled !== lastYouBarEnabled) {
				lastYouBarEnabled = nextEnabled
				refreshYouBar()
			}
		}),
	)

	const renderShortcut = (args: Parameters<FC>, orig: FC) => {
		const rerender = useReRender()

		useEffect(() => {
			youBarListeners.add(rerender)
			return () => {
				youBarListeners.delete(rerender)
			}
		}, [rerender])

		const res = orig(...args)
		if (!readConfigFlag(storage, 'youBarShortcut')) return res

		const inspected = inspectYouBarElement(res)
		if (!inspected) return res

		const icon = resolveShortcutIcon()
		if (icon == null) return res

		const { Container, buttonProps } = inspected

		return (
			<>
				<Container key="kuroswitch-youbar-shortcut">
					<IconButton
						accessibilityLabel="KuroSwitch"
						variant={buttonProps.variant ?? 'tertiary'}
						size={buttonProps.size ?? 'sm'}
						icon={icon}
						onPress={handlers.onPress}
						onLongPress={handlers.onLongPress}
					/>
				</Container>
				{res}
			</>
		)
	}

	teardowns.push(
		getModules(
			withMemoizedComponentName('YouBarNotificationsButton'),
			YouBarNotificationsButton => {
				if (
					stopped ||
					!YouBarNotificationsButton?.type ||
					patched.has(YouBarNotificationsButton)
				) {
					return
				}
				patched.add(YouBarNotificationsButton)
				teardowns.push(
					instead(YouBarNotificationsButton, 'type', renderShortcut),
				)
			},
		),
	)

	return () => {
		stopped = true
		youBarListeners.clear()
		for (const teardown of teardowns.splice(0)) {
			try {
				teardown()
			} catch {}
		}
	}
}
