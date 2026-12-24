import { Design } from '@valenced/discord/design'
import { useState } from 'react'
import { Image, Pressable, StyleSheet, View } from 'react-native'
import {
	getActiveToken,
	getActiveUser,
	isLocalResetPlaceholder,
	resolveAvatarUrl,
} from '../core/gateway'
import { readConfig, restorePreviousProfile } from '../core/profiles'
import { useDiscordStores } from '../hooks/useDiscordStores'
import { notify } from './feedback'
import type { JsonStorage } from '@valenced/json-storage'
import type { KuroSwitchConfig } from '../core/schema'

const { Text } = Design

interface FloatingReturnPillProps {
	storage: JsonStorage<KuroSwitchConfig>
	topOffset?: number
}

/**
 * Compact floating pill rendered over Discord's Register / Login screen when
 * `pendingAutoCapture` is armed, allowing 1-tap return to the previous account
 * without needing to close Discord.
 */
export function FloatingReturnPill({
	storage,
	topOffset = 0,
}: FloatingReturnPillProps) {
	storage.use()
	useDiscordStores()

	const [returning, setReturning] = useState(false)

	const config = readConfig(storage)
	if (!config.pendingAutoCapture) return null

	const activeUser = getActiveUser()
	const activeToken = getActiveToken()
	const isLoggedOut = !activeUser?.id || isLocalResetPlaceholder(activeToken)
	if (!isLoggedOut) return null

	const previousId = config.pendingCaptureExcludeId
	const previous = previousId ? config.profiles[previousId] : undefined
	if (!previous?.token) return null

	const avatarUri = resolveAvatarUrl(
		previous.id,
		previous.avatar,
		previous.discriminator,
	)

	const handleReturn = async () => {
		if (returning) return
		setReturning(true)
		const res = await restorePreviousProfile(storage)
		setReturning(false)
		if (res.restored && res.profile) {
			notify(
				'KUROSWITCH_RETURNED',
				`Returned to @${res.profile.username}`,
				'default',
				'UserCircleIcon',
			)
		} else {
			notify(
				'KUROSWITCH_RETURN_ERR',
				'Could not restore previous session.',
				'critical',
			)
		}
	}

	return (
		<View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
			<View
				pointerEvents="box-none"
				style={{
					position: 'absolute',
					top: Math.max(topOffset, 12) + 8,
					left: 0,
					right: 0,
					alignItems: 'center',
				}}
			>
				<Pressable
					accessibilityRole="button"
					accessibilityLabel={`Back to ${previous.username}`}
					disabled={returning}
					onPress={handleReturn}
					style={({ pressed }) => ({
						flexDirection: 'row',
						alignItems: 'center',
						gap: 8,
						backgroundColor: '#1E1F22',
						borderColor: 'rgba(255, 255, 255, 0.14)',
						borderWidth: 1,
						borderRadius: 999,
						paddingVertical: 7,
						paddingLeft: 8,
						paddingRight: 14,
						opacity: pressed || returning ? 0.78 : 1,
						elevation: 8,
						shadowColor: '#000000',
						shadowOpacity: 0.35,
						shadowRadius: 8,
						shadowOffset: { width: 0, height: 3 },
					})}
				>
					<Image
						source={{ uri: avatarUri }}
						style={{
							width: 24,
							height: 24,
							borderRadius: 12,
						}}
					/>
					<Text variant="body-sm/semibold" style={{ color: '#FFFFFF' }}>
						{returning ? 'Returning...' : `← Back to @${previous.username}`}
					</Text>
				</Pressable>
			</View>
		</View>
	)
}
