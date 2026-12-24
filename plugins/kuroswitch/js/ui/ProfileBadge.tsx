import { getAssetIdByName } from '@valenced/assets'
import { Design } from '@valenced/discord/design'
import { Image, Pressable, View } from 'react-native'
import { resolveAvatarUrl } from '../core/gateway'
import { formatRelativeTime } from '../core/profileState'
import { TAG_COLORS } from '../core/schema'
import type { Profile, ProfileHealth, ProfileSortMode } from '../core/schema'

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
	profile: Pick<Profile, 'isBot' | 'label' | 'labelColor' | 'health'>
}) {
	const tagBg =
		profile.labelColor && profile.labelColor in TAG_COLORS
			? TAG_COLORS[profile.labelColor]
			: TAG_COLORS.slate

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
				<TagPill text={profile.label} backgroundColor={tagBg} />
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
	} else if (profile.health === 'invalid') {
		segments.push('Token expired')
	} else if (profile.health === 'error') {
		segments.push('Check failed')
	} else if (profile.health === 'valid') {
		segments.push('Verified')
	}

	if (!isActive) {
		const ago = formatRelativeTime(profile.lastUsedAt)
		if (ago) segments.push(ago)
	}

	segments.push(`@${profile.username}`)
	return segments.join(' • ')
}

const SORT_OPTIONS: Array<{ value: ProfileSortMode; label: string }> = [
	{ value: 'manual', label: 'Manual' },
	{ value: 'recent', label: 'Recent' },
	{ value: 'alpha', label: 'A–Z' },
]

export function SortModeBar({
	value,
	onChange,
}: {
	value: ProfileSortMode
	onChange: (next: ProfileSortMode) => void
}) {
	return (
		<View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
			<Text
				variant="body-xs/semibold"
				color="text-muted"
				style={{ marginRight: 2 }}
			>
				Sort:
			</Text>
			{SORT_OPTIONS.map(option => {
				const selected = value === option.value
				return (
					<Pressable
						key={option.value}
						accessibilityRole="button"
						accessibilityState={{ selected }}
						onPress={() => {
							if (!selected) onChange(option.value)
						}}
						style={({ pressed }) => ({
							paddingHorizontal: 10,
							paddingVertical: 5,
							borderRadius: 999,
							backgroundColor: selected
								? '#5865F2'
								: 'rgba(255, 255, 255, 0.08)',
							opacity: pressed ? 0.78 : 1,
						})}
					>
						<Text
							variant="body-xs/semibold"
							style={{ color: selected ? '#FFFFFF' : '#B5BAC1' }}
						>
							{option.label}
						</Text>
					</Pressable>
				)
			})}
		</View>
	)
}
