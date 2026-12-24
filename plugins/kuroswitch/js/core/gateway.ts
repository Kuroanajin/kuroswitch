import { onFluxEventDispatched, Stores } from '@valenced/discord/flux'
import { getModules, lookupModule } from '@valenced/modules/finders'
import { withProps } from '@valenced/modules/finders/filters'
import { reloadApp } from '@valenced/modules/native/app'
import { formatSafeError } from './security'
import type { DiscordModules } from '@valenced/discord/types'

const API_BASE = 'https://discord.com/api/v9'
const VERIFY_TIMEOUT_MS = 12_000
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
	setToken?(token: string): void
}

interface LoginTokenModule {
	loginToken(token: string): Promise<void> | void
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
}

export type TokenVerifyResult =
	| { status: 'valid'; user: VerifiedDiscordUser }
	| { status: 'invalid'; message: string }
	| { status: 'ratelimited'; retryAfterMs: number; message: string }
	| { status: 'error'; message: string }

let cachedTokenMod: TokenStoreModule | undefined
let cachedLoginTokenMod: LoginTokenModule | undefined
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

function getLoginTokenModule(): LoginTokenModule | undefined {
	if (!cachedLoginTokenMod) {
		try {
			const [mod] = lookupModule(withProps<LoginTokenModule>('loginToken'))
			if (mod) cachedLoginTokenMod = mod
		} catch {}
	}
	return cachedLoginTokenMod
}

function waitForLoginTokenModule(
	timeoutMs = 5000,
): Promise<LoginTokenModule | undefined> {
	const existing = getLoginTokenModule()
	if (existing) return Promise.resolve(existing)

	return new Promise(resolve => {
		let settled = false
		let unsub: (() => void) | undefined

		const finish = (mod: LoginTokenModule | undefined) => {
			if (settled) return
			settled = true
			clearTimeout(timer)
			try {
				unsub?.()
			} catch {}
			if (mod) cachedLoginTokenMod = mod
			resolve(mod)
		}

		const timer = setTimeout(() => finish(getLoginTokenModule()), timeoutMs)

		try {
			const returnedUnsub = getModules(
				withProps<LoginTokenModule>('loginToken'),
				mod => {
					if (mod && typeof mod.loginToken === 'function') {
						finish(mod)
					}
				},
			)
			if (settled) {
				try {
					returnedUnsub?.()
				} catch {}
			} else {
				unsub = returnedUnsub
			}
		} catch {
			finish(undefined)
		}
	})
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
			const returnedUnsub = getModules(
				withProps<TokenSwitchModule>('switchAccountToken'),
				mod => {
					if (mod && typeof mod.switchAccountToken === 'function') {
						finish(mod)
					}
				},
			)
			if (settled) {
				try {
					returnedUnsub?.()
				} catch {}
			} else {
				unsub = returnedUnsub
			}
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

export function isBotTokenFormat(token: string | undefined): boolean {
	return Boolean(token && /^Bot\s+/i.test(token.trim()))
}

export async function switchToToken(
	token: string,
	waitForModule = false,
): Promise<boolean> {
	if (isBotTokenFormat(token)) {
		console.warn('[KuroSwitch] Blocked switch attempt with a bot token.')
		return false
	}
	try {
		const mod = waitForModule
			? await waitForSwitchTokenModule()
			: getSwitchTokenModule()
		if (typeof mod?.switchAccountToken === 'function') {
			await mod.switchAccountToken(token)
			return true
		}
		const loginMod = waitForModule
			? await waitForLoginTokenModule()
			: getLoginTokenModule()
		if (typeof loginMod?.loginToken === 'function') {
			await loginMod.loginToken(token)
			return true
		}
		console.error('[KuroSwitch] No token switch/login module available')
		return false
	} catch (error) {
		console.error(
			'[KuroSwitch] switchAccountToken failed:',
			formatSafeError(error),
		)
		return false
	}
}

/**
 * Signs in with a token preferring Discord's direct `loginToken` action over
 * `switchAccountToken`. This avoids Discord's multi-account switch error toast
 * ("Switch failed, sorry :(") when logging in from the logged-out Welcome /
 * Login screen or dropping the local session.
 */
export async function loginWithToken(
	token: string,
	waitForModule = false,
): Promise<boolean> {
	if (isBotTokenFormat(token)) {
		console.warn('[KuroSwitch] Blocked login attempt with a bot token.')
		return false
	}
	try {
		const loginMod = waitForModule
			? await waitForLoginTokenModule(3000)
			: getLoginTokenModule()
		if (typeof loginMod?.loginToken === 'function') {
			await loginMod.loginToken(token)
			return true
		}
	} catch (error) {
		console.warn(
			'[KuroSwitch] loginToken failed, trying fallback:',
			formatSafeError(error),
		)
	}

	return switchToToken(token, waitForModule)
}

/**
 * Waits until Discord actually finishes authenticating into `expectedUserId`
 * (via UserStore / CONNECTION_OPEN / LOGIN_SUCCESS), returning `true` only on
 * confirmed sign-in.
 */
export function waitForSessionSignIn(
	expectedUserId: string,
	timeoutMs = 5500,
): Promise<boolean> {
	const isSignedIn = () => {
		const user = getActiveUser()
		const token = getActiveToken()
		return Boolean(
			user?.id === expectedUserId && token && !isLocalResetPlaceholder(token),
		)
	}

	if (isSignedIn()) return Promise.resolve(true)

	return new Promise(resolve => {
		let settled = false
		const unsubs: Array<() => void> = []

		const finish = (ok: boolean) => {
			if (settled) return
			settled = true
			clearTimeout(timer)
			clearInterval(poll)
			for (const unsub of unsubs.splice(0)) {
				try {
					unsub()
				} catch {}
			}
			resolve(ok)
		}

		const check = () => {
			if (isSignedIn()) finish(true)
		}

		const timer = setTimeout(() => finish(isSignedIn()), timeoutMs)
		const poll = setInterval(check, 250)

		const userStore = getUserStore()
		if (userStore?.addChangeListener) {
			try {
				userStore.addChangeListener(check)
				unsubs.push(() => {
					try {
						userStore.removeChangeListener?.(check)
					} catch {}
				})
			} catch {}
		}

		try {
			unsubs.push(
				onFluxEventDispatched('CONNECTION_OPEN', payload => {
					setTimeout(check, 50)
					return payload
				}),
				onFluxEventDispatched('LOGIN_SUCCESS', payload => {
					setTimeout(check, 100)
					return payload
				}),
			)
		} catch {}
	})
}

/**
 * Last-resort restore when live `loginToken` / `switchAccountToken` cannot
 * reconnect from the Welcome screen: writes the token directly via TokenManager
 * and triggers a clean app reload.
 */
export function restoreTokenViaReload(token: string): boolean {
	if (isBotTokenFormat(token)) return false
	try {
		const tokenMod = getTokenModule()
		if (typeof tokenMod?.setToken !== 'function') return false
		tokenMod.setToken(token)
		setTimeout(() => triggerCleanReload(), 150)
		return true
	} catch (error) {
		console.error(
			'[KuroSwitch] restoreTokenViaReload failed:',
			formatSafeError(error),
		)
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
	return loginWithToken(LOCAL_RESET_PLACEHOLDER, false)
}

export function triggerCleanReload(): void {
	try {
		reloadApp()
	} catch (error) {
		console.error('[KuroSwitch] reloadApp failed:', formatSafeError(error))
	}
}

let cancelPendingReload: (() => void) | null = null

export function cancelScheduledReload(): void {
	if (cancelPendingReload) {
		cancelPendingReload()
		cancelPendingReload = null
	}
}

/**
 * Schedules a clean app reload after a token switch, waiting until Discord
 * emits LOGIN_SUCCESS / CONNECTION_OPEN (plus a brief persistence buffer)
 * or falling back after `maxWaitMs`. Cancels any previous pending reload and
 * aborts if the active token becomes empty/placeholder (failed switch).
 */
export function scheduleReloadAfterSwitch(
	expectedUserId?: string,
	maxWaitMs = 1500,
): void {
	cancelScheduledReload()

	let settled = false
	const unsubs: Array<() => void> = []
	let reloadDelayTimer: ReturnType<typeof setTimeout> | null = null

	const cleanupListeners = () => {
		clearTimeout(fallbackTimer)
		for (const unsub of unsubs.splice(0)) {
			try {
				unsub()
			} catch {}
		}
	}

	const abort = () => {
		settled = true
		cleanupListeners()
		if (reloadDelayTimer !== null) {
			clearTimeout(reloadDelayTimer)
			reloadDelayTimer = null
		}
	}

	const hasValidSessionForReload = () =>
		!isLocalResetPlaceholder(getActiveToken())

	const runReload = () => {
		if (settled) return
		settled = true
		cleanupListeners()
		if (!hasValidSessionForReload()) {
			cancelPendingReload = null
			return
		}
		reloadDelayTimer = setTimeout(() => {
			reloadDelayTimer = null
			cancelPendingReload = null
			if (hasValidSessionForReload()) {
				triggerCleanReload()
			}
		}, 350)
	}

	const fallbackTimer = setTimeout(runReload, maxWaitMs)
	cancelPendingReload = abort

	// If Discord already finished switching while storage was persisting,
	// trigger the short persistence buffer right away instead of waiting maxWaitMs.
	if (
		expectedUserId &&
		getActiveUser()?.id === expectedUserId &&
		hasValidSessionForReload()
	) {
		runReload()
		return
	}

	const handleAuthEvent = () => {
		if (!hasValidSessionForReload()) return
		const activeId = getActiveUser()?.id
		if (expectedUserId && activeId && activeId !== expectedUserId) return
		runReload()
	}

	try {
		unsubs.push(
			onFluxEventDispatched('LOGIN_SUCCESS', payload => {
				handleAuthEvent()
				return payload
			}),
			onFluxEventDispatched('CONNECTION_OPEN', payload => {
				handleAuthEvent()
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
		if (!Number.isNaN(index) && index >= 0) {
			return `https://cdn.discordapp.com/embed/avatars/${index}.png`
		}
	}
	if (id && /^\d+$/.test(id)) {
		try {
			const index = Number((BigInt(id) >> 22n) % 6n)
			return `https://cdn.discordapp.com/embed/avatars/${index}.png`
		} catch {}
	}
	return 'https://cdn.discordapp.com/embed/avatars/0.png'
}

async function fetchWithTimeout(
	url: string,
	init: RequestInit,
	timeoutMs = VERIFY_TIMEOUT_MS,
): Promise<Response> {
	if (typeof AbortController !== 'function') {
		return fetch(url, init)
	}
	const controller = new AbortController()
	const timer = setTimeout(() => controller.abort(), timeoutMs)
	try {
		return await fetch(url, { ...init, signal: controller.signal })
	} finally {
		clearTimeout(timer)
	}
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
	if (isBotTokenFormat(cleaned)) {
		return {
			status: 'invalid',
			message: 'Bot tokens are not supported. Use a Discord user token.',
		}
	}

	try {
		const res = await fetchWithTimeout(`${API_BASE}/users/@me`, {
			headers: {
				Authorization: cleaned,
				Accept: 'application/json',
			},
		})

		if (res.status === 429) {
			const body = (await res.json().catch(() => ({}))) as {
				retry_after?: number
			}
			const headerRetry = Number.parseFloat(
				res.headers?.get?.('retry-after') ?? '',
			)
			const retrySec =
				typeof body.retry_after === 'number' &&
				Number.isFinite(body.retry_after)
					? body.retry_after
					: Number.isFinite(headerRetry) && headerRetry > 0
						? headerRetry
						: 1.5
			return {
				status: 'ratelimited',
				retryAfterMs: Math.ceil(retrySec * 1000),
				message: 'Rate limited by Discord. Try again shortly.',
			}
		}

		if (res.status === 401) {
			return { status: 'invalid', message: 'Token is invalid or expired.' }
		}

		if (res.status === 403) {
			return {
				status: 'invalid',
				message: 'Account requires verification or token is restricted.',
			}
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

		if (data.bot) {
			return {
				status: 'invalid',
				message: 'Bot accounts are not supported on the Discord mobile client.',
			}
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
				token: cleaned,
			},
		}
	} catch (error) {
		const isAbort =
			error instanceof Error &&
			(error.name === 'AbortError' || error.message.includes('abort'))
		return {
			status: 'error',
			message: isAbort
				? 'Request timed out. Check your connection and try again.'
				: `Network error: ${formatSafeError(error)}`,
		}
	}
}
