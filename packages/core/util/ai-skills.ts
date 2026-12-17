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


/** Every value `--agents` accepts besides `none` */
export const AI_AGENT_CHOICES = ["generic", "claude", "copilot", "antigravity", "cursor", "codex", "windsurf", "gemini", "junie"] as const;
/** A value of `--agents` besides `none` */
export type AIAgentTarget = typeof AI_AGENT_CHOICES[number];

/**
 * The agents the prompts offer: one for each skills folder agents read, and Antigravity, which Google moves Gemini CLI
 * users to. It writes `.agents/skills` and a root `GEMINI.md`, which Antigravity reads, and so does Gemini CLI, which
 * reads `AGENTS.md` only when its `context.fileName` setting lists it. The other values are still accepted by
 * `--agents`: `gemini`, the earlier name of `antigravity`, writes what `antigravity` writes, and the rest write what
 * `generic` writes.
 */
export const AI_AGENT_PROMPT_CHOICES = ["generic", "claude", "copilot", "antigravity"] as const satisfies readonly AIAgentTarget[];
/** An agent the prompts offer */
export type AIAgentPromptChoice = typeof AI_AGENT_PROMPT_CHOICES[number];

/** Where the files for an agent go in the project */
interface AIAgentLocations {
	/** The project-level skills folder */
	skillsDir: string;
	/** The instruction file, which gets the `AGENTS.md` template */
	instructionFile: string;
}

const GENERIC_LOCATIONS: AIAgentLocations = { skillsDir: ".agents/skills", instructionFile: "AGENTS.md" };
const ANTIGRAVITY_LOCATIONS: AIAgentLocations = { skillsDir: GENERIC_LOCATIONS.skillsDir, instructionFile: "GEMINI.md" };

/** Cursor, Codex, Windsurf/Devin and Junie read the generic locations, so they get what `generic` writes */
const AI_AGENT_LOCATIONS: Record<AIAgentTarget, AIAgentLocations> = {
	generic: GENERIC_LOCATIONS,
	claude: { skillsDir: ".claude/skills", instructionFile: ".claude/CLAUDE.md" },
	copilot: { skillsDir: ".github/skills", instructionFile: ".github/copilot-instructions.md" },
	antigravity: ANTIGRAVITY_LOCATIONS,
	cursor: GENERIC_LOCATIONS,
	codex: GENERIC_LOCATIONS,
	windsurf: GENERIC_LOCATIONS,
	gemini: ANTIGRAVITY_LOCATIONS,
	junie: GENERIC_LOCATIONS
};

/** Where earlier CLI versions wrote the files for the agents whose locations changed */
const AI_AGENT_LEGACY_LOCATIONS: Partial<Record<AIAgentTarget, AIAgentLocations>> = {
	cursor: { skillsDir: ".cursor/skills", instructionFile: ".cursor/rules/cursor.mdc" },
	codex: { skillsDir: ".codex/skills", instructionFile: ".codex/instructions.md" },
	windsurf: { skillsDir: ".windsurf/skills", instructionFile: ".windsurf/rules/guidelines.md" },
	gemini: { skillsDir: ".gemini/skills", instructionFile: ".gemini/GEMINI.md" },
	junie: { skillsDir: ".junie/skills", instructionFile: ".junie/guidelines.md" }
};

/** A skills folder or instruction file that earlier CLI versions wrote, and the one written in its place now */
export interface AILegacyLocation {
	/** `skillsDir` for a skills folder, `instructionFile` for an instruction file */
	kind: keyof AIAgentLocations;
	/** Where earlier versions wrote it */
	path: string;
	/** Where it is written now */
	replacement: string;
}

/** The skills folders and instruction files that earlier CLI versions wrote, each with its replacement */
export const AI_LEGACY_LOCATIONS: readonly AILegacyLocation[] = Object.entries(AI_AGENT_LEGACY_LOCATIONS)
	.flatMap(([agent, legacy]) => (["skillsDir", "instructionFile"] as const).map(kind => ({
		kind, path: legacy![kind], replacement: AI_AGENT_LOCATIONS[agent as AIAgentTarget][kind]
	})));

/** Whether a folder holds an Ignite UI skill: a skill folder named `igniteui-*`, directly in it or in a package folder */
export function holdsIgniteUISkills(fs: IFileSystem, dir: string): boolean {
	return fs.directoryExists(dir) && fs.glob(dir, "**/SKILL.md")
		.some(file => /(^|\/)igniteui-[^/]+\/SKILL\.md$/.test(file.replace(/\\/g, "/")));
}

/** Whether a file holds Ignite UI instructions: it names Ignite UI or an `igniteui` package, as each `AGENTS.md` template does */
export function holdsIgniteUIInstructions(fs: IFileSystem, file: string): boolean {
	try {
		return fs.fileExists(file) && /ignite\s?ui/i.test(fs.readFile(file));
	} catch {
		return false;
	}
}

export const AI_AGENT_LABELS: Record<AIAgentTarget, string> = {
	generic: "Generic (Add .agents/skills and AGENTS.md: Codex, Cursor, Junie, Devin, Copilot and others)",
	claude: "Claude (Add .claude/skills and CLAUDE.md)",
	copilot: "Copilot (Add .github/skills and copilot-instructions.md)",
	antigravity: "Antigravity (Add .agents/skills and GEMINI.md)",
	cursor: "Cursor (Add .agents/skills and AGENTS.md)",
	codex: "Codex (Add .agents/skills and AGENTS.md)",
	windsurf: "Windsurf/Devin (Add .agents/skills and AGENTS.md)",
	gemini: "Gemini (Add .agents/skills and GEMINI.md)",
	junie: "Junie (Add .agents/skills and AGENTS.md)"
};

/** One location of each of the given agents, without duplicates */
function uniqueLocations(targets: readonly AIAgentTarget[], kind: keyof AIAgentLocations): string[] {
	return [...new Set(targets.map(target => AI_AGENT_LOCATIONS[target][kind]))];
}

/**
 * Returns the project-level skills directory for the given AI agent target.
 */
export function getSkillsDir(target: AIAgentTarget): string {
	return AI_AGENT_LOCATIONS[target].skillsDir;
}

/** The project-level skills directories of the given agents, without duplicates */
export function getSkillsDirs(targets: readonly AIAgentTarget[]): string[] {
	return uniqueLocations(targets, "skillsDir");
}

const GH_SKILL_PROJECT_DIRS = [".agents/skills", ".claude/skills", ".junie/skills"];

/** Whether a plain `gh skill list` / `gh skill update` in the project finds the agent's skills directory */
export function isScannedByGhSkill(target: AIAgentTarget): boolean {
	return GH_SKILL_PROJECT_DIRS.includes(getSkillsDir(target));
}

/**
 * Returns the agent-specific instruction file path for the given AI agent target.
 */
export function getInstructionFilePath(target: AIAgentTarget): string {
	return AI_AGENT_LOCATIONS[target].instructionFile;
}

/** The instruction files of the given agents, without duplicates */
export function getInstructionFilePaths(targets: readonly AIAgentTarget[]): string[] {
	return uniqueLocations(targets, "instructionFile");
}

/** `kept`: an instruction file that differs from the Ignite UI instructions, left as it is because it may be the user's own */
export type AIFileAction = "created" | "updated" | "skipped" | "kept";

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
	/** Notes on files that were left as they are: copies earlier CLI versions wrote elsewhere, and instruction files that differ from ours */
	notes?: string[];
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
	const genericDir = GENERIC_LOCATIONS.skillsDir;
	const writesGeneric = getSkillsDirs(agents).includes(genericDir);
	/** Folders of earlier CLI versions that hold a skill the generic folder has now */
	const legacyCopies = new Set<string>();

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

		for (const skillsDir of getSkillsDirs(agents)) {
			const outputDir = multiRoot ? `${skillsDir}/${pkgDirName}` : skillsDir;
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

		if (writesGeneric) {
			// the skills of this source that are complete and current in the generic folder after this run: every file written
			// or already the same, or the folder left as it is because gh skill manages it. A skill with a file whose write
			// failed may be incomplete or outdated, so its old copy is not called a leftover.
			const genericOut = multiRoot ? `${genericDir}/${pkgDirName}` : genericDir;
			const handled = new Set(result.details.map(detail => detail.path));
			const keptByGhSkill = new Set(result.managedExternally);
			const skillDirs = files
				.filter(f => /^[^/]+\/SKILL\.md$/.test(f.rel))
				.map(f => path.posix.dirname(f.rel))
				.filter(skillDir => keptByGhSkill.has(`${genericOut}/${skillDir}`) || files
					.filter(f => f.rel.startsWith(`${skillDir}/`))
					.every(f => handled.has(`${genericOut}/${f.rel}`)));
			// earlier versions put a package's skills in a folder of its own when several packages had skills
			const packageDir = source.type === "package" ? path.basename(path.dirname(skillsRoot)) : null;
			for (const legacy of AI_LEGACY_LOCATIONS.filter(l => l.kind === "skillsDir")) {
				const roots = packageDir ? [legacy.path, `${legacy.path}/${packageDir}`] : [legacy.path];
				if (skillDirs.some(skillDir => roots.some(root => destFs.fileExists(`${root}/${skillDir}/${AI_SKILL_FILE}`)))) {
					legacyCopies.add(legacy.path);
				}
			}
		}
	}

	result.notes = [...legacyCopies].map(dir => `${dir} holds copies of the Ignite UI skills, where earlier versions ` +
		`wrote them. They are now in ${genericDir}, and ${dir} was left as it is: delete the Ignite UI skills in it, ` +
		`so agents that read ${dir} don't load a second, possibly outdated copy.`);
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
 * each of the given agents. An existing file with other content is kept and noted, not replaced:
 * root files such as AGENTS.md and GEMINI.md are often written by hand or by an agent's own init command.
 * @param agents – list of AI agent targets to create instruction files for
 */
export function copyAgentInstructionFiles(agents: AIAgentTarget[], framework: string): AISkillsCopyResult {
	const result: AISkillsCopyResult = { found: 0, skipped: 0, failed: 0, details: [], sources: [], notes: [] };
	const content = resolveAgentsContent(framework);
	if (!content) {
		return result;
	}

	const destFs = App.container.get<IFileSystem>(FS_TOKEN);

	for (const dest of getInstructionFilePaths(agents)) {
		result.found++;
		try {
			if (!destFs.fileExists(dest)) {
				destFs.writeFile(dest, content);
				result.details.push({ path: dest, action: "created" });
			} else if (destFs.readFile(dest) === content) {
				result.skipped++;
				result.details.push({ path: dest, action: "skipped" });
			} else {
				result.details.push({ path: dest, action: "kept" });
				result.notes!.push(`${dest} already exists and differs from the Ignite UI instructions, so it was left as it is. ` +
					`To get them, rename ${dest}, run the AI configuration again and move what you want to keep into the new file.`);
				continue;
			}
		} catch {
			result.failed++;
			continue;
		}
		// dest has the instructions now, so a copy that earlier versions wrote elsewhere is a leftover
		const leftovers = AI_LEGACY_LOCATIONS
			.filter(l => l.kind === "instructionFile" && l.replacement === dest && holdsIgniteUIInstructions(destFs, l.path));
		for (const legacy of leftovers) {
			result.notes!.push(`Earlier versions wrote the Ignite UI instructions to ${legacy.path}; they are now in ${dest}. ` +
				`${legacy.path} was left as it is: if it holds only those instructions, delete it.`);
		}
	}

	return result;
}
