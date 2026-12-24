const DISCORD_TOKEN_PATTERN =
	/(?:Bot\s+)?[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{20,}/g

/**
 * Overwrites typed-array buffers with zeroes to reduce lifetime of sensitive
 * key material or intermediate cryptographic state in memory.
 */
export function zeroBytes(
	...buffers: Array<Uint8Array | Uint32Array | null | undefined>
): void {
	for (const buf of buffers) {
		if (buf) buf.fill(0)
	}
}

/**
 * Redacts Discord token-shaped substrings from text before logging or display.
 */
export function redactSensitiveText(input: string): string {
	return input.replace(DISCORD_TOKEN_PATTERN, '[REDACTED]')
}

/**
 * Formats an unknown error safely with token-shaped values redacted.
 */
export function formatSafeError(error: unknown): string {
	const raw = error instanceof Error ? error.message : String(error)
	return redactSensitiveText(raw)
}
