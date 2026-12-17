import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { ProjectConfig } from "../util/ProjectConfig";
import { checkRegistryHeaders, createRegistrySource, hasControlCharacters, RegistryConfigEntry, registryTarget } from "./sources";
import { FetchLike, RegistryCredentials, RegistryError, RegistrySource, UNPRINTABLE } from "./types";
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

const entryUrl = (entry: RegistryConfigEntry): string => typeof entry === "string" ? entry : entry?.url;
const entryHeaders = (entry: RegistryConfigEntry | undefined) => entry && typeof entry === "object" ? entry.headers : undefined;

/** Replaces `${NAME}` with the environment variable of that name */
function expandHeaders(namespace: string, headers: { [name: string]: string }): { [name: string]: string } {
	const result: { [name: string]: string } = {};
	for (const [name, value] of Object.entries(headers)) {
		result[name] = value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_match, variable: string) => {
			if (!process.env[variable]) {
				throw new RegistryError("invalid_registry_config",
					`The header ${name} of the registry ${namespace} uses the environment variable ${variable}, which is not set.`);
			}
			return process.env[variable];
		});
		if (hasControlCharacters(result[name])) {
			throw new RegistryError("invalid_registry_config",
				`The header ${name} of the registry ${namespace} has characters that are not allowed after its variables are filled in.`);
		}
	}
	return result;
}

/**
 * Headers come from the global config only and stay with the address they were saved for: a project's
 * config is input from whoever wrote it and must not be able to send the user's secrets anywhere.
 */
function registryCredentials(namespace: string, entry: RegistryConfigEntry, globalEntry?: RegistryConfigEntry): RegistryCredentials | undefined {
	const target = registryTarget(entryUrl(entry));
	if (!target) {
		return undefined;
	}
	const stored = entryHeaders(globalEntry);
	if (stored && globalEntry && registryTarget(entryUrl(globalEntry))?.key === target.key) {
		const headers = expandHeaders(namespace, checkRegistryHeaders(stored));
		if (Object.keys(headers).length) {
			return { origin: target.origin, headers };
		}
	}
	const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
	if (entryUrl(entry).startsWith("github:") && token && !hasControlCharacters(token)) {
		return { origin: target.origin, headers: { Authorization: `Bearer ${token}` }, fromEnvironment: true };
	}
	return undefined;
}

/**
 * The registries of the global and the local config. A local entry replaces the global one of the same
 * namespace as a whole, so a `ref` never carries over to another URL.
 */
export function getConfiguredRegistries(only?: "global"): ConfiguredRegistry[] {
	const result = new Map<string, ConfiguredRegistry>();
	const scopes: ["global" | "local", { [namespace: string]: RegistryConfigEntry } | undefined][] = [
		["global", globalRegistries()],
		// in the home folder the file of the current folder is the global one
		["local", only || os.homedir() === process.cwd() ? undefined : ProjectConfig.localConfig().registries]
	];
	for (const [scope, registries] of scopes) {
		if (registries && typeof registries === "object") {
			for (const [key, entry] of Object.entries(registries)) {
				// a name is printed; one with such characters is not a namespace and is never resolved
				const namespace = key.replace(UNPRINTABLE, " ");
				result.set(namespace, { namespace, entry, scope });
			}
		}
	}
	return [...result.values()];
}

/** @param only read the global configuration alone, as when there is no project yet */
export function resolveRegistry(namespace: string, fetch?: FetchLike, only?: "global"): RegistrySource {
	if (!isRegistryNamespace(namespace)) {
		throw new RegistryError("invalid_id", `"${namespace}" is not a registry namespace. Namespaces look like @acme.`);
	}
	const registry = getConfiguredRegistries(only).find(x => x.namespace === namespace);
	if (!registry) {
		throw new RegistryError("registry_not_configured",
			`No registry is configured for ${namespace}. Add one with: ig registry add ${namespace} <url>`);
	}
	if (registry.scope === "local" && entryHeaders(registry.entry) !== undefined) {
		throw new RegistryError("invalid_registry_config",
			`The registry ${namespace} has "headers" in the project's ${ProjectConfig.configFile}. Headers are read from the global ` +
			`configuration only. Remove them from the project and run: ig registry add ${namespace} <url> --global --header "<name>: <value>"`);
	}
	createRegistrySource(registry.entry);
	return createRegistrySource(registry.entry, fetch, registryCredentials(namespace, registry.entry, (globalRegistries() ?? {})[namespace]));
}
