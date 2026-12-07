import { FetchLike, RegistryError } from "./types";
import { REGISTRY_LIMITS } from "./validate";

const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 20000;

export interface RegistryRequestOptions {
	fetch?: FetchLike;
	maxBytes?: number;
	accept?: string;
}

function httpsUrl(value: string): URL {
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		throw new RegistryError("network", `Not a valid URL: ${value}`);
	}
	if (url.protocol !== "https:") {
		throw new RegistryError("network", `Registries are read over HTTPS only, refusing ${url.protocol}//${url.host}`);
	}
	return url;
}

async function readBody(response: Response, maxBytes: number, url: URL): Promise<Buffer> {
	const tooLarge = () => new RegistryError("too_large", `The answer of ${url.host} is larger than ${maxBytes} bytes.`);
	if (Number(response.headers.get("content-length")) > maxBytes) {
		throw tooLarge();
	}
	if (!response.body) {
		return Buffer.alloc(0);
	}
	const reader = response.body.getReader();
	const chunks: Buffer[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) {
			break;
		}
		total += value.length;
		if (total > maxBytes) {
			await reader.cancel();
			throw tooLarge();
		}
		chunks.push(Buffer.from(value));
	}
	return Buffer.concat(chunks);
}

/**
 * GET over HTTPS with a size limit and a timeout. Redirects are followed by hand so each hop is checked
 * to be HTTPS too. No credentials are sent.
 */
export async function registryGet(target: string, options: RegistryRequestOptions = {}): Promise<Buffer> {
	const request = options.fetch ?? fetch;
	const maxBytes = options.maxBytes ?? REGISTRY_LIMITS.responseBytes;
	let url = httpsUrl(target);
	for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
		let response: Response;
		try {
			response = await request(url.href, {
				redirect: "manual",
				headers: { "Accept": options.accept ?? "application/json", "User-Agent": "igniteui-cli" },
				signal: AbortSignal.timeout(TIMEOUT_MS)
			});
		} catch (error) {
			throw new RegistryError("network", `Could not reach ${url.host}: ${(error as Error).message}`);
		}
		if (response.status >= 300 && response.status < 400) {
			const location = response.headers.get("location");
			if (!location) {
				throw new RegistryError("network", `${url.host} redirected without a location.`);
			}
			url = httpsUrl(new URL(location, url).href);
			continue;
		}
		if (response.status === 404) {
			throw new RegistryError("not_found", `Not found: ${url.href}`);
		}
		if (!response.ok) {
			const limited = (response.status === 403 || response.status === 429) && url.host === "api.github.com";
			throw new RegistryError("network", `${url.host} answered ${response.status} for ${url.pathname}` +
				(limited ? " (GitHub limits requests without a login; try again later)" : ""));
		}
		return readBody(response, maxBytes, url);
	}
	throw new RegistryError("network", `Too many redirects from ${httpsUrl(target).host}.`);
}

export async function registryGetJson(target: string, options: RegistryRequestOptions = {}): Promise<unknown> {
	const body = await registryGet(target, options);
	try {
		return JSON.parse(body.toString("utf8"));
	} catch {
		throw new RegistryError("invalid_payload", `${httpsUrl(target).host} did not answer with JSON for ${httpsUrl(target).pathname}`);
	}
}
