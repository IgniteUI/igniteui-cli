#!/usr/bin/env node
// Scheduled checks that `gh skill` (GitHub CLI, 2.90+) still works with the Ignite UI skills. Both need the network.
//   node scripts/check-gh-skill.mjs duplicates
//     fails when `gh skill search` lists one skill name in more than one IgniteUI repository
//   node scripts/check-gh-skill.mjs compat [--cli <npm spec>]
//     runs `ig ai-config` in temporary projects and fails when `gh skill` does not track the written skills.
//     Uses the CLI built in this checkout, or `npx <npm spec>` (e.g. igniteui-cli@latest) with --cli.
import { execFileSync, execSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const [mode, ...args] = process.argv.slice(2);
const OWNER = "IgniteUI";
const SEARCH_LIMIT = 100;
const failures = [];
const fail = (message) => {
	failures.push(message);
	console.log(`  FAIL ${message}`);
};
const pass = (message) => console.log(`  ok   ${message}`);

const gh = (ghArgs, cwd) => execFileSync("gh", ghArgs, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const ghJson = (ghArgs, cwd) => JSON.parse(gh(ghArgs, cwd));
// stderr carries the "pinned" and "no GitHub metadata" notices
const ghAll = (ghArgs, cwd) => execSync(`gh ${ghArgs.join(" ")} 2>&1`, { cwd, encoding: "utf8" });

function duplicates() {
	const results = ghJson(["skill", "search", "igniteui", "--owner", OWNER, "--limit", String(SEARCH_LIMIT), "--json", "repo,path,skillName"]);
	console.log(`gh skill search returned ${results.length} skill(s) in ${new Set(results.map((r) => r.repo)).size} repositories`);
	if (results.length >= SEARCH_LIMIT) {
		fail(`${results.length} results reach the limit of ${SEARCH_LIMIT}: the list may be cut and hide a duplicate`);
	}
	const byName = new Map();
	for (const { skillName, repo, path } of results) {
		byName.set(skillName, [...(byName.get(skillName) ?? []), { repo, path }]);
	}
	for (const [skillName, sources] of byName) {
		if (new Set(sources.map((s) => s.repo)).size > 1) {
			fail(`${skillName} is published by ${sources.map((s) => `${s.repo} (${s.path})`).join(" and ")}`);
		}
	}
	if (!failures.length) pass("every skill name comes from one repository");
}

const cliSpec = args[args.indexOf("--cli") + 1];
if (args.includes("--cli") && !/^[@\w./-]+$/.test(cliSpec ?? "")) {
	console.error("--cli needs an npm package spec, e.g. igniteui-cli@latest");
	process.exit(1);
}
const igCommand = args.includes("--cli") ? `npx -y ${cliSpec}` : `node "${join(root, "packages/cli/bin/execute.js")}"`;

function project(name, setup) {
	const dir = mkdtempSync(join(tmpdir(), `gh-skill-${name}-`));
	execSync("git init -q .", { cwd: dir });
	setup?.(dir);
	return dir;
}

function aiConfig(dir, framework, agents) {
	return execSync(`${igCommand} ai-config --framework ${framework} --agents ${agents.join(" ")} --assistants none`,
		{ cwd: dir, encoding: "utf8" });
}

const skillDirs = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : [])
	.filter((e) => e.isDirectory() && existsSync(join(dir, e.name, "SKILL.md")))
	.map((e) => e.name);

/** Checks what `gh skill list` and `gh skill update --dry-run` report for the skills in one folder */
function checkTracked(label, dir, folder, { repo, pinned, scanned }) {
	const expected = skillDirs(join(dir, folder));
	if (!expected.length) {
		return fail(`${label}: ig ai-config wrote no skills to ${folder}`);
	}
	const dirArgs = scanned ? ["--scope", "project"] : ["--dir", folder];
	const listed = ghJson(["skill", "list", ...dirArgs, "--json", "skillName,sourceURL,pinned,version,path"], dir)
		.filter((s) => scanned ? s.path.replace(/\\/g, "/").includes(`/${folder}/`) : true);
	const update = ghAll(["skill", "update", "--dry-run", ...(scanned ? [] : ["--dir", folder])], dir);
	for (const skill of expected) {
		const entry = listed.find((s) => s.skillName === skill);
		if (!entry) {
			fail(`${label}: gh skill list ${dirArgs.join(" ")} does not list ${folder}/${skill}`);
		} else if (entry.sourceURL !== `https://github.com/${repo}`) {
			fail(`${label}: ${folder}/${skill} has source '${entry.sourceURL}', expected ${repo}`);
		} else if (!!entry.pinned !== !!pinned) {
			fail(`${label}: ${folder}/${skill} is ${entry.pinned ? "" : "not "}pinned`);
		}
		if (new RegExp(`${skill} has no GitHub metadata`).test(update)) {
			fail(`${label}: gh skill update reports no GitHub metadata for ${folder}/${skill}`);
		}
		if (pinned && !new RegExp(`${skill} is pinned to ${pinned.replace(/\./g, "\\.")}`).test(update)) {
			fail(`${label}: gh skill update does not report ${folder}/${skill} as pinned to ${pinned}`);
		}
	}
	if (!pinned && !/All skills are up to date|update\(s\) available/.test(update)) {
		fail(`${label}: unexpected gh skill update output for ${folder}: ${update.trim().split("\n").pop()}`);
	}
	pass(`${label}: ${expected.length} skill(s) in ${folder} checked`);
}

function metadata(file) {
	const frontmatter = readFileSync(file, "utf8").split(/^---\r?$/m)[1] ?? "";
	return Object.fromEntries([...frontmatter.matchAll(/^\s+(github-[\w-]+|managed-by):\s*"?([^"\r\n]+)"?\s*$/gm)].map((m) => [m[1], m[2]]));
}

function compat() {
	console.log(`CLI: ${igCommand}`);
	console.log(gh(["--version"]).split("\n")[0]);
	const temp = [];
	try {
		// bundled skills: tracked, not pinned
		const blazor = project("blazor");
		temp.push(blazor);
		aiConfig(blazor, "blazor", ["generic", "claude", "junie", "copilot", "cursor"]);
		for (const folder of [".agents/skills", ".claude/skills", ".junie/skills"]) {
			checkTracked("blazor (bundled)", blazor, folder, { repo: `${OWNER}/igniteui-blazor`, scanned: true });
		}
		for (const folder of [".github/skills", ".cursor/skills"]) {
			checkTracked("blazor (bundled)", blazor, folder, { repo: `${OWNER}/igniteui-blazor`, scanned: false });
		}

		// package skills: tracked, pinned to the installed version, which must be a tag with the same skill trees
		const packages = [
			{ framework: "angular", name: "igniteui-angular" },
			{ framework: "react", name: "igniteui-react" },
			{ framework: "webcomponents", name: "igniteui-webcomponents" }
		];
		for (const { framework, name } of packages) {
			const dir = project(framework, (d) => writeFileSync(join(d, "package.json"), JSON.stringify({ name: "gh-skill-check", private: true })));
			temp.push(dir);
			execSync(`npm install ${name}@latest --legacy-peer-deps --ignore-scripts --no-audit --no-fund`, { cwd: dir, stdio: "ignore" });
			const version = JSON.parse(readFileSync(join(dir, "node_modules", name, "package.json"), "utf8")).version;
			const label = `${framework} (${name}@${version})`;
			aiConfig(dir, framework, ["claude", "cursor"]);
			const repo = `${OWNER}/${name}`;
			checkTracked(label, dir, ".claude/skills", { repo, pinned: version, scanned: true });
			checkTracked(label, dir, ".cursor/skills", { repo, pinned: version, scanned: false });

			let remote;
			try {
				remote = ghJson(["api", `repos/${repo}/contents/skills?ref=${encodeURIComponent(version)}`]);
			} catch {
				fail(`${label}: ${repo} has no tag ${version} with a skills folder, so gh cannot resolve the pinned ref`);
				continue;
			}
			for (const skill of skillDirs(join(dir, ".claude/skills"))) {
				const written = metadata(join(dir, ".claude/skills", skill, "SKILL.md"));
				const tagged = remote.find((e) => e.name === skill)?.sha;
				if (written["github-ref"] !== `refs/tags/${version}`) {
					fail(`${label}: ${skill} has github-ref '${written["github-ref"]}'`);
				} else if (written["github-tree-sha"] !== tagged) {
					fail(`${label}: ${skill} has tree SHA ${written["github-tree-sha"]}, the tag has ${tagged}`);
				}
			}
			pass(`${label}: tag ${version} exists and the tree SHAs match it`);
		}
	} finally {
		for (const dir of temp) rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
	}
}

try {
	gh(["skill", "--help"]);
} catch {
	console.error("gh skill is not available: GitHub CLI 2.90 or newer is required.");
	process.exit(1);
}
if (mode === "duplicates") duplicates();
else if (mode === "compat") compat();
else {
	console.error("Usage: node scripts/check-gh-skill.mjs duplicates | compat [--cli <npm spec>]");
	process.exit(1);
}
if (failures.length) {
	console.log(`\n${failures.length} problem(s) found.`);
	process.exit(1);
}
console.log("\nAll checks passed.");
