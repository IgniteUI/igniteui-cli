import { Util } from "../util/Util";
import { registryGet, registryGetJson as getJson } from "./http";
import {
	FetchLike, maskRegistryUrl, parseRegistryJson, RegistryCredentials, RegistryError, RegistryIndex, RegistryItem, RegistryItemFile, RegistryProjectItem, RegistrySource,
	UNPRINTABLE
} from "./types";
import {
	checkItemType, decodeItemFiles, isProjectFilePath, isRegistryFilePath, REGISTRY_LIMITS, RegistryFileLimits, validateIndex,
	validateItem, validateProject, REGISTRY_INDEX_NAME as INDEX_NAME
} from "./validate";

const NAME_PLACEHOLDER = "{name}";
const GITHUB_PREFIX = "github:";
const GITHUB_API = "https://api.github.com";
const GITHUB_RAW_MEDIA = "application/vnd.github.raw+json";
const GITHUB_REPO_PATTERN = /^[\w.-]+\/[\w.-]+$/;
const GITHUB_REF_PATTERN = /^[\w.-]+(\/[\w.-]+)*$/;
const GIT_SHA_PATTERN = /^([0-9a-f]{40}|[0-9a-f]{64})$/;
const HEADER_NAME_PATTERN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,100}$/;
const CONTROL_PATTERN = /[\u0000-\u001f\u007f]/;
const TEMPLATE_FILE = "template.json";
const FILES_FOLDER = "files";
const DOWNLOAD_BATCH = 6;

const URL_USER_INFO = /^([a-z][a-z0-9+.-]*:\/\/)[^/?#]*@/i;

/** One JSON document per item at a URL with a `{name}` placeholder; `registry` in its place gives the index */
export class HttpRegistrySource implements RegistrySource {
	constructor(private urlTemplate: string, private fetch?: FetchLike, private credentials?: RegistryCredentials) {
		if (!urlTemplate.startsWith("https://") || !urlTemplate.includes(NAME_PLACEHOLDER)) {
			throw new RegistryError("invalid_registry_config",
				`A registry URL must start with https:// and contain ${NAME_PLACEHOLDER}: ${maskRegistryUrl(urlTemplate)}`);
		}
		if (URL_USER_INFO.test(urlTemplate)) {
			throw new RegistryError("invalid_registry_config",
				`A registry URL cannot contain a user name or a password: ${maskRegistryUrl(urlTemplate)}. Save them as a header: ` +
				"ig registry add <namespace> <url> --global --header 'Authorization: Bearer $" + "{TOKEN_VARIABLE}'");
		}
	}

	public get location(): string {
		return maskRegistryUrl(this.urlTemplate).replace(UNPRINTABLE, " ");
	}

	public async getIndex(): Promise<RegistryIndex> {
		return validateIndex(await this.get(INDEX_NAME));
	}

	public async getItem(id: string): Promise<RegistryItem> {
		const raw = await this.get(id);
		checkItemType(raw, "template", id);
		return validateItem(raw, decodeItemFiles(raw), id);
	}

	public async getProject(id: string): Promise<RegistryProjectItem> {
		const raw = await this.get(id, REGISTRY_LIMITS.project.responseBytes);
		checkItemType(raw, "project", id);
		return validateProject(raw, decodeItemFiles(raw, REGISTRY_LIMITS.project.files), id);
	}

	private get(name: string, maxBytes?: number): Promise<unknown> {
		return getJson(this.urlTemplate.split(NAME_PLACEHOLDER).join(encodeURIComponent(name)),
			{ fetch: this.fetch, credentials: this.credentials, maxBytes });
	}
}

interface GitTreeEntry {
	path: string;
	type: string;
	sha?: string;
	size?: number;
}

const encodePath = (value: string) => value.split("/").map(encodeURIComponent).join("/");

/**
 * A repository with `registry.json` at the root and a template folder (`template.json`, `files/`) per item.
 * Without a token the files come from raw.githubusercontent.com; with one, from api.github.com, the only
 * host the token is sent to.
 */
export class GitHubRegistrySource implements RegistrySource {
	private repo: string;
	/** Kept for the life of the source, so reading many items costs one call to the API */
	private listing?: { commit: string, blobs: GitTreeEntry[], index: RegistryIndex };

	constructor(url: string, private ref = "HEAD", private fetch?: FetchLike, private credentials?: RegistryCredentials) {
		this.repo = url.slice(GITHUB_PREFIX.length);
		if (!url.startsWith(GITHUB_PREFIX) || !GITHUB_REPO_PATTERN.test(this.repo) || this.repo.includes("..")) {
			throw new RegistryError("invalid_registry_config", `A GitHub registry is written as github:owner/repository: ${url}`);
		}
		if (!GITHUB_REF_PATTERN.test(ref) || ref.includes("..")) {
			throw new RegistryError("invalid_registry_config", `The ref of ${url} is not a branch or tag name: ${ref}`);
		}
	}

	public get location(): string {
		return `https://github.com/${this.repo}` + (this.ref === "HEAD" ? "" : ` at ${this.ref}`);
	}

	public getIndex(): Promise<RegistryIndex> {
		return this.withFallback(async () => validateIndex(this.parse(
			await this.reachable(() => this.text("registry.json", this.ref), "registry.json"), "registry.json")));
	}

	public getItem(id: string): Promise<RegistryItem> {
		return this.withFallback(async () => {
			const { meta, files, entry, commit } = await this.readFolder(id, "template", REGISTRY_LIMITS, isRegistryFilePath);
			const item = validateItem(meta, files, id, entry.version ?? commit.slice(0, 12));
			if (!Object.keys(item.requires).length && entry.requires) {
				item.requires = entry.requires;
			}
			return item;
		});
	}

	public getProject(id: string): Promise<RegistryProjectItem> {
		return this.withFallback(async () => {
			const { meta, files, entry, commit } = await this.readFolder(id, "project", REGISTRY_LIMITS.project, isProjectFilePath);
			const item = validateProject(meta, files, id, entry.version ?? commit.slice(0, 12));
			if (!Object.keys(item.requires).length && entry.requires) {
				item.requires = entry.requires;
			}
			return item;
		});
	}

	/** A token of the environment that GitHub rejects must not break a public registry */
	private async withFallback<T>(read: () => Promise<T>): Promise<T> {
		try {
			return await read();
		} catch (error) {
			if (!(error instanceof RegistryError) || error.code !== "unauthorized" || !this.credentials?.fromEnvironment) {
				throw error;
			}
			this.credentials = undefined;
			this.listing = undefined;
			Util.warn("GitHub rejected the token in GH_TOKEN or GITHUB_TOKEN. Reading the registry without it.", "yellow");
			return read();
		}
	}

	private async list(): Promise<{ commit: string, blobs: GitTreeEntry[], index: RegistryIndex }> {
		if (this.listing) {
			return this.listing;
		}
		const tree = await this.tree();
		if (!Array.isArray(tree.tree) || tree.truncated) {
			throw new RegistryError("invalid_payload", `GitHub did not list all files of ${this.repo}; the repository is too large.`);
		}
		if (typeof tree.sha !== "string" || !GIT_SHA_PATTERN.test(tree.sha)) {
			throw new RegistryError("invalid_payload", `GitHub did not name the commit of ${this.location}.`);
		}
		// everything below is read at this commit, so the listing and the files cannot differ
		const commit = tree.sha;

		const index = validateIndex(this.parse(await this.text("registry.json", commit), "registry.json"));
		const blobs = (tree.tree as GitTreeEntry[]).filter(x => x && x.type === "blob" && typeof x.path === "string");
		return this.listing = { commit, blobs, index };
	}

	/** The template.json and the files of an item's folder, read at one commit */
	private async readFolder(
		id: string, type: "template" | "project", limits: RegistryFileLimits, isAllowed: (filePath: unknown) => boolean
	): Promise<{ meta: unknown, files: RegistryItemFile[], entry: RegistryIndex["items"][number], commit: string }> {
		const { commit, blobs, index } = await this.list();
		const entry = index.items.find(item => item.id === id);
		if (!entry) {
			throw new RegistryError("not_found", `${this.location} has no item "${id}".`);
		}
		// before any file is read: the index names the type as well
		checkItemType({ type: entry.type }, type, id);
		const folder = entry.path ?? id;
		const prefix = `${folder}/${FILES_FOLDER}/`;
		if (!blobs.some(x => x.path === `${folder}/${TEMPLATE_FILE}`)) {
			throw new RegistryError("not_found", `${this.location} has no ${folder}/${TEMPLATE_FILE}.`);
		}
		const listed = blobs.filter(x => x.path.startsWith(prefix));
		if (listed.length > limits.files) {
			throw new RegistryError("too_large", `The item has ${listed.length} files; the limit is ${limits.files}.`);
		}
		if (listed.reduce((sum, x) => sum + (x.size ?? 0), 0) > limits.itemBytes) {
			throw new RegistryError("too_large", `The item's files are larger than ${limits.itemBytes} bytes in total.`);
		}

		const meta = this.parse(await this.text(`${folder}/${TEMPLATE_FILE}`, commit), `${folder}/${TEMPLATE_FILE}`);
		const files: RegistryItemFile[] = [];
		for (const blob of listed) {
			const relative = blob.path.slice(prefix.length);
			// checked before any request: the path becomes part of the URL
			if (!isAllowed(relative)) {
				throw new RegistryError("invalid_payload", `The item has a file path that is not allowed: ${relative.replace(UNPRINTABLE, " ")}`);
			}
		}
		// a few at a time: one by one, a project of a thousand files takes minutes
		for (let start = 0; start < listed.length; start += DOWNLOAD_BATCH) {
			const batch = listed.slice(start, start + DOWNLOAD_BATCH);
			const data = await Promise.all(batch.map(blob => this.blob(blob, commit, limits.fileBytes)));
			batch.forEach((blob, index) => files.push({ path: blob.path.slice(prefix.length), data: data[index] }));
		}
		checkItemType(meta, type, id);
		return { meta, files, entry, commit };
	}

	private async tree(): Promise<{ sha?: unknown, truncated?: unknown, tree?: unknown }> {
		const url = `${GITHUB_API}/repos/${this.repo}/git/trees/${encodeURIComponent(this.ref)}?recursive=1`;
		return this.reachable(async () =>
			await getJson(url, { fetch: this.fetch, accept: "application/vnd.github+json", credentials: this.credentials }) as object);
	}

	/** The first request to a repository: without a token GitHub answers "not found" for a private one */
	private async reachable<T>(read: () => Promise<T>, filePath?: string): Promise<T> {
		try {
			return await read();
		} catch (error) {
			if (error instanceof RegistryError && error.code === "not_found" && !this.credentials) {
				const hinted = new RegistryError("not_found", (filePath ? `${filePath} was not found in ${this.location}. ` : `${this.location} was not found. `) +
					`If the repository is private, set GH_TOKEN or add the registry with --global --header.`);
				hinted.status = error.status;
				throw hinted;
			}
			throw error;
		}
	}

	private parse(text: string, filePath: string): unknown {
		try {
			return parseRegistryJson(text);
		} catch {
			throw new RegistryError("invalid_payload", `${filePath} of ${this.location} is not JSON.`);
		}
	}

	private async text(filePath: string, at: string): Promise<string> {
		return (await this.file(filePath, at, REGISTRY_LIMITS.responseBytes)).toString("utf8");
	}

	private file(filePath: string, at: string, maxBytes: number): Promise<Buffer> {
		if (this.credentials) {
			return registryGet(`${GITHUB_API}/repos/${this.repo}/contents/${encodePath(filePath)}?ref=${encodeURIComponent(at)}`,
				{ fetch: this.fetch, maxBytes, accept: GITHUB_RAW_MEDIA, credentials: this.credentials });
		}
		return registryGet(`https://raw.githubusercontent.com/${this.repo}/${encodePath(at)}/${encodePath(filePath)}`,
			{ fetch: this.fetch, maxBytes, accept: "*/*" });
	}

	private blob(entry: GitTreeEntry, commit: string, maxBytes: number): Promise<Buffer> {
		if (!this.credentials) {
			return this.file(entry.path, commit, maxBytes);
		}
		if (typeof entry.sha !== "string" || !GIT_SHA_PATTERN.test(entry.sha)) {
			throw new RegistryError("invalid_payload", `GitHub did not name the content of ${String(entry.path).replace(UNPRINTABLE, " ")}.`);
		}
		return registryGet(`${GITHUB_API}/repos/${this.repo}/git/blobs/${entry.sha}`,
			{ fetch: this.fetch, maxBytes, accept: GITHUB_RAW_MEDIA, credentials: this.credentials });
	}
}

/** A registry as it is written in the config: a URL, or an object with `url` and, for GitHub, `ref` */
export type RegistryConfigEntry = string | { url: string, ref?: string, headers?: { [name: string]: string } };

/** The headers of an entry as written, before `${NAME}` is replaced. Problems are reported by header name only. */
export function checkRegistryHeaders(headers: unknown): { [name: string]: string } {
	if (headers === undefined) {
		return {};
	}
	if (!headers || typeof headers !== "object" || Array.isArray(headers)) {
		throw new RegistryError("invalid_registry_config", `The "headers" of a registry are an object of names and values.`);
	}
	for (const [name, value] of Object.entries(headers)) {
		if (!HEADER_NAME_PATTERN.test(name)) {
			throw new RegistryError("invalid_registry_config", `A registry header has a name that is not allowed.`);
		}
		if (typeof value !== "string" || !value.trim() || hasControlCharacters(value)) {
			throw new RegistryError("invalid_registry_config", `The value of the registry header ${name} is not allowed.`);
		}
	}
	return headers as { [name: string]: string };
}

export function hasControlCharacters(value: string): boolean {
	return CONTROL_PATTERN.test(value);
}

/** What the headers of an entry are tied to: the origin of an HTTPS registry, the repository of a GitHub one */
export function registryTarget(url: string): { key: string, origin: string } | null {
	if (url.startsWith(GITHUB_PREFIX)) {
		return { key: url.toLowerCase(), origin: GITHUB_API };
	}
	try {
		const origin = new URL(url).origin;
		return { key: origin, origin };
	} catch {
		return null;
	}
}

export function createRegistrySource(entry: RegistryConfigEntry, fetch?: FetchLike, credentials?: RegistryCredentials): RegistrySource {
	const url = typeof entry === "string" ? entry : entry?.url;
	const ref = typeof entry === "string" ? undefined : entry?.ref;
	if (typeof url !== "string" || (ref !== undefined && typeof ref !== "string")) {
		throw new RegistryError("invalid_registry_config",
			`A registry is a URL, or an object with "url" and optional "ref" and "headers".`);
	}
	if (typeof entry !== "string") {
		checkRegistryHeaders(entry.headers);
	}
	if (url.startsWith(GITHUB_PREFIX)) {
		return new GitHubRegistrySource(url, ref, fetch, credentials);
	}
	if (ref !== undefined) {
		throw new RegistryError("invalid_registry_config", `"ref" applies to github: registries only.`);
	}
	return new HttpRegistrySource(url, fetch, credentials);
}
