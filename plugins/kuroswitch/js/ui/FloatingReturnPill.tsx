import { Design } from '@valenced/discord/design'
import { memo, useEffect, useRef, useState } from 'react'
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

interface ReturnTargetSnapshot {
	id: string
	username: string
	avatar: string | null
	discriminator: string
}

function selectReturnTarget(
	storage: JsonStorage<KuroSwitchConfig>,
): ReturnTargetSnapshot | null {
	const config = readConfig(storage)
	const previousId =
		config.pendingCaptureExcludeId ?? config.pendingReturnProfileId
	if (!config.pendingAutoCapture && !previousId) return null

	const previous = previousId ? config.profiles[previousId] : undefined
	if (!previous?.token) return null

	return {
		id: previous.id,
		username: previous.username,
		avatar: previous.avatar,
		discriminator: previous.discriminator,
	}
}

function sameReturnTarget(
	a: ReturnTargetSnapshot | null,
	b: ReturnTargetSnapshot | null,
): boolean {
	if (a === b) return true
	if (!a || !b) return false
	return (
		a.id === b.id &&
		a.username === b.username &&
		a.avatar === b.avatar &&
		a.discriminator === b.discriminator
	)
}

/**
 * Lightweight zero-overhead gate rendered beside Discord's root ToastContainer.
 * Subscribes selectively to return-pill fields only, and mounts ZERO store or
 * toast listeners while no Sign In / Sign Up or Reset Session return offer is
 * armed (99.9% of normal Discord usage).
 */
export const FloatingReturnPill = memo(function FloatingReturnPill({
	storage,
	topOffset = 0,
}: FloatingReturnPillProps) {
	const [target, setTarget] = useState<ReturnTargetSnapshot | null>(() =>
		selectReturnTarget(storage),
	)

	useEffect(() => {
		const sync = () => {
			const next = selectReturnTarget(storage)
			setTarget(prev => (sameReturnTarget(prev, next) ? prev : next))
		}
		sync()
		return storage.subscribe(sync)
	}, [storage])

	if (!target) return null

	return (
		<FloatingReturnPillActive
			storage={storage}
			topOffset={topOffset}
			previousId={target.id}
			previousUsername={target.username}
			previousAvatar={target.avatar}
			previousDiscriminator={target.discriminator}
		/>
	)
})

interface FloatingReturnPillActiveProps {
	storage: JsonStorage<KuroSwitchConfig>
	topOffset: number
	previousId: string
	previousUsername: string
	previousAvatar: string | null
	previousDiscriminator: string
}

function FloatingReturnPillActive({
	storage,
	topOffset,
	previousId,
	previousUsername,
	previousAvatar,
	previousDiscriminator,
}: FloatingReturnPillActiveProps) {
	useDiscordStores()
	const toastVisible = useToastVisible()

	const [returning, setReturning] = useState(false)
	const unmountedRef = useRef(false)

	useEffect(() => {
		unmountedRef.current = false
		return () => {
			unmountedRef.current = true
		}
	}, [])

	if (toastVisible) return null

	const activeUser = getActiveUser()
	const activeToken = getActiveToken()
	const isLoggedOut = !activeUser?.id || isLocalResetPlaceholder(activeToken)
	if (!isLoggedOut) return null

	const avatarUri = resolveAvatarUrl(
		previousId,
		previousAvatar,
		previousDiscriminator,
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
			if (!unmountedRef.current) setReturning(false)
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
					accessibilityLabel={`Back to ${previousUsername}`}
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
						{returning ? 'Returning...' : `← Back to @${previousUsername}`}
					</Text>
				</Pressable>
			</View>
		</View>
	)
}
