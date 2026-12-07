import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { ProjectConfig } from "../util/ProjectConfig";
import { createRegistrySource, RegistryConfigEntry } from "./sources";
import { FetchLike, RegistryError, RegistrySource } from "./types";
import { isRegistryNamespace } from "./validate";

export interface ConfiguredRegistry {
	namespace: string;
	entry: RegistryConfigEntry;
	/** Which config file the entry comes from */
	scope: "local" | "global";
}

/** Read from disk: `ProjectConfig.globalConfig()` looks in the project's file system, which in a schematic is the tree */
function globalRegistries(): { [namespace: string]: RegistryConfigEntry } | undefined {
	try {
		return JSON.parse(fs.readFileSync(path.join(os.homedir(), ProjectConfig.configFile), "utf8")).registries;
	} catch {
		return undefined;
	}
}

/**
 * The registries of the global and the local config. A local entry replaces the global one of the same
 * namespace as a whole, so a `ref` never carries over to another URL.
 */
export function getConfiguredRegistries(): ConfiguredRegistry[] {
	const result = new Map<string, ConfiguredRegistry>();
	const scopes: ["global" | "local", { [namespace: string]: RegistryConfigEntry } | undefined][] = [
		["global", globalRegistries()],
		["local", ProjectConfig.localConfig().registries]
	];
	for (const [scope, registries] of scopes) {
		if (registries && typeof registries === "object") {
			for (const [namespace, entry] of Object.entries(registries)) {
				result.set(namespace, { namespace, entry, scope });
			}
		}
	}
	return [...result.values()];
}

export function resolveRegistry(namespace: string, fetch?: FetchLike): RegistrySource {
	if (!isRegistryNamespace(namespace)) {
		throw new RegistryError("invalid_id", `"${namespace}" is not a registry namespace. Namespaces look like @acme.`);
	}
	const registry = getConfiguredRegistries().find(x => x.namespace === namespace);
	if (!registry) {
		throw new RegistryError("registry_not_configured",
			`No registry is configured for ${namespace}. Add one with: ig registry add ${namespace} <url>`);
	}
	return createRegistrySource(registry.entry, fetch);
}
