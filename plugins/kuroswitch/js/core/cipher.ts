import { zeroBytes } from './security'
import type { EncryptedVaultEnvelope } from './schema'

const BACKUP_FORMAT = 'kuroswitch-backup' as const
const DEFAULT_ITERATIONS = 10_000
const MIN_ITERATIONS = 1_000
const MAX_ITERATIONS = 500_000
const CHUNK_ITERATIONS = 1_000
const SALT_BYTES = 16
const NONCE_BYTES = 16

const SHA256_IV = new Uint32Array([
	0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
	0x1f83d9ab, 0x5be0cd19,
])

const SHA256_K = new Uint32Array([
	0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
	0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
	0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
	0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
	0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
	0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
	0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
	0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
	0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
	0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
	0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

const BASE64_ALPHABET =
	'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

const BASE64_DECODE_TABLE = new Int8Array(128).fill(-1)
for (let i = 0; i < BASE64_ALPHABET.length; i++) {
	BASE64_DECODE_TABLE[BASE64_ALPHABET.charCodeAt(i)] = i
}

const MAC_DOMAIN = utf8Encode('kuroswitch:backup:v1:mac')

let prngCounter = 0

export function utf8Encode(str: string): Uint8Array {
	const out: number[] = []
	for (let i = 0; i < str.length; i++) {
		let cp = str.charCodeAt(i)
		if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < str.length) {
			const low = str.charCodeAt(i + 1)
			if (low >= 0xdc00 && low <= 0xdfff) {
				cp = 0x10000 + ((cp - 0xd800) << 10) + (low - 0xdc00)
				i++
			}
		}
		if (cp < 0x80) {
			out.push(cp)
		} else if (cp < 0x800) {
			out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f))
		} else if (cp < 0x10000) {
			out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f))
		} else {
			out.push(
				0xf0 | (cp >> 18),
				0x80 | ((cp >> 12) & 0x3f),
				0x80 | ((cp >> 6) & 0x3f),
				0x80 | (cp & 0x3f),
			)
		}
	}
	return new Uint8Array(out)
}

export function utf8Decode(bytes: Uint8Array): string {
	const parts: string[] = []
	const chunk: number[] = []
	const flush = () => {
		if (chunk.length > 0) {
			parts.push(String.fromCharCode(...chunk))
			chunk.length = 0
		}
	}

	let i = 0
	const len = bytes.length
	while (i < len) {
		const b0 = bytes[i++]
		if (b0 < 0x80) {
			chunk.push(b0)
		} else if ((b0 & 0xe0) === 0xc0 && i < len) {
			const b1 = bytes[i++] & 0x3f
			chunk.push(((b0 & 0x1f) << 6) | b1)
		} else if ((b0 & 0xf0) === 0xe0 && i + 1 < len) {
			const b1 = bytes[i++] & 0x3f
			const b2 = bytes[i++] & 0x3f
			chunk.push(((b0 & 0x0f) << 12) | (b1 << 6) | b2)
		} else if ((b0 & 0xf8) === 0xf0 && i + 2 < len) {
			const b1 = bytes[i++] & 0x3f
			const b2 = bytes[i++] & 0x3f
			const b3 = bytes[i++] & 0x3f
			const cp = (((b0 & 0x07) << 18) | (b1 << 12) | (b2 << 6) | b3) - 0x10000
			if (cp >= 0 && cp <= 0xfffff) {
				chunk.push(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff))
			} else {
				chunk.push(0xfffd)
			}
		} else {
			chunk.push(0xfffd)
			while (i < len && (bytes[i] & 0xc0) === 0x80) i++
		}
		if (chunk.length >= 2048) flush()
	}
	flush()
	return parts.join('')
}

export function bytesToBase64(bytes: Uint8Array): string {
	const len = bytes.length
	if (len === 0) return ''
	const parts: string[] = []
	let buf = ''
	for (let i = 0; i < len; i += 3) {
		const b0 = bytes[i]
		const has1 = i + 1 < len
		const has2 = i + 2 < len
		const b1 = has1 ? bytes[i + 1] : 0
		const b2 = has2 ? bytes[i + 2] : 0
		const n = (b0 << 16) | (b1 << 8) | b2
		buf +=
			BASE64_ALPHABET[(n >>> 18) & 63] +
			BASE64_ALPHABET[(n >>> 12) & 63] +
			(has1 ? BASE64_ALPHABET[(n >>> 6) & 63] : '=') +
			(has2 ? BASE64_ALPHABET[n & 63] : '=')
		if (buf.length >= 2048) {
			parts.push(buf)
			buf = ''
		}
	}
	if (buf) parts.push(buf)
	return parts.join('')
}

function decodeBase64Char(str: string, index: number): number {
	const code = str.charCodeAt(index)
	return code < 128 ? BASE64_DECODE_TABLE[code] : -1
}

export function base64ToBytes(input: string): Uint8Array {
	const cleaned = input.replace(/\s+/g, '')
	const len = cleaned.length
	if (len === 0) return new Uint8Array(0)
	if (len % 4 !== 0) {
		throw new Error('Invalid base64 payload')
	}

	const hasPad1 = cleaned.charCodeAt(len - 1) === 61
	const hasPad2 = hasPad1 && cleaned.charCodeAt(len - 2) === 61
	const padLen = (hasPad1 ? 1 : 0) + (hasPad2 ? 1 : 0)
	const out = new Uint8Array((len / 4) * 3 - padLen)

	let outIdx = 0
	const lastGroup = len - 4
	for (let i = 0; i < len; i += 4) {
		const isLast = i === lastGroup
		const c0 = decodeBase64Char(cleaned, i)
		const c1 = decodeBase64Char(cleaned, i + 1)
		const isEq2 = isLast && hasPad2
		const isEq3 = isLast && hasPad1
		const c2 = isEq2 ? 0 : decodeBase64Char(cleaned, i + 2)
		const c3 = isEq3 ? 0 : decodeBase64Char(cleaned, i + 3)

		if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) {
			throw new Error('Invalid base64 character')
		}

		const n = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3
		out[outIdx++] = (n >>> 16) & 0xff
		if (!isEq2) out[outIdx++] = (n >>> 8) & 0xff
		if (!isEq3) out[outIdx++] = n & 0xff
	}

	return out
}

function rotr(x: number, bits: number): number {
	return (x >>> bits) | (x << (32 - bits))
}

/**
 * Compresses 16 preloaded big-endian uint32 words in `w[0..15]` into `state`.
 */
function compressWords(state: Uint32Array, w: Uint32Array): void {
	for (let i = 16; i < 64; i++) {
		const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)
		const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)
		w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
	}

	let a = state[0]
	let b = state[1]
	let c = state[2]
	let d = state[3]
	let e = state[4]
	let f = state[5]
	let g = state[6]
	let h = state[7]

	for (let i = 0; i < 64; i++) {
		const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
		const ch = (e & f) ^ (~e & g)
		const temp1 = (h + s1 + ch + SHA256_K[i] + w[i]) >>> 0
		const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
		const maj = (a & b) ^ (a & c) ^ (b & c)
		const temp2 = (s0 + maj) >>> 0

		h = g
		g = f
		f = e
		e = (d + temp1) >>> 0
		d = c
		c = b
		b = a
		a = (temp1 + temp2) >>> 0
	}

	state[0] = (state[0] + a) >>> 0
	state[1] = (state[1] + b) >>> 0
	state[2] = (state[2] + c) >>> 0
	state[3] = (state[3] + d) >>> 0
	state[4] = (state[4] + e) >>> 0
	state[5] = (state[5] + f) >>> 0
	state[6] = (state[6] + g) >>> 0
	state[7] = (state[7] + h) >>> 0
}

/**
 * Compresses a single 64-byte SHA-256 block into `state` (8 x uint32),
 * using caller-supplied scratch `w` (64 x uint32) to avoid allocations.
 */
function compressBlock(
	state: Uint32Array,
	block: Uint8Array,
	offset: number,
	w: Uint32Array,
): void {
	for (let i = 0; i < 16; i++) {
		const p = offset + i * 4
		w[i] =
			((block[p] << 24) |
				(block[p + 1] << 16) |
				(block[p + 2] << 8) |
				block[p + 3]) >>>
			0
	}
	compressWords(state, w)
}

function writeStateToBytes(
	state: Uint32Array,
	out: Uint8Array,
	offset = 0,
): void {
	for (let i = 0; i < 8; i++) {
		const v = state[i]
		const p = offset + i * 4
		out[p] = (v >>> 24) & 0xff
		out[p + 1] = (v >>> 16) & 0xff
		out[p + 2] = (v >>> 8) & 0xff
		out[p + 3] = v & 0xff
	}
}

function writeUint64BE(
	buf: Uint8Array,
	offset: number,
	totalBytes: number,
): void {
	const bitLenHi = Math.floor((totalBytes * 8) / 0x100000000)
	const bitLenLo = (totalBytes * 8) >>> 0
	buf[offset] = (bitLenHi >>> 24) & 0xff
	buf[offset + 1] = (bitLenHi >>> 16) & 0xff
	buf[offset + 2] = (bitLenHi >>> 8) & 0xff
	buf[offset + 3] = bitLenHi & 0xff
	buf[offset + 4] = (bitLenLo >>> 24) & 0xff
	buf[offset + 5] = (bitLenLo >>> 16) & 0xff
	buf[offset + 6] = (bitLenLo >>> 8) & 0xff
	buf[offset + 7] = bitLenLo & 0xff
}

function sha256WordsFromState(
	initialState: Uint32Array,
	prefixBytes: number,
	data: Uint8Array,
	w: Uint32Array,
	workState: Uint32Array,
	tailBlock: Uint8Array,
): void {
	workState.set(initialState)
	const len = data.length
	let offset = 0
	while (offset + 64 <= len) {
		compressBlock(workState, data, offset, w)
		offset += 64
	}

	const rem = len - offset
	tailBlock.fill(0)
	for (let i = 0; i < rem; i++) {
		tailBlock[i] = data[offset + i]
	}
	tailBlock[rem] = 0x80

	const totalBytes = prefixBytes + len
	if (rem >= 56) {
		compressBlock(workState, tailBlock, 0, w)
		tailBlock.fill(0)
	}
	writeUint64BE(tailBlock, 56, totalBytes)
	compressBlock(workState, tailBlock, 0, w)
}

export function sha256(message: Uint8Array): Uint8Array {
	const out = new Uint8Array(32)
	const w = new Uint32Array(64)
	const workState = new Uint32Array(8)
	const tailBlock = new Uint8Array(64)
	sha256WordsFromState(SHA256_IV, 0, message, w, workState, tailBlock)
	writeStateToBytes(workState, out)
	return out
}

interface HmacContext {
	innerMidstate: Uint32Array
	outerMidstate: Uint32Array
	w: Uint32Array
	workState: Uint32Array
	tailBlock: Uint8Array
}

/**
 * Precomputes SHA-256 midstates for ipad and opad so repeated HMAC calls
 * (PBKDF2 & CTR keystream) perform half the compressions with zero allocations.
 */
function createHmacContext(key: Uint8Array): HmacContext {
	const block = new Uint8Array(64)
	if (key.length > 64) {
		const hashedKey = sha256(key)
		block.set(hashedKey)
		zeroBytes(hashedKey)
	} else {
		block.set(key)
	}

	const w = new Uint32Array(64)
	const innerMidstate = new Uint32Array(SHA256_IV)
	const outerMidstate = new Uint32Array(SHA256_IV)

	const pad = new Uint8Array(64)
	for (let i = 0; i < 64; i++) pad[i] = block[i] ^ 0x36
	compressBlock(innerMidstate, pad, 0, w)

	for (let i = 0; i < 64; i++) pad[i] = block[i] ^ 0x5c
	compressBlock(outerMidstate, pad, 0, w)

	zeroBytes(block, pad)

	return {
		innerMidstate,
		outerMidstate,
		w,
		workState: new Uint32Array(8),
		tailBlock: new Uint8Array(64),
	}
}

/**
 * Compresses an 8-word (32-byte) digest with constant 96-byte (768-bit)
 * SHA-256 padding directly in word space without byte packing or allocations.
 */
function compressDigestWords(
	midstate: Uint32Array,
	words: Uint32Array,
	outState: Uint32Array,
	w: Uint32Array,
): void {
	w[0] = words[0]
	w[1] = words[1]
	w[2] = words[2]
	w[3] = words[3]
	w[4] = words[4]
	w[5] = words[5]
	w[6] = words[6]
	w[7] = words[7]
	w[8] = 0x80000000
	w[9] = 0
	w[10] = 0
	w[11] = 0
	w[12] = 0
	w[13] = 0
	w[14] = 0
	w[15] = 768
	outState.set(midstate)
	compressWords(outState, w)
}

function hmacIntoWords(ctx: HmacContext, data: Uint8Array): void {
	sha256WordsFromState(
		ctx.innerMidstate,
		64,
		data,
		ctx.w,
		ctx.workState,
		ctx.tailBlock,
	)
	compressDigestWords(ctx.outerMidstate, ctx.workState, ctx.workState, ctx.w)
}

/**
 * In-place word-level HMAC-SHA256 over the 32-byte digest currently in
 * `ctx.workState`, used by PBKDF2's hot inner loop with zero heap allocations.
 */
function hmac32WordsInPlace(ctx: HmacContext): void {
	compressDigestWords(ctx.innerMidstate, ctx.workState, ctx.workState, ctx.w)
	compressDigestWords(ctx.outerMidstate, ctx.workState, ctx.workState, ctx.w)
}

function hmacInto(ctx: HmacContext, data: Uint8Array, out: Uint8Array): void {
	hmacIntoWords(ctx, data)
	writeStateToBytes(ctx.workState, out)
}

function disposeHmacContext(ctx: HmacContext): void {
	zeroBytes(
		ctx.innerMidstate,
		ctx.outerMidstate,
		ctx.w,
		ctx.workState,
		ctx.tailBlock,
	)
}

export function hmacSha256(key: Uint8Array, data: Uint8Array): Uint8Array {
	const ctx = createHmacContext(key)
	const out = new Uint8Array(32)
	try {
		hmacInto(ctx, data, out)
		return out
	} finally {
		disposeHmacContext(ctx)
	}
}

export function pbkdf2Sha256(
	password: Uint8Array,
	salt: Uint8Array,
	iterations: number,
	dkLen: number,
): Uint8Array {
	const ctx = createHmacContext(password)
	const blocks = Math.ceil(dkLen / 32)
	const derived = new Uint8Array(blocks * 32)
	const saltBlock = new Uint8Array(salt.length + 4)
	saltBlock.set(salt)
	const saltView = new DataView(saltBlock.buffer)
	const tWords = new Uint32Array(8)

	try {
		for (let blockIndex = 1; blockIndex <= blocks; blockIndex++) {
			saltView.setUint32(salt.length, blockIndex, false)
			hmacIntoWords(ctx, saltBlock)
			tWords.set(ctx.workState)
			for (let i = 1; i < iterations; i++) {
				hmac32WordsInPlace(ctx)
				const u = ctx.workState
				tWords[0] = (tWords[0] ^ u[0]) >>> 0
				tWords[1] = (tWords[1] ^ u[1]) >>> 0
				tWords[2] = (tWords[2] ^ u[2]) >>> 0
				tWords[3] = (tWords[3] ^ u[3]) >>> 0
				tWords[4] = (tWords[4] ^ u[4]) >>> 0
				tWords[5] = (tWords[5] ^ u[5]) >>> 0
				tWords[6] = (tWords[6] ^ u[6]) >>> 0
				tWords[7] = (tWords[7] ^ u[7]) >>> 0
			}
			writeStateToBytes(tWords, derived, (blockIndex - 1) * 32)
		}

		return derived.slice(0, dkLen)
	} finally {
		disposeHmacContext(ctx)
		zeroBytes(derived, saltBlock, tWords)
	}
}

function yieldFrame(): Promise<void> {
	return new Promise(resolve => setTimeout(resolve, 0))
}

/**
 * Chunked async PBKDF2-HMAC-SHA256 that yields periodically so mobile RN UI
 * animations and loading indicators never freeze during key derivation.
 */
export async function pbkdf2Sha256Async(
	password: Uint8Array,
	salt: Uint8Array,
	iterations: number,
	dkLen: number,
): Promise<Uint8Array> {
	const ctx = createHmacContext(password)
	const blocks = Math.ceil(dkLen / 32)
	const derived = new Uint8Array(blocks * 32)
	const saltBlock = new Uint8Array(salt.length + 4)
	saltBlock.set(salt)
	const saltView = new DataView(saltBlock.buffer)
	const tWords = new Uint32Array(8)

	try {
		for (let blockIndex = 1; blockIndex <= blocks; blockIndex++) {
			saltView.setUint32(salt.length, blockIndex, false)
			hmacIntoWords(ctx, saltBlock)
			tWords.set(ctx.workState)

			let i = 1
			while (i < iterations) {
				const limit = Math.min(iterations, i + CHUNK_ITERATIONS)
				for (; i < limit; i++) {
					hmac32WordsInPlace(ctx)
					const u = ctx.workState
					tWords[0] = (tWords[0] ^ u[0]) >>> 0
					tWords[1] = (tWords[1] ^ u[1]) >>> 0
					tWords[2] = (tWords[2] ^ u[2]) >>> 0
					tWords[3] = (tWords[3] ^ u[3]) >>> 0
					tWords[4] = (tWords[4] ^ u[4]) >>> 0
					tWords[5] = (tWords[5] ^ u[5]) >>> 0
					tWords[6] = (tWords[6] ^ u[6]) >>> 0
					tWords[7] = (tWords[7] ^ u[7]) >>> 0
				}
				if (i < iterations) {
					await yieldFrame()
				}
			}

			writeStateToBytes(tWords, derived, (blockIndex - 1) * 32)
			if (blockIndex < blocks) {
				await yieldFrame()
			}
		}

		return derived.slice(0, dkLen)
	} finally {
		disposeHmacContext(ctx)
		zeroBytes(derived, saltBlock, tWords)
	}
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
	let total = 0
	for (const chunk of chunks) total += chunk.length
	const out = new Uint8Array(total)
	let offset = 0
	for (const chunk of chunks) {
		out.set(chunk, offset)
		offset += chunk.length
	}
	return out
}

function uint32BE(n: number): Uint8Array {
	const buf = new Uint8Array(4)
	new DataView(buf.buffer).setUint32(0, n >>> 0, false)
	return buf
}

function secureRandomBytes(length: number): Uint8Array {
	const out = new Uint8Array(length)
	try {
		const gCrypto = (
			globalThis as { crypto?: { getRandomValues?: (arr: Uint8Array) => void } }
		).crypto
		if (typeof gCrypto?.getRandomValues === 'function') {
			gCrypto.getRandomValues(out)
			return out
		}
	} catch {}

	let offset = 0
	while (offset < length) {
		prngCounter++
		const seed = utf8Encode(
			`${Date.now()}:${prngCounter}:${Math.random()}:${Math.random()}:${
				typeof performance !== 'undefined' ? performance.now() : 0
			}`,
		)
		const block = sha256(seed)
		const take = Math.min(block.length, length - offset)
		out.set(block.subarray(0, take), offset)
		zeroBytes(seed, block)
		offset += take
	}
	return out
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
	if (a.length !== b.length) return false
	let diff = 0
	for (let i = 0; i < a.length; i++) {
		diff |= a[i] ^ b[i]
	}
	return diff === 0
}

function applyCtrKeystream(
	encKey: Uint8Array,
	nonce: Uint8Array,
	input: Uint8Array,
): Uint8Array {
	const ctx = createHmacContext(encKey)
	const output = new Uint8Array(input.length)
	const blockInput = new Uint8Array(nonce.length + 4)
	blockInput.set(nonce)
	const counterView = new DataView(blockInput.buffer)
	const keystream = new Uint8Array(32)

	try {
		let offset = 0
		let counter = 0
		while (offset < input.length) {
			counterView.setUint32(nonce.length, counter++, false)
			hmacInto(ctx, blockInput, keystream)
			const chunkLen = Math.min(32, input.length - offset)
			for (let i = 0; i < chunkLen; i++) {
				output[offset + i] = input[offset + i] ^ keystream[i]
			}
			offset += chunkLen
		}
		return output
	} finally {
		disposeHmacContext(ctx)
		zeroBytes(blockInput, keystream)
	}
}

function finalizeEncryption(
	plaintext: string,
	salt: Uint8Array,
	nonce: Uint8Array,
	iterations: number,
	keyMaterial: Uint8Array,
): EncryptedVaultEnvelope {
	const encKey = keyMaterial.subarray(0, 32)
	const macKey = keyMaterial.subarray(32, 64)
	const plainBytes = utf8Encode(plaintext)
	try {
		const ciphertext = applyCtrKeystream(encKey, nonce, plainBytes)
		const mac = hmacSha256(
			macKey,
			concatBytes(MAC_DOMAIN, salt, nonce, uint32BE(iterations), ciphertext),
		)

		return {
			format: BACKUP_FORMAT,
			version: 1,
			encrypted: true,
			kdf: 'pbkdf2-sha256',
			iterations,
			cipher: 'hmac-sha256-ctr',
			salt: bytesToBase64(salt),
			nonce: bytesToBase64(nonce),
			ciphertext: bytesToBase64(ciphertext),
			mac: bytesToBase64(mac),
			exportedAt: Date.now(),
		}
	} finally {
		zeroBytes(plainBytes, keyMaterial)
	}
}

function parseEnvelopeParts(envelope: EncryptedVaultEnvelope) {
	if (
		envelope.format !== BACKUP_FORMAT ||
		envelope.version !== 1 ||
		!envelope.encrypted ||
		envelope.kdf !== 'pbkdf2-sha256' ||
		envelope.cipher !== 'hmac-sha256-ctr'
	) {
		throw new Error('Unsupported encrypted backup format')
	}

	const iterations = envelope.iterations
	if (
		!Number.isInteger(iterations) ||
		iterations < MIN_ITERATIONS ||
		iterations > MAX_ITERATIONS
	) {
		throw new Error('Invalid KDF iteration count')
	}

	const salt = base64ToBytes(envelope.salt)
	const nonce = base64ToBytes(envelope.nonce)
	const ciphertext = base64ToBytes(envelope.ciphertext)
	const expectedMac = base64ToBytes(envelope.mac)

	if (
		salt.length !== SALT_BYTES ||
		nonce.length !== NONCE_BYTES ||
		expectedMac.length !== 32
	) {
		throw new Error('Corrupted encrypted backup parameters')
	}

	return { iterations, salt, nonce, ciphertext, expectedMac }
}

function finalizeDecryption(
	salt: Uint8Array,
	nonce: Uint8Array,
	iterations: number,
	ciphertext: Uint8Array,
	expectedMac: Uint8Array,
	keyMaterial: Uint8Array,
): string {
	const encKey = keyMaterial.subarray(0, 32)
	const macKey = keyMaterial.subarray(32, 64)
	let plainBytes: Uint8Array | undefined

	try {
		const actualMac = hmacSha256(
			macKey,
			concatBytes(MAC_DOMAIN, salt, nonce, uint32BE(iterations), ciphertext),
		)
		const valid = constantTimeEqual(actualMac, expectedMac)
		zeroBytes(actualMac)
		if (!valid) {
			throw new Error('Incorrect password or corrupted backup')
		}

		plainBytes = applyCtrKeystream(encKey, nonce, ciphertext)
		return utf8Decode(plainBytes)
	} finally {
		zeroBytes(plainBytes, keyMaterial)
	}
}

export function encryptVault(
	plaintext: string,
	password: string,
	iterations = DEFAULT_ITERATIONS,
): EncryptedVaultEnvelope {
	if (!password) {
		throw new Error('Password is required for encrypted backup')
	}
	const salt = secureRandomBytes(SALT_BYTES)
	const nonce = secureRandomBytes(NONCE_BYTES)
	const passBytes = utf8Encode(password)
	try {
		const keyMaterial = pbkdf2Sha256(passBytes, salt, iterations, 64)
		return finalizeEncryption(plaintext, salt, nonce, iterations, keyMaterial)
	} finally {
		zeroBytes(passBytes)
	}
}

export async function encryptVaultAsync(
	plaintext: string,
	password: string,
	iterations = DEFAULT_ITERATIONS,
): Promise<EncryptedVaultEnvelope> {
	if (!password) {
		throw new Error('Password is required for encrypted backup')
	}
	const salt = secureRandomBytes(SALT_BYTES)
	const nonce = secureRandomBytes(NONCE_BYTES)
	const passBytes = utf8Encode(password)
	try {
		const keyMaterial = await pbkdf2Sha256Async(passBytes, salt, iterations, 64)
		return finalizeEncryption(plaintext, salt, nonce, iterations, keyMaterial)
	} finally {
		zeroBytes(passBytes)
	}
}

export function decryptVault(
	envelope: EncryptedVaultEnvelope,
	password: string,
): string {
	const { iterations, salt, nonce, ciphertext, expectedMac } =
		parseEnvelopeParts(envelope)
	const passBytes = utf8Encode(password)
	try {
		const keyMaterial = pbkdf2Sha256(passBytes, salt, iterations, 64)
		return finalizeDecryption(
			salt,
			nonce,
			iterations,
			ciphertext,
			expectedMac,
			keyMaterial,
		)
	} finally {
		zeroBytes(passBytes)
	}
}

export async function decryptVaultAsync(
	envelope: EncryptedVaultEnvelope,
	password: string,
): Promise<string> {
	const { iterations, salt, nonce, ciphertext, expectedMac } =
		parseEnvelopeParts(envelope)
	const passBytes = utf8Encode(password)
	try {
		const keyMaterial = await pbkdf2Sha256Async(passBytes, salt, iterations, 64)
		return finalizeDecryption(
			salt,
			nonce,
			iterations,
			ciphertext,
			expectedMac,
			keyMaterial,
		)
	} finally {
		zeroBytes(passBytes)
	}
}

const PIN_DOMAIN = 'kuroswitch:pin:v1:'
const PIN_ITERATIONS = 5_000

/**
 * Derives a salted PBKDF2-HMAC-SHA256 digest string for local PIN verification.
 */
export async function hashPinAsync(
	pin: string,
	iterations = PIN_ITERATIONS,
): Promise<string> {
	const clean = pin.trim()
	if (!clean) {
		throw new Error('PIN cannot be empty')
	}
	const salt = secureRandomBytes(SALT_BYTES)
	const input = utf8Encode(`${PIN_DOMAIN}${clean}`)
	let derived: Uint8Array | undefined
	try {
		derived = await pbkdf2Sha256Async(input, salt, iterations, 32)
		return `v1:${iterations}:${bytesToBase64(salt)}:${bytesToBase64(derived)}`
	} finally {
		zeroBytes(input, derived)
	}
}

/**
 * Verifies a candidate PIN against a stored digest using constant-time comparison.
 */
export async function verifyPinAsync(
	pin: string,
	digest: string,
): Promise<boolean> {
	let input: Uint8Array | undefined
	let actual: Uint8Array | undefined
	let expected: Uint8Array | undefined
	try {
		const parts = digest.split(':')
		if (parts.length !== 4 || parts[0] !== 'v1' || !/^\d+$/.test(parts[1])) {
			return false
		}
		const iterations = Number.parseInt(parts[1], 10)
		if (
			!Number.isInteger(iterations) ||
			iterations < MIN_ITERATIONS ||
			iterations > MAX_ITERATIONS
		) {
			return false
		}
		const salt = base64ToBytes(parts[2])
		expected = base64ToBytes(parts[3])
		if (salt.length !== SALT_BYTES || expected.length !== 32) return false

		input = utf8Encode(`${PIN_DOMAIN}${pin.trim()}`)
		actual = await pbkdf2Sha256Async(input, salt, iterations, 32)
		return constantTimeEqual(actual, expected)
	} catch {
		return false
	} finally {
		zeroBytes(input, actual, expected)
	}
}
