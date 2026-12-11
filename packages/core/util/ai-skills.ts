import * as path from "path";
import type { BaseTemplateManager } from "../templates";
import { FS_TOKEN, IFileSystem } from "../types/FileSystem";
import { NPM_ANGULAR, NPM_REACT, NPM_WEBCOMPONENTS, resolvePackage, UPGRADEABLE_PACKAGES } from "../update/package-resolve";
import { App } from "./App";
import { FsFileSystem } from "./FileSystem";
import {
	GH_SKILLS_REPO_PATH, type GitHubSkillsSource, gitTreeSha, injectGitHubMetadata, isManagedByGhSkill,
	readBundledGitHubSource, resolvePackageGitHubSource
} from "./gh-skill-metadata";
import { TEMPLATE_MANAGER } from "./GlobalConstants";


export const AI_AGENT_CHOICES = ["generic", "claude", "copilot", "cursor", "codex", "windsurf", "gemini", "junie"] as const;
export type AIAgentTarget = typeof AI_AGENT_CHOICES[number];

const AI_AGENT_SKILLS_DIRS: Record<AIAgentTarget, string> = {
	generic: ".agents/skills",
	claude: ".claude/skills",
	copilot: ".github/skills",
	cursor: ".cursor/skills",
	codex: ".codex/skills",
	windsurf: ".windsurf/skills",
	gemini: ".gemini/skills",
	junie: ".junie/skills"
};

const AI_AGENT_INSTRUCTION_FILES: Record<AIAgentTarget, string> = {
	generic: "AGENTS.md",
	claude: ".claude/CLAUDE.md",
	copilot: ".github/copilot-instructions.md",
	cursor: ".cursor/rules/cursor.mdc",
	codex: ".codex/instructions.md",
	windsurf: ".windsurf/rules/guidelines.md",
	gemini: ".gemini/GEMINI.md",
	junie: ".junie/guidelines.md"
};

export const AI_AGENT_LABELS: Record<AIAgentTarget, string> = {
	generic: "Generic (Add .agents/skills and AGENTS.md general for most assistants)",
	claude: "Claude (Add .claude/skills and CLAUDE.md)",
	copilot: "Copilot (Add .github/skills and copilot-instructions.md)",
	cursor: "Cursor (Add .cursor/skills and .cursor/rules/cursor.mdc)",
	codex: "Codex (Add .codex/skills and .codex/instructions.md)",
	windsurf: "Windsurf (Add .windsurf/skills and .windsurf/rules/guidelines.md)",
	gemini: "Gemini (Add .gemini/skills and .gemini/GEMINI.md)",
	junie: "Junie (Add .junie/skills and .junie/guidelines.md)"
};

/**
 * Returns the project-level skills directory for the given AI agent target.
 */
export function getSkillsDir(target: AIAgentTarget): string {
	return AI_AGENT_SKILLS_DIRS[target];
}

const GH_SKILL_PROJECT_DIRS = [".agents/skills", ".claude/skills", ".junie/skills"];

/** Whether a plain `gh skill list` / `gh skill update` in the project finds the agent's skills directory */
export function isScannedByGhSkill(target: AIAgentTarget): boolean {
	return GH_SKILL_PROJECT_DIRS.includes(AI_AGENT_SKILLS_DIRS[target]);
}

/**
 * Returns the agent-specific instruction file path for the given AI agent target.
 */
export function getInstructionFilePath(target: AIAgentTarget): string {
	return AI_AGENT_INSTRUCTION_FILES[target];
}

export type AIFileAction = "created" | "updated" | "skipped";

export interface AIFileActionDetail {
	path: string;
	action: AIFileAction;
}

export interface AISkillsCopyResult {
	found: number;
	skipped: number;
	failed: number;
	details: AIFileActionDetail[];
	sources: SkillsSource[];
	/** Skill folders left as they are because `gh skill` installed or updated them. Their files count as found, not as skipped. */
	managedExternally?: string[];
	/** Skill folders that `gh skill` installed or updated and that were replaced with the installed package's skills */
	replacedExternally?: string[];
	/** SKILL.md files of a tracked source that were copied without `gh skill` metadata */
	untracked?: string[];
	/** Skipped files that belong to a skill folder, as opposed to files next to the skill folders */
	skippedInSkills?: number;
}

export type SkillsSourceType = "package" | "bundled";

export type SkillsSource = (
	| { type: "package"; packageName: string; packageVersion: string; path: string }
	| { type: "bundled"; path: string }
) & {
	/** Set when the skills are written with the metadata `gh skill` tracks them by */
	github?: GitHubSkillsSource;
};

export const AGENTS_TEMPLATE_FILE = "AGENTS.md";
export const AI_CONFIG_PROJECT_ID = "ai-config";
export const AI_SKILLS_DIR_NAME = "skills";
export const AI_SKILL_FILE = "SKILL.md";
/** Name of a skill file in the bundled templates, so tools that index SKILL.md don't list the copies as a skill source */
export const AI_BUNDLED_SKILL_FILE = `${AI_SKILL_FILE}.template`;

/**
 * Returns the `files/` directory of the ai-config project template for the
 * detected framework. This is where AGENTS.md (and the bundled skills/) live
 * when no npm package is installed.
 */
function resolveTemplateFilesDir(framework: string): string | null {
	const templateManager = App.container.get<BaseTemplateManager>(TEMPLATE_MANAGER);
	const projectLib = templateManager?.getFrameworkById(framework)?.projectLibraries[0];
	const templatePaths = projectLib?.getProject(AI_CONFIG_PROJECT_ID)?.templatePaths ?? [];
	return templatePaths[0] ?? null;
}

/**
 * Returns the list of skills sources found in installed
 * Ignite UI packages that are relevant to the project's detected framework.
 * Falls back to the bundled template skills when no npm package is installed.
 */
function resolveSkillsRoots(framework: string): SkillsSource[] {
	const fs = App.container.get<IFileSystem>(FS_TOKEN);
	const roots: SkillsSource[] = [];

	const allPkgKeys = Object.keys(UPGRADEABLE_PACKAGES);
	let candidates = new Set<string>();
	if (framework === "angular") {
		candidates.add(NPM_ANGULAR);
	} else if (framework === "react") {
		candidates.add(NPM_REACT);
	} else if (framework === "webcomponents") {
		candidates.add(NPM_WEBCOMPONENTS);
	} else {
		// NPM_REACT and NPM_WEBCOMPONENTS are OSS-only and not in UPGRADEABLE_PACKAGES, so add them explicitly
		candidates = new Set([...allPkgKeys, NPM_REACT, NPM_WEBCOMPONENTS]);
	}

	for (const pkg of candidates) {
		const resolved = resolvePackage(pkg as keyof typeof UPGRADEABLE_PACKAGES);
		const skillsRoot = `node_modules/${resolved}/${AI_SKILLS_DIR_NAME}`;
		if (fs.directoryExists(skillsRoot) && !roots.some(r => r.path === skillsRoot)) {
			let version = "unknown";
			try {
				const pkgJson = JSON.parse(fs.readFile(`node_modules/${resolved}/package.json`));
				version = pkgJson.version ?? "unknown";
			} catch { /* version stays unknown */ }
			roots.push({ type: "package", packageName: resolved, packageVersion: version, path: skillsRoot });
		}
	}

	if (!roots.length) {
		// if no root discovered, take the root from the appropriate project template files:
		const filesDir = resolveTemplateFilesDir(framework);
		if (filesDir) {
			roots.push({ type: "bundled", path: path.join(filesDir, AI_SKILLS_DIR_NAME) });
		}
	}

	return roots;
}

/**
 * Copies skill files from the installed Ignite UI package(s) into the
 * skills directories for each of the given AI agents.
 * @param agents – list of AI agent targets to copy skills for
 */
export function copyAISkillsToProject(agents: AIAgentTarget[], framework: string): AISkillsCopyResult {
	const result: AISkillsCopyResult = {
		found: 0, skipped: 0, failed: 0, details: [], sources: [], managedExternally: [], replacedExternally: [], untracked: [],
		skippedInSkills: 0
	};
	// Destination writes respect the App FS (which may be virtual):
	const destFs = App.container.get<IFileSystem>(FS_TOKEN);
	// Bundled skills are template files outside the project, read from the physical FS:
	const physicalFs = new FsFileSystem();
	const skillsSources = resolveSkillsRoots(framework);

	if (!skillsSources.length) {
		return result;
	}

	result.sources = skillsSources;
	const multiRoot = skillsSources.length > 1;

	for (const source of skillsSources) {
		// package skills are read through the App FS that found them, whose root may not be the cwd
		const srcFs = source.type === "package" ? destFs : physicalFs;
		const skillsRoot = source.path;
		const pkgDirName = multiRoot ? path.basename(path.dirname(skillsRoot)) : "";
		const files = srcFs.glob(skillsRoot, "**/*").map(p => {
			// Strip the leading '/' of tree-rooted paths (NgTreeFileSystem) so both sides resolve against
			// the same base; native path.relative is case-insensitive on Windows, where glob upper-cases the drive letter
			let rel = path.relative(skillsRoot.replace(/^\//, ""), p.replace(/^\//, "")).replace(/\\/g, "/");
			if (source.type === "bundled" && path.posix.basename(rel) === AI_BUNDLED_SKILL_FILE) {
				rel = rel.slice(0, -AI_BUNDLED_SKILL_FILE.length) + AI_SKILL_FILE;
			}
			return { src: p, rel };
		});

		const github = source.type === "package"
			? resolvePackageGitHubSource(source.packageName, source.packageVersion)
			: readBundledGitHubSource(physicalFs, skillsRoot);
		if (github) {
			source.github = github;
		}

		const contents = new Map<string, string>();
		for (const file of files) {
			let content = srcFs.readFile(file.src);
			const [skillDir, fileName, ...deeper] = file.rel.split("/");
			if (github && fileName === AI_SKILL_FILE && !deeper.length) {
				const treeSha = github.treeShas?.[skillDir] ?? (source.type === "package"
					? gitTreeSha(srcFs, `${skillsRoot}/${skillDir}`)
					: null);
				const tracked = treeSha && injectGitHubMetadata(content, {
					repo: github.repo,
					path: `${GH_SKILLS_REPO_PATH}/${skillDir}`,
					ref: github.ref,
					treeSha,
					pinned: github.pinned,
					// package skills too: a later run that falls back to the bundled skills must replace them
					managedByCli: true
				});
				if (tracked) {
					content = tracked;
				} else {
					result.untracked!.push(file.rel);
				}
			}
			contents.set(file.rel, content);
		}

		for (const agent of agents) {
			const outputDir = multiRoot ? `${getSkillsDir(agent)}/${pkgDirName}` : getSkillsDir(agent);
			const managed = new Map<string, boolean>();
			/** Whether the skill folder in the project is one that `gh skill` installed or updated */
			const isManagedExternally = (skillDir: string): boolean => {
				if (!managed.has(skillDir)) {
					const skillFile = `${outputDir}/${skillDir}/${AI_SKILL_FILE}`;
					let external = false;
					try {
						external = destFs.fileExists(skillFile) && isManagedByGhSkill(destFs.readFile(skillFile));
					} catch { /* unreadable: treat as the CLI's own */ }
					managed.set(skillDir, external);
					if (external && source.type === "bundled") {
						result.managedExternally!.push(`${outputDir}/${skillDir}`);
					}
				}
				return managed.get(skillDir)!;
			};

			for (const file of files) {
				result.found++;
				const dest = `${outputDir}/${file.rel}`;
				const separator = file.rel.indexOf("/");
				const skillDir = separator > 0 ? file.rel.slice(0, separator) : null;
				const external = skillDir !== null && isManagedExternally(skillDir);
				// bundled skills leave such a folder as it is; a package is the version the project uses, so its skills replace it
				if (external && source.type === "bundled") {
					continue;
				}

				const newContent = contents.get(file.rel)!;
				try {
					if (destFs.fileExists(dest)) {
						const existingContent = destFs.readFile(dest);
						if (existingContent === newContent) {
							result.skipped++;
							if (separator > 0) {
								result.skippedInSkills!++;
							}
							result.details.push({ path: dest, action: "skipped" });
							continue;
						}
						destFs.writeFile(dest, newContent);
						result.details.push({ path: dest, action: "updated" });
						if (external && file.rel === `${skillDir}/${AI_SKILL_FILE}`) {
							result.replacedExternally!.push(`${outputDir}/${skillDir}`);
						}
					} else {
						destFs.writeFile(dest, newContent);
						result.details.push({ path: dest, action: "created" });
					}
				} catch {
					result.failed++;
				}
			}
		}
	}

	return result;
}

/**
 * Resolves the AGENTS.md source file content from the bundled project template files.
 * AGENTS.md lives only in the template files/ directory, not in npm packages.
 */
function resolveAgentsContent(framework: string): string | null {
	const filesDir = resolveTemplateFilesDir(framework.toLowerCase());
	if (!filesDir) {
		return null;
	}

	try {
		return new FsFileSystem().readFile(path.join(filesDir, AGENTS_TEMPLATE_FILE));
	} catch {
		return null;
	}
}

/**
 * Copies the AGENTS.md content into agent-specific instruction files for
 * each of the given agents.
 * @param agents – list of AI agent targets to create instruction files for
 */
export function copyAgentInstructionFiles(agents: AIAgentTarget[], framework: string): AISkillsCopyResult {
	const result: AISkillsCopyResult = { found: 0, skipped: 0, failed: 0, details: [], sources: [] };
	const content = resolveAgentsContent(framework);
	if (!content) {
		return result;
	}

	const destFs = App.container.get<IFileSystem>(FS_TOKEN);

	for (const agent of agents) {
		result.found++;
		const dest = getInstructionFilePath(agent);
		const fileContent = agent === "cursor"
			? `---\ncontext: true\npriority: high\nscope: project\n---\n${content}`
			: content;
		try {
			if (destFs.fileExists(dest)) {
				const existing = destFs.readFile(dest);
				if (existing === fileContent) {
					result.skipped++;
					result.details.push({ path: dest, action: "skipped" });
					continue;
				}
				destFs.writeFile(dest, fileContent);
				result.details.push({ path: dest, action: "updated" });
			} else {
				destFs.writeFile(dest, fileContent);
				result.details.push({ path: dest, action: "created" });
			}
		} catch {
			result.failed++;
		}
	}

	return result;
}
