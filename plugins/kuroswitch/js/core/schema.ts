export type ProfileHealth = 'unknown' | 'valid' | 'invalid' | 'error'

export type ProfileSortMode = 'manual' | 'recent' | 'alpha'

export const TAG_COLORS = {
	slate: '#4E5058',
	blurple: '#5865F2',
	green: '#23A55A',
	amber: '#D99B26',
	crimson: '#DA373C',
	violet: '#9B59B6',
	cyan: '#00A8FC',
} as const

export type TagColorKey = keyof typeof TAG_COLORS

export const TAG_COLOR_KEYS = Object.keys(TAG_COLORS) as TagColorKey[]

export interface Profile {
	id: string
	username: string
	discriminator: string
	avatar: string | null
	displayName: string
	/** Raw Discord user account token. */
	token: string
	addedAt: number
	updatedAt?: number
	/** Epoch ms when this account was last active or switched to. */
	lastUsedAt?: number
	/** Custom tag (e.g. "Main", "Gaming", "Dev"). */
	label?: string
	/** Optional pill accent color for the custom tag. */
	labelColor?: TagColorKey
	/** Optional private note included in encrypted backups. */
	memo?: string
	health?: ProfileHealth
	checkedAt?: number
}

export interface KuroSwitchConfig {
	profiles: Record<string, Profile>
	order: string[]
	sortMode: ProfileSortMode
	/** Last active user ID before the most recent switch, used by YouBar Quick Flip. */
	lastActiveId: string | null
	/** When true, KuroSwitch automatically captures the next newly signed-in account. */
	pendingAutoCapture: boolean
	/** User ID that was active when auto-capture started, so it isn't re-captured before logout completes. */
	pendingCaptureExcludeId: string | null
	/** Epoch ms when native auth auto-capture was armed, used to detect cancelled restarts. */
	pendingAutoCaptureStartedAt: number | null
	/** Saved profile ID offered by the floating return pill after Reset Session. */
	pendingReturnProfileId: string | null
	/** Salted PBKDF2-SHA256 digest for optional local PIN lock, or null if disabled. */
	pinDigest: string | null
	autoSyncActiveProfile: boolean
	autoClearClipboard: boolean
	verifyBeforeSwitch: boolean
	youBarShortcut: boolean
	holdProfileTabForKuroSwitch: boolean
	rememberLastProfile: boolean
	cleanReloadOnSwitch: boolean
	isolateNotifications: boolean
	diskMirror: boolean
	preferUsername: boolean
	confirmRemoval: boolean
	allowRawTokenAccess: boolean
}

export const DefaultConfig: KuroSwitchConfig = {
	profiles: {},
	order: [],
	sortMode: 'manual',
	lastActiveId: null,
	pendingAutoCapture: false,
	pendingCaptureExcludeId: null,
	pendingAutoCaptureStartedAt: null,
	pendingReturnProfileId: null,
	pinDigest: null,
	autoSyncActiveProfile: true,
	autoClearClipboard: true,
	verifyBeforeSwitch: false,
	youBarShortcut: true,
	holdProfileTabForKuroSwitch: true,
	rememberLastProfile: true,
	cleanReloadOnSwitch: true,
	isolateNotifications: true,
	diskMirror: true,
	preferUsername: false,
	confirmRemoval: true,
	allowRawTokenAccess: false,
}

export interface ProfileMutationResult {
	success: boolean
	updated?: boolean
	profile?: Profile
	message: string
}

export interface BackupPayload {
	profiles: Profile[]
	order: string[]
}

export interface EncryptedVaultEnvelope {
	format: 'kuroswitch-backup'
	version: 1
	encrypted: true
	kdf: 'pbkdf2-sha256'
	iterations: number
	cipher: 'hmac-sha256-ctr'
	salt: string
	nonce: string
	ciphertext: string
	mac: string
	exportedAt: number
}

export interface PlainVaultEnvelope {
	format: 'kuroswitch-backup'
	version: 1
	encrypted: false
	profiles: Profile[]
	order: string[]
	exportedAt: number
}

export type BackupFormat = 'encrypted' | 'plain' | 'generic-json' | 'invalid'

export interface ImportSummary {
	success: boolean
	imported: number
	updated: number
	skipped: number
	message: string
}

export interface BulkCheckProgress {
	completed: number
	total: number
	username: string
}

export interface BulkCheckSummary {
	valid: number
	invalid: number
	error: number
	cancelled: boolean
}
