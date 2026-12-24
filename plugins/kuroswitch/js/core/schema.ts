export type ProfileHealth = 'unknown' | 'valid' | 'invalid' | 'error'

export interface Profile {
	id: string
	username: string
	discriminator: string
	avatar: string | null
	displayName: string
	/** Raw Discord user or bot token. */
	token: string
	addedAt: number
	updatedAt?: number
	isBot?: boolean
	/** Custom tag/note (e.g. "Main", "Gaming", "Dev"). */
	label?: string
	health?: ProfileHealth
	checkedAt?: number
}

export interface KuroSwitchConfig {
	profiles: Record<string, Profile>
	order: string[]
	/** Last active user ID before the most recent switch, used by YouBar Quick Flip. */
	lastActiveId: string | null
	/** When true, KuroSwitch automatically captures the next newly signed-in account. */
	pendingAutoCapture: boolean
	/** User ID that was active when auto-capture started, so it isn't re-captured before logout completes. */
	pendingCaptureExcludeId: string | null
	/** Epoch ms when native auth auto-capture was armed, used to detect cancelled restarts. */
	pendingAutoCaptureStartedAt: number | null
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
	lastActiveId: null,
	pendingAutoCapture: false,
	pendingCaptureExcludeId: null,
	pendingAutoCaptureStartedAt: null,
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

export interface MfaChallenge {
	ticket: string
	totp: boolean
	sms: boolean
	backup: boolean
}

export type MfaChannel = 'totp' | 'sms' | 'backup'

export type SignInOutcome =
	| {
			status: 'success'
			profile: Profile
			updated: boolean
			message: string
	  }
	| {
			status: 'mfa'
			challenge: MfaChallenge
			message: string
	  }
	| {
			status: 'error'
			message: string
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
