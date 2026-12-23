import {
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from 'node:fs'
import { join, relative, resolve } from 'node:path'

interface Manifest {
	id: string
	version: string
	dist?: {
		script?: string
	}
}

const CRC32_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
	let c = i
	for (let k = 0; k < 8; k++) {
		c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
	}
	CRC32_TABLE[i] = c >>> 0
}

function crc32(data: Uint8Array): number {
	let crc = 0xffffffff
	for (let i = 0; i < data.length; i++) {
		crc = CRC32_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8)
	}
	return (crc ^ 0xffffffff) >>> 0
}

function createZip(
	entries: Array<{ name: string; data: Uint8Array }>,
): Uint8Array {
	const localParts: Uint8Array[] = []
	const centralParts: Uint8Array[] = []
	const encoder = new TextEncoder()
	let offset = 0

	for (const entry of entries) {
		const nameBytes = encoder.encode(entry.name)
		const compressed = Bun.deflateSync(entry.data)
		const checksum = crc32(entry.data)

		const localHeader = new Uint8Array(30 + nameBytes.length)
		const lv = new DataView(localHeader.buffer)
		lv.setUint32(0, 0x04034b50, true) // Local file header signature
		lv.setUint16(4, 20, true) // Version needed (2.0)
		lv.setUint16(6, 0x0800, true) // UTF-8 filename flag
		lv.setUint16(8, 8, true) // Deflate compression
		lv.setUint16(10, 0, true) // Mod time
		lv.setUint16(12, 0x0021, true) // Mod date (1980-01-01)
		lv.setUint32(14, checksum, true)
		lv.setUint32(18, compressed.length, true)
		lv.setUint32(22, entry.data.length, true)
		lv.setUint16(26, nameBytes.length, true)
		lv.setUint16(28, 0, true)
		localHeader.set(nameBytes, 30)

		const centralHeader = new Uint8Array(46 + nameBytes.length)
		const cv = new DataView(centralHeader.buffer)
		cv.setUint32(0, 0x02014b50, true) // Central directory header signature
		cv.setUint16(4, 20, true) // Version made by
		cv.setUint16(6, 20, true) // Version needed
		cv.setUint16(8, 0x0800, true) // UTF-8 flag
		cv.setUint16(10, 8, true) // Deflate
		cv.setUint16(12, 0, true)
		cv.setUint16(14, 0x0021, true)
		cv.setUint32(16, checksum, true)
		cv.setUint32(20, compressed.length, true)
		cv.setUint32(24, entry.data.length, true)
		cv.setUint16(28, nameBytes.length, true)
		cv.setUint16(30, 0, true)
		cv.setUint16(32, 0, true)
		cv.setUint16(34, 0, true)
		cv.setUint16(36, 0, true)
		cv.setUint32(38, 0, true)
		cv.setUint32(42, offset, true)
		centralHeader.set(nameBytes, 46)

		localParts.push(localHeader, compressed)
		centralParts.push(centralHeader)
		offset += localHeader.length + compressed.length
	}

	let centralSize = 0
	for (const part of centralParts) centralSize += part.length

	const eocd = new Uint8Array(22)
	const ev = new DataView(eocd.buffer)
	ev.setUint32(0, 0x06054b50, true)
	ev.setUint16(4, 0, true)
	ev.setUint16(6, 0, true)
	ev.setUint16(8, entries.length, true)
	ev.setUint16(10, entries.length, true)
	ev.setUint32(12, centralSize, true)
	ev.setUint32(16, offset, true)
	ev.setUint16(20, 0, true)

	const totalSize = offset + centralSize + eocd.length
	const out = new Uint8Array(totalSize)
	let cursor = 0
	for (const part of localParts) {
		out.set(part, cursor)
		cursor += part.length
	}
	for (const part of centralParts) {
		out.set(part, cursor)
		cursor += part.length
	}
	out.set(eocd, cursor)
	return out
}

function collectFiles(
	dir: string,
	baseDir: string,
): Array<{ name: string; data: Uint8Array }> {
	const results: Array<{ name: string; data: Uint8Array }> = []
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry)
		const st = statSync(full)
		if (st.isDirectory()) {
			results.push(...collectFiles(full, baseDir))
		} else if (st.isFile()) {
			const rel = relative(baseDir, full).replace(/\\/g, '/')
			results.push({ name: rel, data: new Uint8Array(readFileSync(full)) })
		}
	}
	return results
}

const rootDir = resolve(import.meta.dir, '..')
const distDir = join(rootDir, 'build', 'dist')
rmSync(distDir, { recursive: true, force: true })
mkdirSync(distDir, { recursive: true })

for (const group of ['plugins', 'themes']) {
	const groupDir = join(rootDir, group)
	let folders: string[] = []
	try {
		folders = readdirSync(groupDir)
	} catch {
		continue
	}

	for (const folder of folders) {
		const pluginDir = join(groupDir, folder)
		if (!statSync(pluginDir).isDirectory()) continue

		const manifestPath = join(pluginDir, 'manifest.json')
		let manifest: Manifest
		try {
			manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Manifest
		} catch {
			continue
		}

		const entries: Array<{ name: string; data: Uint8Array }> = [
			{
				name: 'manifest.json',
				data: new Uint8Array(readFileSync(manifestPath)),
			},
		]

		const scriptName = manifest.dist?.script
		if (scriptName) {
			const builtJs = join(pluginDir, 'build', 'js', 'index.js')
			entries.push({
				name: scriptName,
				data: new Uint8Array(readFileSync(builtJs)),
			})
		}

		const assetsDir = join(pluginDir, 'assets')
		try {
			if (statSync(assetsDir).isDirectory()) {
				entries.push(...collectFiles(assetsDir, pluginDir))
			}
		} catch {}

		const zipName = `${manifest.id}@${manifest.version}.zip`
		const outPath = join(distDir, zipName)
		writeFileSync(outPath, createZip(entries))
		console.log(`Packaged ${manifest.id} -> build/dist/${zipName}`)
	}
}
