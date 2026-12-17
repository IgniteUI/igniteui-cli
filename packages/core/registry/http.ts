import * as http from "http";
import { FetchLike, maskRegistryUrl, parseRegistryJson, RegistryCredentials, RegistryError, RegistryErrorCode } from "./types";
import { REGISTRY_LIMITS } from "./validate";

const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 20000;
/** For the body alone: a project template can be tens of megabytes */
const BODY_TIMEOUT_MS = 120000;

export interface RegistryRequestOptions {
	fetch?: FetchLike;
	maxBytes?: number;
	accept?: string;
	credentials?: RegistryCredentials;
}

const PROXY_VARIABLES = ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"];
let proxyUsers = 0;
let restoreProxy: (() => void) | undefined;

/** A proxy is named in the environment and Node was not started with its own switch for it */
function proxyLeftToUs(): boolean {
	return PROXY_VARIABLES.some(name => !!process.env[name])
		&& process.env.NODE_USE_ENV_PROXY !== "1" && !process.execArgv.includes("--use-env-proxy");
}

/**
 * Node's `fetch` ignores the proxy variables unless told to follow them. Registry requests turn that on
 * while they run and put the previous settings back afterwards, so other requests of the process stay as they were.
 */
function useEnvProxy(): void {
	if (proxyUsers++ > 0 || !proxyLeftToUs()) {
		return;
	}
	const setFromEnv = (http as { setGlobalProxyFromEnv?: () => unknown }).setGlobalProxyFromEnv;
	if (typeof setFromEnv !== "function") {
		return;
	}
	try {
		const restore = setFromEnv();
		restoreProxy = typeof restore === "function" ? restore as () => void : undefined;
	} catch {
		// the API is still in development in Node: without it requests go out directly, as before
	}
}

function releaseEnvProxy(): void {
	if (--proxyUsers > 0) {
		return;
	}
	const restore = restoreProxy;
	restoreProxy = undefined;
	try {
		restore?.();
	} catch {
		// nothing to put back
	}
}

/** Whether registry requests follow the proxy variables: no proxy is set, they do, or this Node version cannot */
export function registryProxyState(): "none" | "used" | "unsupported" {
	if (!PROXY_VARIABLES.some(name => !!process.env[name])) {
		return "none";
	}
	const supported = typeof (http as { setGlobalProxyFromEnv?: unknown }).setGlobalProxyFromEnv === "function";
	return !proxyLeftToUs() || supported ? "used" : "unsupported";
}

/** Added to a failed connection when a proxy is set that this Node version cannot be told to use at runtime */
function proxyHint(): string {
	return registryProxyState() === "unsupported"
		? " A proxy is set in the environment; set NODE_USE_ENV_PROXY=1 for this version of Node to use it."
		: "";
}

function httpsUrl(value: string): URL {
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		throw new RegistryError("network", `Not a valid URL: ${maskRegistryUrl(value)}`);
	}
	if (url.protocol !== "https:") {
		throw new RegistryError("network", `Registries are read over HTTPS only, refusing ${url.protocol}//${url.host}`);
	}
	return url;
}

/** Ends a response that is not read, so its connection does not stay open */
async function discard(response: Response): Promise<void> {
	try {
		await response.body?.cancel();
	} catch {
		// already read or closed
	}
}

async function readBody(response: Response, maxBytes: number, url: URL): Promise<Buffer> {
	const tooLarge = () => new RegistryError("too_large", `The answer of ${url.host} is larger than ${maxBytes} bytes.`);
	if (Number(response.headers.get("content-length")) > maxBytes) {
		await discard(response);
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
 * to be HTTPS too. `HTTPS_PROXY` and `NO_PROXY` are followed. Credentials go to their own origin only,
 * and not at all once a redirect has left it.
 */
export async function registryGet(target: string, options: RegistryRequestOptions = {}): Promise<Buffer> {
	if (options.fetch) {
		return get(target, options);
	}
	useEnvProxy();
	try {
		return await get(target, options);
	} finally {
		releaseEnvProxy();
	}
}

async function get(target: string, options: RegistryRequestOptions): Promise<Buffer> {
	const request = options.fetch ?? fetch;
	const maxBytes = options.maxBytes ?? REGISTRY_LIMITS.responseBytes;
	const credentials = options.credentials;
	let sent: { [name: string]: string } | undefined = credentials?.headers;
	let url = httpsUrl(target);
	for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
		if (url.origin !== credentials?.origin) {
			sent = undefined;
		}
		const trusted = !!sent;
		const headers: { [name: string]: string } = { "User-Agent": "igniteui-cli" };
		for (const [name, value] of Object.entries(sent ?? {})) {
			if (name.toLowerCase() === "user-agent") {
				delete headers["User-Agent"];
			}
			if (name.toLowerCase() !== "accept") {
				headers[name] = value;
			}
		}
		headers.Accept = options.accept ?? "application/json";
		const failed = (code: RegistryErrorCode, status: number, message: string) => {
			const error = new RegistryError(code, message);
			error.status = status;
			return error;
		};
		const reason = (error: unknown) => Object.values(credentials?.headers ?? {}).filter(x => x)
			.reduce((text, secret) => text.split(secret).join("***"), String((error as Error)?.message ?? error));
		const controller = new AbortController();
		const expire = (after: number) => {
			const timer = setTimeout(() => controller.abort(new Error(`no answer in ${after / 1000} seconds`)), after);
			timer.unref();
			return timer;
		};
		const answerTimer = expire(TIMEOUT_MS);
		let response: Response;
		try {
			response = await request(url.href, { redirect: "manual", headers, signal: controller.signal });
		} catch (error) {
			throw new RegistryError("network", `Could not reach ${url.host}: ${reason(error)}.${proxyHint()}`);
		} finally {
			clearTimeout(answerTimer);
		}
		if (response.status >= 300 && response.status < 400 || !response.ok) {
			await discard(response);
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
			// without the query, which can hold a key or a signature
			throw failed("not_found", 404, `Not found: ${url.origin}${url.pathname}${url.search ? "?***" : ""}`);
		}
		if (response.status === 401) {
			throw failed("unauthorized", 401, trusted
				? `${url.host} refused the credentials configured for it (401).`
				: `${url.host} asks for a login (401) for ${url.pathname}.`);
		}
		if (!response.ok) {
			const limited = (response.status === 403 || response.status === 429) && url.host === "api.github.com";
			const note = !limited ? "" : trusted
				? " (the token may not have access to the repository, or its request limit is used up)"
				: " (GitHub limits requests without a login; try again later)";
			throw failed("network", response.status, `${url.host} answered ${response.status} for ${url.pathname}${note}`);
		}
		const bodyTimer = expire(BODY_TIMEOUT_MS);
		try {
			return await readBody(response, maxBytes, url);
		} catch (error) {
			if (error instanceof RegistryError) {
				throw error;
			}
			throw new RegistryError("network", `The answer of ${url.host} was cut off: ${reason(error)}.${proxyHint()}`);
		} finally {
			clearTimeout(bodyTimer);
		}
	}
	throw new RegistryError("network", `Too many redirects from ${httpsUrl(target).host}.`);
}

export async function registryGetJson(target: string, options: RegistryRequestOptions = {}): Promise<unknown> {
	const body = await registryGet(target, options);
	try {
		return parseRegistryJson(body.toString("utf8"));
	} catch {
		throw new RegistryError("invalid_payload", `${httpsUrl(target).host} did not answer with JSON for ${httpsUrl(target).pathname}`);
	}
}
