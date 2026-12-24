import { DefaultConfig } from './schema'
import type { JsonStorage } from '@valenced/json-storage'
import type { KuroSwitchConfig } from './schema'

const storageQueues = new WeakMap<object, Promise<void>>()

/**
 * Returns a full config snapshot with defaults merged in.
 */
export function readConfig(
	storage: JsonStorage<KuroSwitchConfig>,
): KuroSwitchConfig {
	return {
		...DefaultConfig,
		...(storage.cache as Partial<KuroSwitchConfig> | undefined),
	}
}

/**
 * Zero-allocation flag reader for high-frequency hot paths (YouBar renders,
 * profile tab renders, and Flux notification hooks).
 */
export function readConfigFlag<K extends keyof KuroSwitchConfig>(
	storage: JsonStorage<KuroSwitchConfig>,
	key: K,
): KuroSwitchConfig[K] {
	const cached = storage.cache as Partial<KuroSwitchConfig> | undefined
	const value = cached?.[key]
	return (
		value === undefined ? DefaultConfig[key] : value
	) as KuroSwitchConfig[K]
}

/**
 * Ensures JsonStorage has been hydrated from disk before reading so writes
 * never overwrite persisted profiles with DefaultConfig on cold start.
 */
export async function ensureConfigLoaded(
	storage: JsonStorage<KuroSwitchConfig>,
): Promise<KuroSwitchConfig> {
	if (!storage.loaded) {
		try {
			const loaded = await storage.get()
			return { ...DefaultConfig, ...loaded }
		} catch {}
	}
	return readConfig(storage)
}

/**
 * Serializes read-modify-write config updates per JsonStorage instance,
 * guaranteeing hydration and preventing concurrent operations from clobbering
 * each other's changes.
 */
export function mutateConfig<R = void>(
	storage: JsonStorage<KuroSwitchConfig>,
	updater: (current: KuroSwitchConfig) => {
		next: KuroSwitchConfig | null
		result: R
	},
): Promise<R> {
	const previous = storageQueues.get(storage) ?? Promise.resolve()

	const run = previous.then(async () => {
		const current = await ensureConfigLoaded(storage)
		const { next, result } = updater(current)
		if (next !== null) {
			await storage.set(next, true)
		}
		return result
	})

	storageQueues.set(
		storage,
		run.then(
			() => undefined,
			() => undefined,
		),
	)

	return run
}
