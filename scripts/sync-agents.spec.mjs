// node --test scripts/sync-agents.spec.mjs (CI runs it; npm test does not)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { buildOutputs, diffOutputs, parseSkill, renderSkillPointer } from "./sync-agents.mjs";

const SKILL = [
	"---",
	"name: demo-skill",
	"description: \"Runs demo work. WHEN TO USE: demos. WHEN NOT TO USE: anything else.\"",
	"license: MIT",
	"user-invocable: true",
	"---",
	"",
	"# Demo Skill",
	""
].join("\n");

const POINTER = ".claude/skills/demo-skill/SKILL.md";

for (const args of [[], ["missing.mjs"]]) {
	test(`imports from node -e without running the script, argv[1]: ${args[0]}`, () => {
		const url = new URL("./sync-agents.mjs", import.meta.url).href;
		const result = spawnSync(process.execPath, ["--input-type=module", "-e", `await import(${JSON.stringify(url)});`, ...args], { encoding: "utf8" });

		assert.equal(result.stderr, "");
		assert.equal(result.status, 0);
		assert.equal(result.stdout, "");
	});
}

test("runs when started through a symlink or junction", (t) => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "sync-agents-"));
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	fs.mkdirSync(path.join(root, ".agents/skills/demo-skill"), { recursive: true });
	fs.writeFileSync(path.join(root, ".agents/skills/demo-skill/SKILL.md"), SKILL);
	fs.mkdirSync(path.join(root, "scripts"));
	fs.copyFileSync(fileURLToPath(new URL("./sync-agents.mjs", import.meta.url)), path.join(root, "scripts/sync-agents.mjs"));
	// a junction on Windows (no admin rights needed), a directory symlink elsewhere
	fs.symlinkSync(path.join(root, "scripts"), path.join(root, "linked-scripts"), "junction");

	const result = spawnSync(process.execPath, [path.join(root, "linked-scripts/sync-agents.mjs"), "--check"], { encoding: "utf8" });

	assert.equal(result.status, 1);
	assert.match(result.stderr, /out of date:\n {2}\.claude\/skills\/demo-skill\/SKILL\.md/);
});

describe("parseSkill", () => {
	test("keeps name and description verbatim and drops the other keys", () => {
		const skill = parseSkill(SKILL.replace(/\n/g, "\r\n"), "demo-skill");

		assert.equal(skill.name, "demo-skill");
		assert.deepEqual(skill.fields, [
			"name: demo-skill",
			"description: \"Runs demo work. WHEN TO USE: demos. WHEN NOT TO USE: anything else.\""
		]);
	});

	test("rejects a name that does not match the folder", () => {
		assert.throws(() => parseSkill(SKILL, "other-skill"), /must match the folder name/);
	});

	for (const [form, description] of [
		["a folded block scalar", "description: >\n  Runs demo work."],
		["a literal block scalar", "description: |-\n  Runs demo work."],
		["a double-quoted continuation", "description: \"Runs demo\n  work.\""],
		["a single-quoted continuation", "description: 'Runs demo\n  work.'"],
		["an unindented quoted continuation", "description: \"Runs demo\nwork.\""],
		["a quoted continuation that looks like a comment", "description: \"Runs demo\n  # work.\""],
		["a plain continuation", "description: Runs demo\n  work."],
		["a plain continuation after a blank line", "description: Runs demo\n\n  work."]
	]) {
		test(`rejects a description written as ${form}`, () => {
			assert.throws(() => parseSkill(SKILL.replace(/description: .*/, description), "demo-skill"), /"description" on a single line/);
		});
	}

	test("rejects a name that continues on the next line", () => {
		assert.throws(() => parseSkill(SKILL.replace("name: demo-skill", "name: demo-skill\n  more"), "demo-skill"), /"name" on a single line/);
	});

	for (const description of [
		"description: Runs demo work.",
		"description: \"Runs \\\"demo\\\" work.\"",
		"description: 'Runs ''demo'' work.'",
		"description: \"Runs demo work.\" # a comment"
	]) {
		test(`keeps a single-line description: ${description}`, () => {
			assert.equal(parseSkill(SKILL.replace(/description: .*/, description), "demo-skill").fields[1], description);
		});
	}

	test("ignores comment lines, blank lines and multiline values of other keys", () => {
		const text = SKILL
			.replace("name: demo-skill", "# Shared skill\nname: demo-skill\n\n  # indented comment")
			.replace("license: MIT", "metadata:\n  tags:\n    - demo\nnotes: >\n  Long\n  notes.\nlicense: MIT");

		assert.deepEqual(parseSkill(text, "demo-skill").fields, [
			"name: demo-skill",
			"description: \"Runs demo work. WHEN TO USE: demos. WHEN NOT TO USE: anything else.\""
		]);
	});

	test("rejects a file without frontmatter or without a description", () => {
		assert.throws(() => parseSkill("# Demo Skill\n", "demo-skill"), /frontmatter must start and end/);
		assert.throws(() => parseSkill(SKILL.replace(/description: .*\n/, ""), "demo-skill"), /"description" is required/);
	});
});

describe("renderSkillPointer", () => {
	test("links the shared skill and says where its relative links resolve from", () => {
		const pointer = renderSkillPointer(parseSkill(SKILL, "demo-skill"));

		assert.match(pointer, /^---\nname: demo-skill\ndescription: "Runs demo work\.[^\n]*"\n---\n/);
		assert.doesNotMatch(pointer, /license:|user-invocable:/);
		assert.match(pointer, /Generated by scripts\/sync-agents\.mjs from \.agents\/skills\/demo-skill\/SKILL\.md\. Do not edit it\./);
		assert.match(pointer, /\[`\.agents\/skills\/demo-skill\/SKILL\.md`\]\(\.\.\/\.\.\/\.\.\/\.agents\/skills\/demo-skill\/SKILL\.md\)/);
		assert.match(pointer, /relative links in that file from its own folder, `\.agents\/skills\/demo-skill\/`/);
	});
});

describe("buildOutputs", () => {
	test("writes a Claude Code pointer skill for every shared skill, in name order", () => {
		const other = SKILL.replace("name: demo-skill", "name: another-skill");
		const outputs = buildOutputs({ "demo-skill": SKILL, "another-skill": other });

		assert.deepEqual([...outputs.keys()], [".claude/skills/another-skill/SKILL.md", POINTER]);
	});
});

describe("diffOutputs", () => {
	const outputs = buildOutputs({ "demo-skill": SKILL });
	const current = outputs.get(POINTER);

	test("reports nothing when the files match, ignoring CRLF line endings", () => {
		const existing = new Map([[POINTER, current.replace(/\n/g, "\r\n")]]);

		assert.deepEqual(diffOutputs(outputs, existing), { write: [], remove: [], conflicts: [] });
	});

	test("reports a hand-written file at an output path as a conflict instead of overwriting it", () => {
		const existing = new Map([[POINTER, "---\nname: demo-skill\n---\n\nHand-written skill.\n"]]);
		const { write, conflicts } = diffOutputs(outputs, existing);

		assert.deepEqual(conflicts, [POINTER]);
		assert.deepEqual(write, []);
	});

	test("reports missing and changed files", () => {
		assert.deepEqual(diffOutputs(outputs, new Map()).write, [POINTER]);

		const stale = current.replace("Runs demo work.", "Old description.");
		assert.deepEqual(diffOutputs(outputs, new Map([[POINTER, stale]])).write, [POINTER]);
	});

	test("removes generated files whose source is gone but keeps hand-written ones", () => {
		const existing = new Map([
			[POINTER, current],
			[".claude/skills/old-skill/SKILL.md", current],
			[".claude/skills/hand-written/SKILL.md", "---\nname: hand-written\n---\n"]
		]);

		assert.deepEqual(diffOutputs(outputs, existing).remove, [".claude/skills/old-skill/SKILL.md"]);
	});
});
