import { getAssetIdByName } from '@valenced/assets'
import { Design } from '@valenced/discord/design'
import { Image, View } from 'react-native'
import { resolveAvatarUrl } from '../core/gateway'
import type { Profile, ProfileHealth } from '../core/schema'

const { IconButton, Text } = Design

export function SheetCloseButton({ onPress }: { onPress: () => void }) {
	const icon = getAssetIdByName('CircleXIcon')
	if (icon == null) return null
	return (
		<IconButton
			size="sm"
			variant="tertiary"
			icon={icon}
			accessibilityLabel="Close"
			onPress={onPress}
		/>
	)
}

export function StatusBanner({
	kind,
	message,
}: {
	kind: 'error' | 'success'
	message: string
}) {
	const isError = kind === 'error'
	return (
		<View
			style={{
				backgroundColor: isError
					? 'rgba(242, 63, 66, 0.14)'
					: 'rgba(35, 165, 90, 0.14)',
				borderColor: isError
					? 'rgba(242, 63, 66, 0.4)'
					: 'rgba(35, 165, 90, 0.4)',
				borderWidth: 1,
				borderRadius: 10,
				padding: 12,
			}}
		>
			<Text
				variant="body-sm/medium"
				color={isError ? 'text-feedback-critical' : 'text-default'}
			>
				{message}
			</Text>
		</View>
	)
}

interface ProfileAvatarProps {
	id?: string
	avatar?: string | null
	discriminator?: string
	size?: number
	isActive?: boolean
	health?: ProfileHealth
}

export function ProfileAvatar({
	id,
	avatar,
	discriminator,
	size = 38,
	isActive = false,
	health,
}: ProfileAvatarProps) {
	const uri = resolveAvatarUrl(id, avatar, discriminator)
	const dotColor = isActive
		? '#23A55A'
		: health === 'invalid'
			? '#F23F42'
			: health === 'valid'
				? '#00A8FC'
				: null
	const dotSize = Math.max(10, Math.round(size * 0.3))

	return (
		<View style={{ width: size, height: size }}>
			<Image
				source={{ uri }}
				style={{
					width: size,
					height: size,
					borderRadius: size / 2,
				}}
			/>
			{dotColor ? (
				<View
					style={{
						position: 'absolute',
						right: -1,
						bottom: -1,
						width: dotSize,
						height: dotSize,
						borderRadius: dotSize / 2,
						backgroundColor: dotColor,
						borderWidth: 2,
						borderColor: '#1E1F22',
					}}
				/>
			) : null}
		</View>
	)
}

function TagPill({
	text,
	backgroundColor,
}: {
	text: string
	backgroundColor: string
}) {
	return (
		<View
			style={{
				backgroundColor,
				borderRadius: 5,
				paddingHorizontal: 6,
				paddingVertical: 1,
			}}
		>
			<Text
				variant="body-xs/semibold"
				style={{ color: '#FFFFFF', fontSize: 10 }}
			>
				{text}
			</Text>
		</View>
	)
}

export function ProfileHeadline({
	title,
	profile,
}: {
	title: string
	profile: Pick<Profile, 'isBot' | 'label' | 'health'>
}) {
	return (
		<View
			style={{
				flexDirection: 'row',
				alignItems: 'center',
				flexWrap: 'wrap',
				gap: 6,
			}}
		>
			<Text variant="heading-sm/semibold" color="text-default">
				{title}
			</Text>
			{profile.isBot && <TagPill text="BOT" backgroundColor="#5865F2" />}
			{profile.label ? (
				<TagPill text={profile.label} backgroundColor="#4E5058" />
			) : null}
			{profile.health === 'invalid' && (
				<TagPill text="EXPIRED" backgroundColor="#DA373C" />
			)}
		</View>
	)
}

export function describeProfile(profile: Profile, isActive: boolean): string {
	const segments: string[] = []
	if (isActive) {
		segments.push('Active')
	} else if (profile.health === 'valid') {
		segments.push('Verified')
	} else if (profile.health === 'invalid') {
		segments.push('Token expired')
	} else if (profile.health === 'error') {
		segments.push('Check failed')
	}

	segments.push(`@${profile.username}`)
	return segments.join(' • ')
}
