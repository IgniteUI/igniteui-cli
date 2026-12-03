import { execFileSync } from "child_process";
import { cpSync, existsSync, readdirSync, renameSync, rmSync, writeFileSync } from "fs";
import { basename, dirname, join, relative, resolve } from "path";

/* eslint-disable no-console */

// Copies skills/ from the framework repositories (the documentation submodules) into the ai-config project templates.
// Usage: tsx scripts/update-skills.ts [branch-or-tag]
// Without an argument each repository's latest release is used: that is what `gh skill update` compares
// installed skills with, so a copy taken from a branch would be reported as outdated and moved back.

const root = resolve(__dirname, "..");
const requestedRef = process.argv[2];

if (requestedRef && (!/^[\w.\-/]+$/.test(requestedRef) || requestedRef.startsWith("-"))) {
	console.error(`[update-skills] Invalid ref: '${requestedRef}'`);
	process.exit(1);
}

const docs = "packages/igniteui-mcp/igniteui-doc-mcp";
const mappings = [
	{
		name: "angular",
		github: "IgniteUI/igniteui-angular",
		repo: join(root, docs, "angular/igniteui-angular"),
		dest: join(root, "packages/igx-templates/igx-ts/projects/ai-config/files/skills")
	},
	{
		name: "react",
		github: "IgniteUI/igniteui-react",
		repo: join(root, docs, "react/igniteui-react"),
		dest: join(root, "packages/cli/templates/react/igr-ts/projects/ai-config/files/skills")
	},
	{
		name: "webcomponents",
		github: "IgniteUI/igniteui-webcomponents",
		repo: join(root, docs, "webcomponents/igniteui-webcomponents"),
		dest: join(root, "packages/cli/templates/webcomponents/igc-ts/projects/ai-config/files/skills")
	},
	{
		name: "blazor",
		github: "IgniteUI/igniteui-blazor",
		repo: join(root, docs, "blazor/igniteui-blazor"),
		dest: join(root, "packages/cli/templates/blazor/igb/projects/ai-config/files/skills")
	}
];

const git = (cwd: string, args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

async function latestReleaseTag(github: string): Promise<string> {
	const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
	const res = await fetch(`https://api.github.com/repos/${github}/releases/latest`, {
		headers: { Accept: "application/vnd.github+json", ...(token && { Authorization: `Bearer ${token}` }) }
	});
	if (!res.ok) {
		throw new Error(`latest release of ${github}: ${res.status} ${(await res.text()).slice(0, 200)}`);
	}
	const tag = (await res.json()).tag_name;
	if (typeof tag !== "string" || !/^[\w.\-/]+$/.test(tag) || tag.startsWith("-")) {
		throw new Error(`latest release of ${github} has an unusable tag: '${tag}'`);
	}
	return tag;
}

/** Checks out the ref in the repository and returns its full name */
function checkout(repo: string, ref: string): string {
	try {
		execFileSync("git", ["fetch", "origin", `refs/tags/${ref}:refs/tags/${ref}`], { cwd: repo, stdio: "inherit" });
	} catch {
		execFileSync("git", ["fetch", "origin", ref], { cwd: repo, stdio: "inherit" });
		execFileSync("git", ["checkout", "-B", ref, `origin/${ref}`], { cwd: repo, stdio: "inherit" });
		return `refs/heads/${ref}`;
	}
	execFileSync("git", ["checkout", "--detach", `refs/tags/${ref}`], { cwd: repo, stdio: "inherit" });
	return `refs/tags/${ref}`;
}

async function main() {
	for (const { name, github, repo, dest } of mappings) {
		if (!existsSync(join(repo, ".git"))) {
			// Submodule directory exists but hasn't been initialized yet — initialize it now
			console.log(`[update-skills] Initializing submodule for ${name}...`);
			const submodulePath = relative(root, repo).replace(/\\/g, "/");
			execFileSync("git", ["submodule", "update", "--init", submodulePath], { cwd: root, stdio: "inherit" });
		}
		if (!existsSync(repo)) {
			console.warn(`[update-skills] Skipping ${name}: repo not found at ${repo}`);
			continue;
		}
		const ref = requestedRef || await latestReleaseTag(github);
		console.log(`[update-skills] Updating ${name} to '${ref}'...`);
		const fullRef = checkout(repo, ref);

		const src = join(repo, "skills");
		if (!existsSync(src)) {
			console.warn(`[update-skills] Skipping ${name}: skills not found at ${src}`);
			continue;
		}
		if (existsSync(dest)) {
			rmSync(dest, { recursive: true, force: true });
		}
		cpSync(src, dest, { recursive: true });
		for (const entry of readdirSync(dest, { recursive: true, encoding: "utf8" })) {
			if (basename(entry) === "SKILL.md") {
				renameSync(join(dest, entry), join(dest, `${entry}.template`));
			}
		}

		const skills: { [skillDir: string]: string } = {};
		for (const line of git(repo, ["ls-tree", "HEAD", "skills/"]).split("\n")) {
			const entry = /^040000 tree ([0-9a-f]{40})\tskills\/(.+)$/.exec(line);
			if (entry) {
				skills[entry[2]] = entry[1];
			}
		}
		const record = { repo: `https://github.com/${github}`, ref: fullRef, commit: git(repo, ["rev-parse", "HEAD"]), skills };
		writeFileSync(join(dirname(dest), "skills-source.json"), JSON.stringify(record, null, 2) + "\n");
		console.log(`[update-skills] Updated ${name} skills from ${fullRef}`);
	}
}

main().catch((e) => {
	console.error(`[update-skills] ${e.message || e}`);
	process.exit(1);
});
