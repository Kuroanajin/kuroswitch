import { getAssetIdByName } from '@valenced/assets'
import { Design } from '@valenced/discord/design'
import { getModules } from '@valenced/modules/finders'
import {
	createFilterGenerator,
	FilterScopes,
} from '@valenced/modules/finders/filters'
import { instead } from '@valenced/patcher'
import { useReRender } from '@valenced/utils/react'
import { useEffect } from 'react'
import { readConfig } from '../core/profiles'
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

type YouBarButtonElement = ReactElement<
	{ children?: ReactElement<IconButtonProps> },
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
		getAssetIdByName('GroupIcon') ??
		getAssetIdByName('UserCircleIcon') ??
		getAssetIdByName('UserIcon')
	)
}

export function attachYouBarShortcut(
	storage: JsonStorage<KuroSwitchConfig>,
	handlers: {
		onPress: () => void
		onLongPress: () => void
	},
): () => void {
	const teardowns: Array<() => void> = []

	teardowns.push(
		storage.subscribe(update => {
			if (update.youBarShortcut !== undefined) {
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

		const res = orig(...args) as YouBarButtonElement
		if (!res?.props?.children) return res

		if (!readConfig(storage).youBarShortcut) return res

		const icon = resolveShortcutIcon()
		if (icon == null) return res

		const Container = res.type
		const origProps = res.props.children.props

		return (
			<>
				<Container key="kuroswitch-youbar-shortcut">
					<IconButton
						accessibilityLabel="KuroSwitch"
						variant={origProps.variant ?? 'tertiary'}
						size={origProps.size ?? 'sm'}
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
				if (!YouBarNotificationsButton?.type) return
				teardowns.push(
					instead(YouBarNotificationsButton, 'type', renderShortcut),
				)
			},
		),
	)

	return () => {
		youBarListeners.clear()
		for (const teardown of teardowns) {
			try {
				teardown()
			} catch {}
		}
	}
}
