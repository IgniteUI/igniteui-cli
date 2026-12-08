#!/usr/bin/env node
// Scheduled checks that `gh skill` (GitHub CLI, 2.90+) still works with the Ignite UI skills. Both need the network.
//   node scripts/check-gh-skill.mjs duplicates
//     fails when `gh skill search` lists one skill name in more than one IgniteUI repository
//     and warns, without failing, about repositories of other owners that publish a skill under one of these names
//   node scripts/check-gh-skill.mjs compat [--cli <npm spec>]
//     runs `ig ai-config` in temporary projects and fails when `gh skill` does not track the written skills
//     or their ref and tree SHAs differ from the repository.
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
const warn = (message) => {
	console.log(`  WARN ${message}`);
	if (process.env.GITHUB_ACTIONS) console.log(`::warning title=gh skill::${message}`);
};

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
	outsideCopies(new Set(results.map((r) => r.skillName)));
}

/** Repositories of other owners cannot be fixed from here, so their copies are reported and never fail the check */
function outsideCopies(names) {
	let results;
	try {
		results = ghJson(["skill", "search", "igniteui", "--limit", String(SEARCH_LIMIT), "--json", "repo,skillName"]);
	} catch (error) {
		return warn(`cannot search outside ${OWNER}: ${String(error.message).split("\n")[0]}`);
	}
	if (results.length >= SEARCH_LIMIT) {
		warn(`${results.length} results of the search outside ${OWNER} reach the limit of ${SEARCH_LIMIT}: some copies may be missing`);
	}
	const byRepo = new Map();
	for (const { skillName, repo } of results) {
		if (names.has(skillName) && !repo.toLowerCase().startsWith(`${OWNER.toLowerCase()}/`)) {
			byRepo.set(repo, (byRepo.get(repo) ?? new Set()).add(skillName));
		}
	}
	for (const [repo, skills] of byRepo) {
		warn(`${repo} publishes ${[...skills].join(", ")}`);
	}
	if (!byRepo.size) pass(`no repository outside ${OWNER} publishes these skill names`);
}

const cliSpec = args[args.indexOf("--cli") + 1];
if (args.includes("--cli") && !/^[@\w./-]+$/.test(cliSpec ?? "")) {
	console.error("--cli needs an npm package spec, e.g. igniteui-cli@latest");
	process.exit(1);
}
const publishedCli = args.includes("--cli");
const igCommand = publishedCli ? `npx -y ${cliSpec}` : `node "${join(root, "packages/cli/bin/execute.js")}"`;

/** The records of where the bundled skills of the CLI in this checkout were taken from */
const SOURCE_RECORDS = {
	angular: "packages/igx-templates/igx-ts/projects/ai-config/files/skills-source.json",
	blazor: "packages/cli/templates/blazor/igb/projects/ai-config/files/skills-source.json",
	react: "packages/cli/templates/react/igr-ts/projects/ai-config/files/skills-source.json",
	webcomponents: "packages/cli/templates/webcomponents/igc-ts/projects/ai-config/files/skills-source.json"
};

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
	const before = failures.length;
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
		if (update.includes(`${skill} has no GitHub metadata`)) {
			fail(`${label}: gh skill update reports no GitHub metadata for ${folder}/${skill}`);
		}
		// the whole notice, so that a longer version (22.3.10 for 22.3.1) does not pass
		if (pinned && !update.includes(`${skill} is pinned to ${pinned} (skipped)`)) {
			fail(`${label}: gh skill update does not report ${folder}/${skill} as pinned to ${pinned}`);
		}
	}
	if (!pinned && !/All skills are up to date|update\(s\) available/.test(update)) {
		fail(`${label}: unexpected gh skill update output for ${folder}: ${update.trim().split("\n").pop()}`);
	}
	if (failures.length === before) pass(`${label}: ${expected.length} skill(s) in ${folder} checked`);
}

function metadata(file) {
	const frontmatter = readFileSync(file, "utf8").split(/^---\r?$/m)[1] ?? "";
	return Object.fromEntries([...frontmatter.matchAll(/^\s+(github-[\w-]+|managed-by):\s*"?([^"\r\n]+)"?\s*$/gm)].map((m) => [m[1], m[2]]));
}

/**
 * Compares the ref and tree SHAs written to .claude/skills with the repository.
 * Package skills must be at the tag of the installed version and pinned to it.
 * Bundled skills must be at the ref of their skills-source.json in this checkout. The record of a published CLI (--cli)
 * is inside its package, so there the ref only has to be a release tag, which is where bundled skills are taken from.
 */
function checkTreeShas(label, dir, repo, { version, framework }) {
	const before = failures.length;
	const folder = ".claude/skills";
	const written = skillDirs(join(dir, folder)).map((skill) => ({ skill, ...metadata(join(dir, folder, skill, "SKILL.md")) }));
	let ref;
	if (version) {
		ref = `refs/tags/${version}`;
	} else if (publishedCli) {
		ref = written[0]?.["github-ref"];
		if (ref && !ref.startsWith("refs/tags/")) {
			fail(`${label}: bundled skills have github-ref '${ref}', expected a release tag`);
		}
	} else {
		try {
			ref = JSON.parse(readFileSync(join(root, SOURCE_RECORDS[framework]), "utf8")).ref;
		} catch {
			return fail(`${label}: cannot read ${SOURCE_RECORDS[framework]}`);
		}
	}
	if (!ref) {
		return fail(`${label}: no github-ref to compare the skills in ${folder} with`);
	}
	for (const entry of written) {
		if (entry["github-ref"] !== ref) {
			fail(`${label}: ${entry.skill} has github-ref '${entry["github-ref"]}', expected ${ref}`);
		}
		if (version && entry["github-pinned"] !== version) {
			fail(`${label}: ${entry.skill} has github-pinned '${entry["github-pinned"]}', expected ${version}`);
		}
		if (!version && entry["managed-by"] !== "igniteui-cli") {
			fail(`${label}: ${entry.skill} has no managed-by marker`);
		}
	}
	const name = ref.replace(/^refs\/(tags|heads)\//, "");
	let remote;
	try {
		remote = ghJson(["api", `repos/${repo}/contents/skills?ref=${encodeURIComponent(name)}`]);
	} catch {
		return fail(`${label}: ${repo} has no ${ref} with a skills folder, so gh cannot resolve it`);
	}
	// a branch moves on, so only a tag has to match
	const tag = ref.startsWith("refs/tags/");
	for (const entry of written) {
		const sha = remote.find((e) => e.name === entry.skill)?.sha;
		if (!sha) {
			fail(`${label}: ${entry.skill} is not in ${repo} at ${ref}`);
		} else if (tag && entry["github-tree-sha"] !== sha) {
			fail(`${label}: ${entry.skill} has tree SHA ${entry["github-tree-sha"]}, ${ref} has ${sha}`);
		}
	}
	if (failures.length === before) {
		pass(`${label}: ${ref} exists${tag ? " and the tree SHAs match it" : ""}`);
	}
}

function compat() {
	console.log(`CLI: ${igCommand}`);
	console.log(gh(["--version"]).split("\n")[0]);
	const temp = [];
	try {
		// bundled skills: tracked, not pinned, at the ref recorded next to them
		const blazor = project("blazor");
		temp.push(blazor);
		aiConfig(blazor, "blazor", ["generic", "claude", "copilot"]);
		for (const folder of [".agents/skills", ".claude/skills"]) {
			checkTracked("blazor (bundled)", blazor, folder, { repo: `${OWNER}/igniteui-blazor`, scanned: true });
		}
		checkTracked("blazor (bundled)", blazor, ".github/skills", { repo: `${OWNER}/igniteui-blazor`, scanned: false });
		checkTreeShas("blazor (bundled)", blazor, `${OWNER}/igniteui-blazor`, { framework: "blazor" });

		// package skills: tracked, pinned to the installed version, which must be a tag with the same skill trees
		const packages = [
			{ framework: "angular", name: "igniteui-angular" },
			{ framework: "react", name: "igniteui-react" },
			{ framework: "webcomponents", name: "igniteui-webcomponents" }
		];
		// the copies used when the package is not installed
		for (const { framework, name } of packages) {
			const dir = project(`${framework}-bundled`);
			temp.push(dir);
			aiConfig(dir, framework, ["claude"]);
			checkTracked(`${framework} (bundled)`, dir, ".claude/skills", { repo: `${OWNER}/${name}`, scanned: true });
			checkTreeShas(`${framework} (bundled)`, dir, `${OWNER}/${name}`, { framework });
		}

		for (const { framework, name } of packages) {
			const dir = project(framework, (d) => writeFileSync(join(d, "package.json"), JSON.stringify({ name: "gh-skill-check", private: true })));
			temp.push(dir);
			execSync(`npm install ${name}@latest --legacy-peer-deps --ignore-scripts --no-audit --no-fund`, { cwd: dir, stdio: "ignore" });
			const version = JSON.parse(readFileSync(join(dir, "node_modules", name, "package.json"), "utf8")).version;
			const label = `${framework} (${name}@${version})`;
			// copilot: .github/skills is the folder gh skill does not scan, for this checkout and a published --cli alike
			aiConfig(dir, framework, ["claude", "copilot"]);
			const repo = `${OWNER}/${name}`;
			checkTracked(label, dir, ".claude/skills", { repo, pinned: version, scanned: true });
			checkTracked(label, dir, ".github/skills", { repo, pinned: version, scanned: false });
			checkTreeShas(label, dir, repo, { version });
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
