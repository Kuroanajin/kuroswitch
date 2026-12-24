import { Design } from '@valenced/discord/design'
import { useState } from 'react'
import { Image, Pressable, StatusBar, StyleSheet, View } from 'react-native'
import {
	getActiveToken,
	getActiveUser,
	isLocalResetPlaceholder,
	resolveAvatarUrl,
} from '../core/gateway'
import { readConfig, restorePreviousProfile } from '../core/profiles'
import { useDiscordStores } from '../hooks/useDiscordStores'
import { notify, useToastVisible } from './feedback'
import type { JsonStorage } from '@valenced/json-storage'
import type { KuroSwitchConfig } from '../core/schema'

const { Text } = Design

interface FloatingReturnPillProps {
	storage: JsonStorage<KuroSwitchConfig>
	topOffset?: number
}

/**
 * Compact top-right pill rendered over Discord's Register / Login screens when
 * `pendingAutoCapture` is armed, allowing 1-tap return to the previous account
 * without needing to close Discord. Automatically steps aside while any toast
 * message is visible so messages are never covered or overlapped.
 */
export function FloatingReturnPill({
	storage,
	topOffset = 0,
}: FloatingReturnPillProps) {
	storage.use()
	useDiscordStores()
	const toastVisible = useToastVisible()

	const [returning, setReturning] = useState(false)

	if (toastVisible) return null

	const config = readConfig(storage)
	const previousId =
		config.pendingCaptureExcludeId ?? config.pendingReturnProfileId
	if (!config.pendingAutoCapture && !previousId) return null

	const activeUser = getActiveUser()
	const activeToken = getActiveToken()
	const isLoggedOut = !activeUser?.id || isLocalResetPlaceholder(activeToken)
	if (!isLoggedOut) return null

	const previous = previousId ? config.profiles[previousId] : undefined
	if (!previous?.token) return null

	const avatarUri = resolveAvatarUrl(
		previous.id,
		previous.avatar,
		previous.discriminator,
	)

	const safeTop = topOffset > 0 ? topOffset : (StatusBar.currentHeight ?? 24)

	const handleReturn = async () => {
		if (returning) return
		setReturning(true)
		try {
			const res = await restorePreviousProfile(storage)
			if (res.restored && res.profile) {
				if (!res.reloading) {
					notify(
						'KUROSWITCH_RETURNED',
						`Returned to @${res.profile.username}`,
						'success',
						'CircleCheckIcon',
					)
				}
			} else {
				notify(
					'KUROSWITCH_RETURN_ERR',
					'Could not restore previous session. Try again or restart Discord.',
					'critical',
					'CircleXIcon',
				)
			}
		} finally {
			setReturning(false)
		}
	}

	return (
		<View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
			<View
				pointerEvents="box-none"
				style={{
					position: 'absolute',
					top: safeTop + 8,
					left: 64,
					right: 12,
					alignItems: 'flex-end',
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
						maxWidth: '100%',
						gap: 7,
						backgroundColor: '#1E1F22',
						borderColor: 'rgba(255, 255, 255, 0.2)',
						borderWidth: 1,
						borderRadius: 999,
						paddingVertical: 6,
						paddingLeft: 7,
						paddingRight: 12,
						opacity: pressed || returning ? 0.78 : 1,
						elevation: 0,
						shadowColor: '#000000',
						shadowOpacity: 0.25,
						shadowRadius: 6,
						shadowOffset: { width: 0, height: 2 },
					})}
				>
					<Image
						source={{ uri: avatarUri }}
						style={{
							width: 22,
							height: 22,
							borderRadius: 11,
							flexShrink: 0,
						}}
					/>
					<Text
						variant="body-sm/semibold"
						numberOfLines={1}
						ellipsizeMode="tail"
						style={{ color: '#FFFFFF', flexShrink: 1 }}
					>
						{returning ? 'Returning...' : `← Back to @${previous.username}`}
					</Text>
				</Pressable>
			</View>
		</View>
	)
}
