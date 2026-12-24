import { onFluxEventDispatched, Stores } from '@valenced/discord/flux'
import { getModules, lookupModule } from '@valenced/modules/finders'
import { withProps } from '@valenced/modules/finders/filters'
import { reloadApp } from '@valenced/modules/native/app'
import type { DiscordModules } from '@valenced/discord/types'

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
