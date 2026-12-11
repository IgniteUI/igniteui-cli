import { createHash } from "crypto";
import * as path from "path";
import type { IFileSystem } from "../types/FileSystem";
import { FEED_ANGULAR, NPM_ANGULAR, NPM_REACT, NPM_WEBCOMPONENTS } from "../update/package-resolve";

/** Where a skills source lives on GitHub, as `gh skill` records it */
export interface GitHubSkillsSource {
	/** Repository URL, e.g. `https://github.com/IgniteUI/igniteui-angular` */
	repo: string;
	/** Full ref, e.g. `refs/tags/22.3.1` */
	ref: string;
	/** Version `gh skill update` keeps the skills at until `--unpin` */
	pinned?: string;
	/** Known git tree SHA per skill folder; computed from the files when missing */
	treeShas?: { [skillDir: string]: string };
}

export interface GitHubSkillMetadata {
	repo: string;
	/** Path of the skill folder in the repository, e.g. `skills/igniteui-angular-theming` */
	path: string;
	ref: string;
	treeSha: string;
	pinned?: string;
	/** Marks a folder written by the CLI, see `isManagedByGhSkill` */
	managedByCli?: boolean;
}

/** Record written next to a bundled `skills/` folder by the tools that copy it from the framework repository */
export const AI_SKILLS_SOURCE_FILE = "skills-source.json";
export const GH_SKILLS_REPO_PATH = "skills";
export const CLI_MANAGED_KEY = "managed-by";
export const CLI_MANAGED_VALUE = "igniteui-cli";

const GITHUB_KEYS = ["github-path", "github-pinned", "github-ref", "github-repo", "github-tree-sha"];
const REPO_PATTERN = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/;
const REF_PATTERN = /^refs\/(tags|heads)\/[\w.+-]+(\/[\w.+-]+)*$/;
const VERSION_PATTERN = /^[A-Za-z0-9][\w.+-]*$/;
const SHA_PATTERN = /^[0-9a-f]{40}$/;

const PACKAGE_REPOS: { [packageName: string]: string } = {
	[NPM_ANGULAR]: "https://github.com/IgniteUI/igniteui-angular",
	[FEED_ANGULAR]: "https://github.com/IgniteUI/igniteui-angular",
	[NPM_REACT]: "https://github.com/IgniteUI/igniteui-react",
	[NPM_WEBCOMPONENTS]: "https://github.com/IgniteUI/igniteui-webcomponents"
};

/**
 * The only place that derives the GitHub ref of a package version.
 * Returns null for packages that are not published from a known repository or have no readable version.
 */
export function resolvePackageGitHubSource(packageName: string, packageVersion: string): GitHubSkillsSource | null {
	const repo = PACKAGE_REPOS[packageName];
	if (!repo || packageVersion === "unknown" || !VERSION_PATTERN.test(packageVersion)) {
		return null;
	}
	return { repo, ref: `refs/tags/${packageVersion}`, pinned: packageVersion };
}

/** Reads the source record of a bundled skills folder. Returns null when it is missing or not usable. */
export function readBundledGitHubSource(fs: IFileSystem, skillsRoot: string): GitHubSkillsSource | null {
	try {
		const record = JSON.parse(fs.readFile(path.join(path.dirname(skillsRoot), AI_SKILLS_SOURCE_FILE)));
		if (!REPO_PATTERN.test(record.repo) || !REF_PATTERN.test(record.ref)) {
			return null;
		}
		const treeShas: { [skillDir: string]: string } = {};
		for (const [skillDir, sha] of Object.entries(record.skills ?? {})) {
			if (typeof sha === "string" && SHA_PATTERN.test(sha)) {
				treeShas[skillDir] = sha;
			}
		}
		return { repo: record.repo, ref: record.ref, treeShas };
	} catch {
		return null;
	}
}

interface TreeNode {
	files: Map<string, Buffer>;
	dirs: Map<string, TreeNode>;
}

function hashObject(type: string, body: Buffer): Buffer {
	return createHash("sha1").update(`${type} ${body.length}\0`).update(body).digest();
}

function hashTree(node: TreeNode): Buffer {
	const entries: { sortKey: Buffer, entry: Buffer }[] = [];
	for (const [name, content] of node.files) {
		entries.push({
			sortKey: Buffer.from(name),
			entry: Buffer.concat([Buffer.from(`100644 ${name}\0`), hashObject("blob", content)])
		});
	}
	for (const [name, dir] of node.dirs) {
		entries.push({
			// git orders tree entries as if directory names ended with a slash
			sortKey: Buffer.from(`${name}/`),
			entry: Buffer.concat([Buffer.from(`40000 ${name}\0`), hashTree(dir)])
		});
	}
	entries.sort((a, b) => Buffer.compare(a.sortKey, b.sortKey));
	return hashObject("tree", Buffer.concat(entries.map(e => e.entry)));
}

/**
 * Computes the git tree SHA of a directory from its files, as `git ls-tree` reports it.
 * Every file is taken as a non-executable text file, so a folder with executable or binary files
 * gets a SHA that differs from git's. Returns null for a folder without files.
 */
export function gitTreeSha(fs: IFileSystem, dir: string): string | null {
	// tree-rooted paths (NgTreeFileSystem) come with a leading '/'
	const base = dir.replace(/^\//, "");
	const root: TreeNode = { files: new Map(), dirs: new Map() };
	const filePaths = fs.glob(dir, "**/*");
	for (const filePath of filePaths) {
		const segments = path.relative(base, filePath.replace(/^\//, "")).split(/[\\/]/);
		let node = root;
		for (const segment of segments.slice(0, -1)) {
			let next = node.dirs.get(segment);
			if (!next) {
				next = { files: new Map(), dirs: new Map() };
				node.dirs.set(segment, next);
			}
			node = next;
		}
		node.files.set(segments[segments.length - 1], Buffer.from(fs.readFile(filePath), "utf8"));
	}
	return filePaths.length ? hashTree(root).toString("hex") : null;
}

interface Frontmatter {
	eol: string;
	/** Lines between the delimiters */
	lines: string[];
	/** Everything from the closing delimiter on */
	rest: string;
}

function parseFrontmatter(content: string): Frontmatter | null {
	// gh does not read a frontmatter that follows a byte order mark
	const text = content.replace(/^\uFEFF/, "");
	const first = /^---(\r?\n)/.exec(text);
	if (!first) {
		return null;
	}
	const eol = first[1];
	const lines: string[] = [];
	let position = first[0].length;
	while (position < text.length) {
		let end = text.indexOf("\n", position);
		end = end < 0 ? text.length : end + 1;
		const line = text.slice(position, end).replace(/\r?\n$/, "");
		if (line === "---") {
			return { eol, lines, rest: text.slice(position) };
		}
		lines.push(line);
		position = end;
	}
	return null;
}

interface MetadataBlock {
	/** Index of the `metadata:` line, -1 when the frontmatter has none */
	start: number;
	/** Index after the last line of the block */
	end: number;
	indent: string;
}

/** Locates a block-style `metadata:` mapping. Returns null for any other form of the key. */
function findMetadataBlock(lines: string[]): MetadataBlock | null {
	const start = lines.findIndex(line => /^metadata\s*:/.test(line));
	if (start < 0) {
		return { start: -1, end: -1, indent: "  " };
	}
	if (!/^metadata\s*:\s*(#.*)?$/.test(lines[start])) {
		return null;
	}
	let end = start + 1;
	let indent = "";
	for (let i = start + 1; i < lines.length; i++) {
		const line = lines[i];
		if (!line.trim()) {
			continue;
		}
		const lineIndent = /^[ \t]*/.exec(line)![0];
		if (!lineIndent) {
			break;
		}
		if (line.trim().startsWith("#")) {
			continue;
		}
		if (!indent) {
			if (line.trim().startsWith("-")) {
				return null;
			}
			indent = lineIndent;
		}
		end = i + 1;
	}
	return { start, end, indent: indent || "  " };
}

function unquote(value: string): string {
	const trimmed = value.trim();
	const quoted = /^(["'])(.*)\1$/.exec(trimmed);
	return quoted ? quoted[2] : trimmed.replace(/\s+#.*$/, "");
}

/** Returns the direct string entries of the `metadata:` mapping in a SKILL.md frontmatter */
export function readSkillMetadata(content: string): { [key: string]: string } {
	const result: { [key: string]: string } = {};
	const frontmatter = parseFrontmatter(content);
	const block = frontmatter && findMetadataBlock(frontmatter.lines);
	if (!frontmatter || !block || block.start < 0) {
		return result;
	}
	for (const line of frontmatter.lines.slice(block.start + 1, block.end)) {
		const entry = /^([ \t]*)([\w-]+)\s*:(.*)$/.exec(line);
		if (entry && entry[1] === block.indent) {
			result[entry[2]] = unquote(entry[3]);
		}
	}
	return result;
}

/**
 * True when `gh skill` installed or updated the skill: it has GitHub metadata but not the CLI's marker,
 * which `gh` drops when it rewrites the folder.
 */
export function isManagedByGhSkill(content: string): boolean {
	const metadata = readSkillMetadata(content);
	return !!metadata["github-repo"] && metadata[CLI_MANAGED_KEY] !== CLI_MANAGED_VALUE;
}

function yamlScalar(value: string): string {
	// quote what YAML would read as a number, e.g. the tag 1.0
	return /^[-+]?(\d[\d_]*\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(value) || /^0[xo]/.test(value) ? `"${value}"` : value;
}

/**
 * Adds the metadata `gh skill` uses to track a skill to a SKILL.md frontmatter, replacing earlier values.
 * Drops a leading byte order mark.
 * Returns null when the file has no frontmatter or a `metadata` key that a text edit cannot extend.
 */
export function injectGitHubMetadata(content: string, meta: GitHubSkillMetadata): string | null {
	const frontmatter = parseFrontmatter(content);
	const block = frontmatter && findMetadataBlock(frontmatter.lines);
	if (!frontmatter || !block) {
		return null;
	}

	const values: [string, string | undefined][] = [
		["github-path", meta.path],
		["github-pinned", meta.pinned && yamlScalar(meta.pinned)],
		["github-ref", meta.ref],
		["github-repo", meta.repo],
		["github-tree-sha", meta.treeSha],
		[CLI_MANAGED_KEY, meta.managedByCli ? CLI_MANAGED_VALUE : undefined]
	];
	const added = values.filter(([, value]) => value).map(([key, value]) => `${block.indent}${key}: ${value}`);

	const lines = frontmatter.lines;
	let result: string[];
	if (block.start < 0) {
		result = [...lines, "metadata:", ...added];
	} else {
		const owned = [...GITHUB_KEYS, CLI_MANAGED_KEY];
		const kept = lines.slice(block.start + 1, block.end).filter(line => {
			const entry = /^([ \t]*)([\w-]+)\s*:/.exec(line);
			return !(entry && entry[1] === block.indent && owned.includes(entry[2]));
		});
		result = [...lines.slice(0, block.start + 1), ...kept, ...added, ...lines.slice(block.end)];
	}

	const { eol, rest } = frontmatter;
	return `---${eol}${result.map(line => line + eol).join("")}${rest}`;
}
