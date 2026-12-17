import {
	ConfiguredRegistry, createRegistrySource, getConfiguredRegistries, RegistryError, registryProxyState, RegistrySource
} from "@igniteui/cli-core";
import { CheckResult, DoctorContext } from "./types";

const GROUP = "Template registries";
const HEADER_VARIABLE = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

function entryHeaders(registry: ConfiguredRegistry): { [name: string]: unknown } | undefined {
	const headers = typeof registry.entry === "object" && registry.entry ? registry.entry.headers : undefined;
	return headers && typeof headers === "object" ? headers : undefined;
}

const entryUrl = (registry: ConfiguredRegistry) =>
	String(typeof registry.entry === "string" ? registry.entry : registry.entry?.url).toLowerCase();

/** Whether the global configuration has headers for the repository a project's entry names; they are only looked at */
function hasGlobalHeaders(registry: ConfiguredRegistry): boolean {
	if (registry.scope !== "local") {
		return false;
	}
	const saved = getConfiguredRegistries("global").find(x => x.namespace === registry.namespace);
	return !!saved && entryUrl(saved) === entryUrl(registry) && !!entryHeaders(saved);
}

/**
 * Reads the index of a registry. No headers and no token are sent: the doctor runs without the user
 * naming a registry, so it must not hand credentials to every configured host.
 */
async function checkIndex(registry: ConfiguredRegistry, source: RegistrySource): Promise<CheckResult> {
	const id = `registry-${registry.namespace}`;
	try {
		const count = (await source.getIndex()).items.length;
		return {
			id, group: GROUP, status: "ok",
			detail: `${registry.namespace}: ${count} ${count === 1 ? "template" : "templates"} at ${source.location}`
		};
	} catch (error) {
		if (!(error instanceof RegistryError)) {
			throw error;
		}
		// a private GitHub repository answers 404 without a token
		const privateRepository = error.status === 404 && source.location.startsWith("https://github.com/") &&
			(!!entryHeaders(registry) || hasGlobalHeaders(registry) || !!process.env.GH_TOKEN || !!process.env.GITHUB_TOKEN);
		if (error.status === 401 || error.status === 403 || privateRepository) {
			return {
				id, group: GROUP, status: "ok",
				detail: `${registry.namespace}: ${source.location} is reachable, authentication not checked`
			};
		}
		return {
			id, group: GROUP, status: "fail", detail: `${registry.namespace}: ${error.message}`,
			fix: error.code === "network"
				? "Check the network connection and the proxy settings, then the address with: ig registry list"
				: `Check the address with: ig registry list, and the registry with: ig registry validate ${registry.namespace}`
		};
	}
}

export async function registryChecks(context: DoctorContext): Promise<CheckResult[]> {
	let registries: ConfiguredRegistry[];
	try {
		registries = getConfiguredRegistries();
	} catch {
		// the project checks report a config file that does not parse
		return [{ id: "registries", group: GROUP, status: "skip", detail: "The configuration could not be read" }];
	}
	if (!registries.length) {
		return [{ id: "registries", group: GROUP, status: "skip", detail: "No template registries are configured" }];
	}

	const results: CheckResult[] = [];
	const requests: Promise<CheckResult>[] = [];
	for (const registry of registries) {
		const id = `registry-${registry.namespace}`;
		const global = registry.scope === "global" ? " --global" : "";
		let source: RegistrySource;
		try {
			source = createRegistrySource(registry.entry);
		} catch (error) {
			results.push({
				id, group: GROUP, status: "fail",
				detail: `${registry.namespace}: ${error instanceof RegistryError ? error.message : "the entry is not valid"}`,
				fix: `Run: ig registry add ${registry.namespace} <url>${global}`
			});
			continue;
		}
		const headers = entryHeaders(registry);
		if (headers && registry.scope === "local") {
			results.push({
				id, group: GROUP, status: "fail",
				detail: `${registry.namespace}: "headers" in the project's configuration are not read`,
				fix: `Remove them from the project and run: ig registry add ${registry.namespace} <url> --global --header "<name>: <value>"`
			});
			continue;
		}
		const unset = [...new Set(Object.values(headers ?? {})
			.flatMap(value => typeof value === "string" ? [...value.matchAll(HEADER_VARIABLE)].map(match => match[1]) : [])
			.filter(name => !process.env[name]))];
		if (unset.length) {
			results.push({
				id: `${id}-headers`, group: GROUP, status: "warn",
				detail: `${registry.namespace}: the environment ${unset.length === 1 ? "variable" : "variables"} ${unset.join(", ")} ` +
					`of its headers ${unset.length === 1 ? "is" : "are"} not set`,
				fix: `Set ${unset.join(", ")} before using ${registry.namespace}`
			});
		}
		if (context.offline) {
			results.push({ id, group: GROUP, status: "skip", detail: `${registry.namespace}: ${source.location} not checked: --offline` });
		} else {
			requests.push(checkIndex(registry, source));
		}
	}

	if (requests.length) {
		const proxy = registryProxyState();
		if (proxy === "used") {
			results.push({ id: "registry-proxy", group: GROUP, status: "ok", detail: "Registry requests go through the proxy set in the environment" });
		} else if (proxy === "unsupported") {
			results.push({
				id: "registry-proxy", group: GROUP, status: "warn",
				detail: "A proxy is set in the environment, but this version of Node.js does not use it for registry requests",
				fix: "Set NODE_USE_ENV_PROXY=1, or update Node.js to 24.14 or newer"
			});
		}
		results.push(...await Promise.all(requests));
	}
	return results;
}
