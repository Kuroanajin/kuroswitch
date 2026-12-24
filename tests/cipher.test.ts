import { describe, expect, it } from 'bun:test'
import { createHash, createHmac, pbkdf2Sync } from 'node:crypto'
import {
	base64ToBytes,
	bytesToBase64,
	decryptVault,
	decryptVaultAsync,
	encryptVault,
	encryptVaultAsync,
	hashPinAsync,
	hmacSha256,
	pbkdf2Sha256,
	pbkdf2Sha256Async,
	sha256,
	utf8Decode,
	utf8Encode,
	verifyPinAsync,
} from '../plugins/kuroswitch/js/core/cipher'
import {
	formatSafeError,
	redactSensitiveText,
	zeroBytes,
} from '../plugins/kuroswitch/js/core/security'

function toHex(bytes: Uint8Array): string {
	return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
}

describe('KuroSwitch cipher (midstate-accelerated & Hermes-safe)', () => {
	it('matches NIST & Node SHA-256 across padding boundaries (0, 3, 55, 56, 63, 64, 65, 130 bytes)', () => {
		const lengths = [0, 3, 55, 56, 63, 64, 65, 128, 130]
		for (const len of lengths) {
			const input = 'a'.repeat(len)
			const expected = createHash('sha256').update(input, 'utf8').digest('hex')
			expect(toHex(sha256(utf8Encode(input)))).toBe(expected)
		}
	})

	it('matches RFC 4231 HMAC-SHA256 for short and >64-byte keys', () => {
		const shortKey = new Uint8Array(20).fill(0x0b)
		expect(toHex(hmacSha256(shortKey, utf8Encode('Hi There')))).toBe(
			'b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7',
		)

		const longKey = new Uint8Array(131).fill(0xaa)
		const data = utf8Encode(
			'Test Using Larger Than Block-Size Key - Hash Key First',
		)
		const expected = createHmac('sha256', longKey).update(data).digest('hex')
		expect(toHex(hmacSha256(longKey, data))).toBe(expected)
	})

	it('matches RFC 6070 PBKDF2-HMAC-SHA256 in both sync and chunked async modes', async () => {
		const pass = utf8Encode('password')
		const salt = utf8Encode('salt')

		const syncDk = pbkdf2Sha256(pass, salt, 2, 32)
		expect(toHex(syncDk)).toBe(
			'ae4d0c95af6b46d32d0adff928f06dd02a303f8ef3c251dfd6e2d85a95474c43',
		)

		// Verify RFC 6070 4096-iteration vector and non-32-byte key lengths against Node crypto
		const expected4096 = pbkdf2Sync(
			'password',
			'salt',
			4096,
			32,
			'sha256',
		).toString('hex')
		expect(toHex(pbkdf2Sha256(pass, salt, 4096, 32))).toBe(expected4096)

		// Verify multi-chunk (>1000 iterations) async equivalence + >64-byte password
		const longPass = utf8Encode('p'.repeat(90))
		const longSalt = utf8Encode('0123456789abcdef')
		const expectedNode64 = pbkdf2Sync(
			longPass,
			longSalt,
			2500,
			64,
			'sha256',
		).toString('hex')
		const sync2500 = pbkdf2Sha256(longPass, longSalt, 2500, 64)
		const async2500 = await pbkdf2Sha256Async(longPass, longSalt, 2500, 64)
		expect(toHex(sync2500)).toBe(expectedNode64)
		expect(toHex(async2500)).toBe(expectedNode64)

		// Verify single-iteration and non-block-aligned output lengths (20 bytes)
		const expected20 = pbkdf2Sync('k', 's', 1, 20, 'sha256').toString('hex')
		expect(toHex(pbkdf2Sha256(utf8Encode('k'), utf8Encode('s'), 1, 20))).toBe(
			expected20,
		)
	})

	it('round-trips UTF-8 strings (including 4-byte emoji & >4096-char payloads) and Base64', () => {
		for (const sample of [
			'',
			'a',
			'ab',
			'abc',
			'KuroSwitch 🔐 日本語 — café — 🚀✨',
			'KuroSwitch🔥'.repeat(600),
		]) {
			const encoded = utf8Encode(sample)
			expect(utf8Decode(encoded)).toBe(sample)
			expect(utf8Decode(base64ToBytes(bytesToBase64(encoded)))).toBe(sample)
		}

		// Malformed or truncated UTF-8 yields replacement chars instead of throwing
		expect(utf8Decode(new Uint8Array([0xc2]))).toBe('\ufffd')
		expect(utf8Decode(new Uint8Array([0xe2, 0x82]))).toBe('\ufffd')
		expect(utf8Decode(new Uint8Array([0xf0, 0x9f, 0x94]))).toBe('\ufffd')
		expect(utf8Decode(new Uint8Array([0xff, 0x41]))).toBe('\ufffdA')

		// Strict Base64 validation rejects misplaced padding and invalid bytes
		expect(base64ToBytes('')).toEqual(new Uint8Array(0))
		expect(() => base64ToBytes('abc')).toThrow('Invalid base64 payload')
		expect(() => base64ToBytes('====')).toThrow('Invalid base64 character')
		expect(() => base64ToBytes('A=AA')).toThrow('Invalid base64 character')
		expect(() => base64ToBytes('AA=A')).toThrow('Invalid base64 character')
		expect(() => base64ToBytes('AA==AA==')).toThrow('Invalid base64 character')
		expect(() => base64ToBytes('AB$D')).toThrow('Invalid base64 character')
	})

	it('cross-decrypts sync and async encrypted vaults cleanly', async () => {
		const payload = JSON.stringify({
			profiles: [
				{
					id: '123456789012345678',
					username: 'kuroana',
					token: 'abc.def.ghi',
					label: 'Main 🔥',
				},
			],
			order: ['123456789012345678'],
		})

		const envAsync = await encryptVaultAsync(payload, 'kuro-pass-2026', 2500)
		const envSync = encryptVault(payload, 'kuro-pass-2026', 2500)

		expect(envAsync.format).toBe('kuroswitch-backup')
		expect(envAsync.ciphertext).not.toBe(envSync.ciphertext)
		expect(decryptVault(envAsync, 'kuro-pass-2026')).toBe(payload)
		expect(await decryptVaultAsync(envSync, 'kuro-pass-2026')).toBe(payload)
	})

	it('rejects wrong password and any bit tamper in ciphertext, salt, nonce, or MAC', async () => {
		const env = await encryptVaultAsync('{"profiles":[]}', 'secret-key', 2000)

		await expect(decryptVaultAsync(env, 'wrong-key')).rejects.toThrow(
			'Incorrect password or corrupted backup',
		)

		const flipFirstBit = (b64: string) => {
			const bytes = base64ToBytes(b64)
			bytes[0] ^= 0x01
			return bytesToBase64(bytes)
		}

		for (const field of ['ciphertext', 'mac', 'salt', 'nonce'] as const) {
			const tampered = { ...env, [field]: flipFirstBit(env[field]) }
			await expect(decryptVaultAsync(tampered, 'secret-key')).rejects.toThrow(
				'Incorrect password or corrupted backup',
			)
		}
	})

	it('hashes and verifies local PIN codes with random salts and constant-time checks', async () => {
		const digestA = await hashPinAsync('2580', 1500)
		const digestB = await hashPinAsync('2580', 1500)

		expect(digestA).not.toBe(digestB)
		expect(await verifyPinAsync('2580', digestA)).toBe(true)
		expect(await verifyPinAsync(' 2580 ', digestA)).toBe(true)
		expect(await verifyPinAsync('0000', digestA)).toBe(false)
		expect(await verifyPinAsync('2580', 'invalid-digest')).toBe(false)
		const badIterDigest = digestA.replace(/^v1:\d+:/, 'v1:1500abc:')
		expect(await verifyPinAsync('2580', badIterDigest)).toBe(false)
	})

	it('zeroes typed-array buffers and redacts Discord tokens from log/error strings', () => {
		const buf = new Uint8Array([1, 2, 3, 4])
		const words = new Uint32Array([0xdeadbeef, 0xcafebabe])
		zeroBytes(buf, words)
		expect(Array.from(buf)).toEqual([0, 0, 0, 0])
		expect(Array.from(words)).toEqual([0, 0])

		const fakeUserToken =
			'MTAwMDAwMDAwMDAwMDAwMDAw.G12345.abcdefghijklmnopqrstuvwxyz0123456789'
		const fakeBotToken = `Bot ${fakeUserToken}`
		expect(redactSensitiveText(`Auth failed for ${fakeUserToken}!`)).toBe(
			'Auth failed for [REDACTED]!',
		)
		expect(redactSensitiveText(`Header=${fakeBotToken}`)).toBe(
			'Header=[REDACTED]',
		)
		expect(formatSafeError(new Error(`Rejected ${fakeUserToken}`))).toBe(
			'Rejected [REDACTED]',
		)
		expect(redactSensitiveText('Normal message v1.2.1')).toBe(
			'Normal message v1.2.1',
		)
	})
})
