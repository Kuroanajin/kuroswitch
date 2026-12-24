import { onFluxEventDispatched, Stores } from '@valenced/discord/flux'
import { getModules, lookupModule } from '@valenced/modules/finders'
import { withProps } from '@valenced/modules/finders/filters'
import { reloadApp } from '@valenced/modules/native/app'
import type { DiscordModules } from '@valenced/discord/types'
import type { MfaChallenge, MfaChannel } from './schema'

const API_BASE = 'https://discord.com/api/v9'
const LOCAL_RESET_PLACEHOLDER =
	'MTAwMDAwMDAwMDAwMDAwMDAw.KS0000.kuroswitch_local_session_reset'

export interface ActiveDiscordUser {
	id: string
	username: string
	discriminator?: string
	avatar?: string | null
	globalName?: string | null
}

export interface UserStoreShape {
	getCurrentUser(): ActiveDiscordUser | undefined
}

interface TokenStoreModule {
	getToken(): string | undefined
}

interface TokenSwitchModule {
	switchAccountToken(token: string): Promise<void> | void
}

export interface VerifiedDiscordUser {
	id: string
	username: string
	discriminator: string
	avatar: string | null
	displayName: string
	token: string
	isBot: boolean
}

export type TokenVerifyResult =
	| { status: 'valid'; user: VerifiedDiscordUser }
	| { status: 'invalid'; message: string }
	| { status: 'ratelimited'; retryAfterMs: number; message: string }
	| { status: 'error'; message: string }

export type PasswordSignInResponse =
	| { status: 'token'; token: string }
	| { status: 'mfa'; challenge: MfaChallenge }
	| { status: 'error'; message: string }

let cachedTokenMod: TokenStoreModule | undefined
let cachedSwitchTokenMod: TokenSwitchModule | undefined

function getTokenModule(): TokenStoreModule | undefined {
	if (!cachedTokenMod) {
		try {
			const [mod] = lookupModule(withProps<TokenStoreModule>('getToken'))
			if (mod) cachedTokenMod = mod
		} catch {}
	}
	return cachedTokenMod
}

function getSwitchTokenModule(): TokenSwitchModule | undefined {
	if (!cachedSwitchTokenMod) {
		try {
			const [mod] = lookupModule(
				withProps<TokenSwitchModule>('switchAccountToken'),
			)
			if (mod) cachedSwitchTokenMod = mod
		} catch {}
	}
	return cachedSwitchTokenMod
}

/**
 * Resolves `switchAccountToken` immediately if already initialized, or waits
 * for Discord to initialize it lazily (e.g. cold boot on the Auth screen).
 */
export function waitForSwitchTokenModule(
	timeoutMs = 8000,
): Promise<TokenSwitchModule | undefined> {
	const existing = getSwitchTokenModule()
	if (existing) return Promise.resolve(existing)

	return new Promise(resolve => {
		let settled = false
		let unsub: (() => void) | undefined

		const finish = (mod: TokenSwitchModule | undefined) => {
			if (settled) return
			settled = true
			clearTimeout(timer)
			try {
				unsub?.()
			} catch {}
			if (mod) cachedSwitchTokenMod = mod
			resolve(mod)
		}

		const timer = setTimeout(() => finish(getSwitchTokenModule()), timeoutMs)

		try {
			unsub = getModules(
				withProps<TokenSwitchModule>('switchAccountToken'),
				mod => {
					if (mod && typeof mod.switchAccountToken === 'function') {
						finish(mod)
					}
				},
			)
		} catch {
			finish(undefined)
		}
	})
}

export function getUserStore():
	| DiscordModules.Flux.Store<UserStoreShape>
	| undefined {
	return Stores.UserStore as
		| DiscordModules.Flux.Store<UserStoreShape>
		| undefined
}

export function getActiveUser(): ActiveDiscordUser | undefined {
	try {
		return getUserStore()?.getCurrentUser?.()
	} catch {
		return undefined
	}
}

export function getActiveToken(): string | undefined {
	try {
		return getTokenModule()?.getToken?.()
	} catch {
		return undefined
	}
}

export async function switchToToken(
	token: string,
	waitForModule = false,
): Promise<boolean> {
	try {
		const mod = waitForModule
			? await waitForSwitchTokenModule()
			: getSwitchTokenModule()
		if (typeof mod?.switchAccountToken !== 'function') {
			console.error('[KuroSwitch] switchAccountToken module unavailable')
			return false
		}
		await mod.switchAccountToken(token)
		return true
	} catch (error) {
		console.error('[KuroSwitch] switchAccountToken failed:', error)
		return false
	}
}

export function isLocalResetPlaceholder(token: string | undefined): boolean {
	return !token || token === LOCAL_RESET_PLACEHOLDER
}

/**
 * Drops only the active local session without calling Discord's server-side logout
 * endpoint, keeping saved tokens valid for switching back later.
 */
export async function resetLocalSession(): Promise<boolean> {
	return switchToToken(LOCAL_RESET_PLACEHOLDER)
}

export function triggerCleanReload(): void {
	try {
		reloadApp()
	} catch (error) {
		console.error('[KuroSwitch] reloadApp failed:', error)
	}
}

/**
 * Schedules a clean app reload after a token switch, waiting until Discord
 * emits LOGIN_SUCCESS / CONNECTION_OPEN (plus a brief persistence buffer)
 * or falling back after `maxWaitMs`.
 */
export function scheduleReloadAfterSwitch(maxWaitMs = 1500): void {
	let fired = false
	const unsubs: Array<() => void> = []

	const runReload = () => {
		if (fired) return
		fired = true
		clearTimeout(fallbackTimer)
		for (const unsub of unsubs) {
			try {
				unsub()
			} catch {}
		}
		setTimeout(() => triggerCleanReload(), 350)
	}

	const fallbackTimer = setTimeout(runReload, maxWaitMs)

	try {
		unsubs.push(
			onFluxEventDispatched('LOGIN_SUCCESS', payload => {
				runReload()
				return payload
			}),
			onFluxEventDispatched('CONNECTION_OPEN', payload => {
				runReload()
				return payload
			}),
		)
	} catch {}
}

export function resolveAvatarUrl(
	id: string | undefined,
	avatar: string | null | undefined,
	discriminator?: string,
): string {
	if (id && avatar) {
		const ext = avatar.startsWith('a_') ? 'gif' : 'png'
		return `https://cdn.discordapp.com/avatars/${id}/${avatar}.${ext}?size=80`
	}
	if (discriminator && discriminator !== '0') {
		const index = Number.parseInt(discriminator, 10) % 5
		if (!Number.isNaN(index)) {
			return `https://cdn.discordapp.com/embed/avatars/${index}.png`
		}
	}
	if (id) {
		try {
			const index = Number((BigInt(id) >> 22n) % 6n)
			return `https://cdn.discordapp.com/embed/avatars/${index}.png`
		} catch {}
	}
	return 'https://cdn.discordapp.com/embed/avatars/0.png'
}

export async function verifyToken(
	rawToken: string,
): Promise<TokenVerifyResult> {
	const cleaned = rawToken
		.trim()
		.replace(/^["'`]+|["'`]+$/g, '')
		.trim()
	if (!cleaned) {
		return { status: 'invalid', message: 'Provide a non-empty token.' }
	}

	let isBot = cleaned.startsWith('Bot ')
	let authHeader = cleaned

	try {
		let res = await fetch(`${API_BASE}/users/@me`, {
			headers: {
				Authorization: authHeader,
				'Content-Type': 'application/json',
			},
		})

		if (res.status === 401 && !isBot) {
			const botAttempt = await fetch(`${API_BASE}/users/@me`, {
				headers: {
					Authorization: `Bot ${cleaned}`,
					'Content-Type': 'application/json',
				},
			})
			if (botAttempt.ok) {
				res = botAttempt
				isBot = true
				authHeader = `Bot ${cleaned}`
			}
		}

		if (res.status === 429) {
			const body = (await res.json().catch(() => ({}))) as {
				retry_after?: number
			}
			const retrySec =
				typeof body.retry_after === 'number' ? body.retry_after : 1.5
			return {
				status: 'ratelimited',
				retryAfterMs: Math.ceil(retrySec * 1000),
				message: 'Rate limited by Discord. Try again shortly.',
			}
		}

		if (res.status === 401 || res.status === 403) {
			return { status: 'invalid', message: 'Token is invalid or expired.' }
		}

		if (!res.ok) {
			return {
				status: 'error',
				message: `Discord API responded with HTTP ${res.status}.`,
			}
		}

		const data = (await res.json()) as {
			id?: string
			username?: string
			discriminator?: string
			avatar?: string | null
			global_name?: string | null
			bot?: boolean
		}

		if (!data.id || !data.username) {
			return {
				status: 'error',
				message: 'Malformed user response from Discord.',
			}
		}

		return {
			status: 'valid',
			user: {
				id: data.id,
				username: data.username,
				discriminator: data.discriminator || '0',
				avatar: data.avatar ?? null,
				displayName: data.global_name || data.username,
				token: authHeader,
				isBot: isBot || Boolean(data.bot),
			},
		}
	} catch (error) {
		return {
			status: 'error',
			message: `Network error: ${error instanceof Error ? error.message : String(error)}`,
		}
	}
}

function extractApiError(
	data: Record<string, unknown>,
	fallback: string,
): string {
	if (data.errors && typeof data.errors === 'object') {
		const collected: string[] = []
		const walk = (prefix: string, node: unknown) => {
			if (!node || typeof node !== 'object') return
			const record = node as Record<string, unknown>
			if (Array.isArray(record._errors)) {
				for (const entry of record._errors) {
					const msg = (entry as { message?: unknown })?.message
					if (typeof msg === 'string' && msg) {
						collected.push(prefix ? `${prefix}: ${msg}` : msg)
					}
				}
			}
			for (const [key, value] of Object.entries(record)) {
				if (key === '_errors') continue
				walk(prefix ? `${prefix}.${key}` : key, value)
			}
		}
		walk('', data.errors)
		if (collected.length > 0) return collected.join(' | ')
	}
	if (typeof data.message === 'string' && data.message) {
		return data.message
	}
	return fallback
}

export async function signInWithPassword(
	login: string,
	password: string,
): Promise<PasswordSignInResponse> {
	const cleanLogin = login.trim()
	const cleanPassword = password.trim()
	if (!cleanLogin || !cleanPassword) {
		return { status: 'error', message: 'Enter both email/phone and password.' }
	}

	try {
		const res = await fetch(`${API_BASE}/auth/login`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				login: cleanLogin,
				password: cleanPassword,
				undelete: false,
				login_source: null,
				gift_code_sku_id: null,
			}),
		})

		const data = (await res.json().catch(() => ({}))) as Record<string, unknown>

		if (typeof data.token === 'string' && data.token) {
			return { status: 'token', token: data.token }
		}

		if (data.mfa && typeof data.ticket === 'string' && data.ticket) {
			return {
				status: 'mfa',
				challenge: {
					ticket: data.ticket,
					totp: data.totp !== false,
					sms: Boolean(data.sms),
					backup: data.backup !== false,
				},
			}
		}

		if (data.captcha_key || data.captcha_sitekey) {
			return {
				status: 'error',
				message:
					'Discord required a CAPTCHA. Sign in normally and tap "Capture Active Session", or add by token.',
			}
		}

		return {
			status: 'error',
			message: extractApiError(
				data,
				'Sign-in failed. Verify your credentials.',
			),
		}
	} catch (error) {
		return {
			status: 'error',
			message: `Sign-in failed: ${error instanceof Error ? error.message : String(error)}`,
		}
	}
}

export async function verifyMfaChallenge(
	channel: MfaChannel,
	ticket: string,
	rawCode: string,
): Promise<
	{ status: 'token'; token: string } | { status: 'error'; message: string }
> {
	const code =
		channel === 'backup'
			? rawCode.trim().replace(/[\s-]+/g, '')
			: rawCode.trim().replace(/\s+/g, '')

	if (!code) {
		return { status: 'error', message: 'Enter your verification code.' }
	}

	try {
		const res = await fetch(`${API_BASE}/auth/mfa/${channel}`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				code,
				ticket,
				login_source: null,
				gift_code_sku_id: null,
			}),
		})

		const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
		if (res.ok && typeof data.token === 'string' && data.token) {
			return { status: 'token', token: data.token }
		}

		return {
			status: 'error',
			message: extractApiError(data, 'Invalid or expired 2FA code.'),
		}
	} catch (error) {
		return {
			status: 'error',
			message: `2FA verification failed: ${error instanceof Error ? error.message : String(error)}`,
		}
	}
}

export async function requestSmsMfa(
	ticket: string,
): Promise<{ success: boolean; message: string }> {
	try {
		const res = await fetch(`${API_BASE}/auth/mfa/sms/send`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ ticket }),
		})
		const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
		if (res.ok) {
			const phone = typeof data.phone === 'string' ? ` (${data.phone})` : ''
			return { success: true, message: `SMS code sent${phone}.` }
		}
		return {
			success: false,
			message: extractApiError(data, 'Could not send SMS code.'),
		}
	} catch (error) {
		return {
			success: false,
			message: `SMS request failed: ${error instanceof Error ? error.message : String(error)}`,
		}
	}
}
