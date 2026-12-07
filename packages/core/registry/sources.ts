import { registryGet, registryGetJson } from "./http";
import { FetchLike, RegistryError, RegistryIndex, RegistryItem, RegistryItemFile, RegistrySource } from "./types";
import { decodeItemFiles, isSafeRelativePath, REGISTRY_LIMITS, validateIndex, validateItem } from "./validate";

const NAME_PLACEHOLDER = "{name}";
const INDEX_NAME = "registry";
const GITHUB_PREFIX = "github:";
const GITHUB_REPO_PATTERN = /^[\w.-]+\/[\w.-]+$/;
const GITHUB_REF_PATTERN = /^[\w.-]+(\/[\w.-]+)*$/;
const TEMPLATE_FILE = "template.json";
const FILES_FOLDER = "files";

/** One JSON document per item at a URL with a `{name}` placeholder; `registry` in its place gives the index */
export class HttpRegistrySource implements RegistrySource {
	constructor(private urlTemplate: string, private fetch?: FetchLike) {
		if (!urlTemplate.startsWith("https://") || !urlTemplate.includes(NAME_PLACEHOLDER)) {
			throw new RegistryError("invalid_registry_config",
				`A registry URL must start with https:// and contain ${NAME_PLACEHOLDER}: ${urlTemplate}`);
		}
	}

	public get location(): string {
		return this.urlTemplate;
	}

	public async getIndex(): Promise<RegistryIndex> {
		return validateIndex(await registryGetJson(this.url(INDEX_NAME), { fetch: this.fetch }));
	}

	public async getItem(id: string): Promise<RegistryItem> {
		const raw = await registryGetJson(this.url(id), { fetch: this.fetch });
		return validateItem(raw, decodeItemFiles(raw), id);
	}

	private url(name: string): string {
		return this.urlTemplate.split(NAME_PLACEHOLDER).join(encodeURIComponent(name));
	}
}

interface GitTreeEntry {
	path: string;
	type: string;
	size?: number;
}

/** A public repository with `registry.json` at the root and a template folder (`template.json`, `files/`) per item */
export class GitHubRegistrySource implements RegistrySource {
	private repo: string;

	constructor(url: string, private ref = "HEAD", private fetch?: FetchLike) {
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

	public async getIndex(): Promise<RegistryIndex> {
		return validateIndex(await registryGetJson(this.raw("registry.json"), { fetch: this.fetch }));
	}

	public async getItem(id: string): Promise<RegistryItem> {
		const entry = (await this.getIndex()).items.find(item => item.id === id);
		if (!entry) {
			throw new RegistryError("not_found", `${this.location} has no item "${id}".`);
		}
		const folder = entry.path ?? id;
		const tree = await registryGetJson(
			`https://api.github.com/repos/${this.repo}/git/trees/${encodeURIComponent(this.ref)}?recursive=1`,
			{ fetch: this.fetch, accept: "application/vnd.github+json" }
		) as { sha?: unknown, truncated?: unknown, tree?: unknown };
		if (!Array.isArray(tree.tree) || tree.truncated) {
			throw new RegistryError("invalid_payload", `GitHub did not list all files of ${this.repo}; the repository is too large.`);
		}

		const prefix = `${folder}/${FILES_FOLDER}/`;
		const blobs = (tree.tree as GitTreeEntry[]).filter(x => x && x.type === "blob" && typeof x.path === "string");
		if (!blobs.some(x => x.path === `${folder}/${TEMPLATE_FILE}`)) {
			throw new RegistryError("not_found", `${this.location} has no ${folder}/${TEMPLATE_FILE}.`);
		}
		const listed = blobs.filter(x => x.path.startsWith(prefix));
		if (listed.length > REGISTRY_LIMITS.files) {
			throw new RegistryError("too_large", `The item has ${listed.length} files; the limit is ${REGISTRY_LIMITS.files}.`);
		}
		if (listed.reduce((sum, x) => sum + (x.size ?? 0), 0) > REGISTRY_LIMITS.itemBytes) {
			throw new RegistryError("too_large", `The item's files are larger than ${REGISTRY_LIMITS.itemBytes} bytes in total.`);
		}

		const meta = await registryGetJson(this.raw(`${folder}/${TEMPLATE_FILE}`), { fetch: this.fetch });
		const files: RegistryItemFile[] = [];
		for (const blob of listed) {
			const relative = blob.path.slice(prefix.length);
			// checked before the request: the path becomes part of the URL
			if (!isSafeRelativePath(relative)) {
				throw new RegistryError("invalid_payload", `The item has a file path that is not allowed: ${relative}`);
			}
			files.push({
				path: relative,
				data: await registryGet(this.raw(blob.path), { fetch: this.fetch, maxBytes: REGISTRY_LIMITS.fileBytes, accept: "*/*" })
			});
		}
		const commit = typeof tree.sha === "string" && /^[0-9a-f]{40}$/.test(tree.sha) ? tree.sha.slice(0, 12) : undefined;
		const item = validateItem(meta, files, id, entry.version ?? commit);
		if (!Object.keys(item.requires).length && entry.requires) {
			item.requires = entry.requires;
		}
		return item;
	}

	private raw(filePath: string): string {
		const encode = (value: string) => value.split("/").map(encodeURIComponent).join("/");
		return `https://raw.githubusercontent.com/${this.repo}/${encode(this.ref)}/${encode(filePath)}`;
	}
}

/** A registry as it is written in the config: a URL, or an object with `url` and, for GitHub, `ref` */
export type RegistryConfigEntry = string | { url: string, ref?: string };

export function createRegistrySource(entry: RegistryConfigEntry, fetch?: FetchLike): RegistrySource {
	const url = typeof entry === "string" ? entry : entry?.url;
	const ref = typeof entry === "string" ? undefined : entry?.ref;
	if (typeof url !== "string" || (ref !== undefined && typeof ref !== "string")) {
		throw new RegistryError("invalid_registry_config", `A registry is a URL, or an object with "url" and an optional "ref".`);
	}
	if (url.startsWith(GITHUB_PREFIX)) {
		return new GitHubRegistrySource(url, ref, fetch);
	}
	if (ref !== undefined) {
		throw new RegistryError("invalid_registry_config", `"ref" applies to github: registries only.`);
	}
	return new HttpRegistrySource(url, fetch);
}
