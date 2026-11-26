import {
	gitTreeSha, type GitHubSkillMetadata, type IFileSystem, injectGitHubMetadata, isManagedByGhSkill,
	readBundledGitHubSource, readSkillMetadata, resolvePackageGitHubSource
} from "@igniteui/cli-core";
import * as path from "path";

function fsWith(files: { [filePath: string]: string }): IFileSystem {
	return {
		fileExists: (p: string) => p in files,
		readFile: (p: string) => {
			if (!(p in files)) {
				throw new Error(`ENOENT: ${p}`);
			}
			return files[p];
		},
		writeFile: () => undefined,
		directoryExists: () => true,
		glob: (dir: string) => {
			const prefix = `${dir.replace(/^\//, "")}/`;
			return Object.keys(files).filter(p => p.replace(/^\//, "").replace(/\\/g, "/").startsWith(prefix));
		}
	} as unknown as IFileSystem;
}

describe("Unit - gh skill metadata", () => {
	describe("gitTreeSha", () => {
		// git init; git add -A; git write-tree, then git ls-tree for the folder
		const SKILL_TREE = "084bb7562a494936a24219649c6fa42acd6f81c5";
		const files = {
			"SKILL.md": "skill\n",
			"foo-bar": "a\n",
			"foo/b.md": "b\n",
			"foo/deep/c.md": "c\n",
			"foo.md": "d\n"
		};
		const under = (root: string) => Object.fromEntries(Object.entries(files).map(([p, c]) => [`${root}/${p}`, c]));

		it("matches git for nested folders and git's entry order", () => {
			expect(gitTreeSha(fsWith(under("node_modules/pkg/skills/skill")), "node_modules/pkg/skills/skill")).toBe(SKILL_TREE);
		});

		it("accepts tree-rooted paths with a leading slash", () => {
			expect(gitTreeSha(fsWith(under("/node_modules/pkg/skills/skill")), "node_modules/pkg/skills/skill")).toBe(SKILL_TREE);
		});

		it("accepts native path separators", () => {
			const native = Object.fromEntries(Object.entries(under("root/skill")).map(([p, c]) => [p.split("/").join(path.sep), c]));
			expect(gitTreeSha(fsWith(native), "root/skill")).toBe(SKILL_TREE);
		});

		it("changes with the content", () => {
			const changed = { ...under("root/skill"), "root/skill/foo.md": "changed\n" };
			expect(gitTreeSha(fsWith(changed), "root/skill")).not.toBe(SKILL_TREE);
		});

		it("returns null for a folder without files", () => {
			expect(gitTreeSha(fsWith({}), "root/skill")).toBeNull();
		});
	});

	describe("resolvePackageGitHubSource", () => {
		it("maps the Ignite UI packages to their repository, tag and pin", () => {
			expect(resolvePackageGitHubSource("igniteui-angular", "22.3.1")).toEqual({
				repo: "https://github.com/IgniteUI/igniteui-angular", ref: "refs/tags/22.3.1", pinned: "22.3.1"
			});
			expect(resolvePackageGitHubSource("@infragistics/igniteui-angular", "22.3.1")!.repo)
				.toBe("https://github.com/IgniteUI/igniteui-angular");
			expect(resolvePackageGitHubSource("igniteui-react", "19.11.0")!.repo)
				.toBe("https://github.com/IgniteUI/igniteui-react");
			expect(resolvePackageGitHubSource("igniteui-webcomponents", "7.5.0")!.repo)
				.toBe("https://github.com/IgniteUI/igniteui-webcomponents");
		});

		it("returns null for other packages and unusable versions", () => {
			expect(resolvePackageGitHubSource("igniteui-dockmanager", "1.0.0")).toBeNull();
			expect(resolvePackageGitHubSource("igniteui-angular", "unknown")).toBeNull();
			expect(resolvePackageGitHubSource("igniteui-angular", "1.0.0\nname: x")).toBeNull();
		});
	});

	describe("readBundledGitHubSource", () => {
		const skillsRoot = path.join("tpl", "files", "skills");
		const recordPath = path.join("tpl", "files", "skills-source.json");
		const sha = "48e0858ca8dc08c82a020fe6b5b4fe5be0f71fb4";

		it("reads the record next to the skills folder", () => {
			const record = {
				repo: "https://github.com/IgniteUI/igniteui-blazor", ref: "refs/tags/1.0.1", commit: sha,
				skills: { "igniteui-blazor-grids": sha, broken: "not-a-sha" }
			};
			expect(readBundledGitHubSource(fsWith({ [recordPath]: JSON.stringify(record) }), skillsRoot)).toEqual({
				repo: "https://github.com/IgniteUI/igniteui-blazor",
				ref: "refs/tags/1.0.1",
				treeShas: { "igniteui-blazor-grids": sha }
			});
		});

		it("returns null without a usable record", () => {
			expect(readBundledGitHubSource(fsWith({}), skillsRoot)).toBeNull();
			expect(readBundledGitHubSource(fsWith({ [recordPath]: "not json" }), skillsRoot)).toBeNull();
			expect(readBundledGitHubSource(fsWith({
				[recordPath]: JSON.stringify({ repo: "https://github.com/IgniteUI/igniteui-blazor", ref: null, skills: {} })
			}), skillsRoot)).toBeNull();
			expect(readBundledGitHubSource(fsWith({
				[recordPath]: JSON.stringify({ repo: "https://example.com/x/y", ref: "refs/tags/1.0.1", skills: {} })
			}), skillsRoot)).toBeNull();
		});
	});

	describe("injectGitHubMetadata", () => {
		const meta: GitHubSkillMetadata = {
			repo: "https://github.com/IgniteUI/igniteui-angular",
			path: "skills/igniteui-angular-theming",
			ref: "refs/tags/22.3.1",
			treeSha: "48e0858ca8dc08c82a020fe6b5b4fe5be0f71fb4",
			pinned: "22.3.1"
		};
		const keys = (indent: string) => [
			`${indent}github-path: skills/igniteui-angular-theming`,
			`${indent}github-pinned: 22.3.1`,
			`${indent}github-ref: refs/tags/22.3.1`,
			`${indent}github-repo: https://github.com/IgniteUI/igniteui-angular`,
			`${indent}github-tree-sha: 48e0858ca8dc08c82a020fe6b5b4fe5be0f71fb4`
		];

		it("adds a metadata block before the closing delimiter", () => {
			const content = "---\nname: theming\ndescription: Themes\n---\n# Body\n";
			expect(injectGitHubMetadata(content, meta))
				.toBe(["---", "name: theming", "description: Themes", "metadata:", ...keys("  "), "---", "# Body", ""].join("\n"));
		});

		it("returns null without frontmatter", () => {
			expect(injectGitHubMetadata("# Body\n", meta)).toBeNull();
			expect(injectGitHubMetadata("---\nname: theming\n# never closed\n", meta)).toBeNull();
			expect(injectGitHubMetadata("\n---\nname: theming\n---\n", meta)).toBeNull();
		});

		it("ends the frontmatter at the first line that is exactly ---", () => {
			const content = "---\nname: theming\ndescription: a --- b\n---\nText\n\n---\n\nMore\n";
			const result = injectGitHubMetadata(content, meta)!;
			expect(result.startsWith("---\nname: theming\ndescription: a --- b\nmetadata:\n  github-path:")).toBeTrue();
			expect(result.endsWith("48e0858ca8dc08c82a020fe6b5b4fe5be0f71fb4\n---\nText\n\n---\n\nMore\n")).toBeTrue();
		});

		it("extends a metadata block that is not the last key, with its indentation", () => {
			const content = "---\nname: theming\nmetadata:\n    author: infragistics\n    version: \"1.0\"\nlicense: MIT\n---\nBody";
			expect(injectGitHubMetadata(content, meta)).toBe([
				"---", "name: theming", "metadata:", "    author: infragistics", "    version: \"1.0\"",
				...keys("    "), "license: MIT", "---", "Body"
			].join("\n"));
		});

		it("extends a metadata block at the end of the frontmatter", () => {
			const content = "---\nname: theming\nmetadata:\n  author: infragistics\n---\n";
			expect(injectGitHubMetadata(content, meta))
				.toBe(["---", "name: theming", "metadata:", "  author: infragistics", ...keys("  "), "---", ""].join("\n"));
		});

		it("fills an empty metadata key", () => {
			const content = "---\nmetadata:\nname: theming\n---\n";
			expect(injectGitHubMetadata(content, meta))
				.toBe(["---", "metadata:", ...keys("  "), "name: theming", "---", ""].join("\n"));
		});

		it("returns null for metadata forms a text edit cannot extend", () => {
			expect(injectGitHubMetadata("---\nname: theming\nmetadata: {}\n---\n", meta)).toBeNull();
			expect(injectGitHubMetadata("---\nmetadata: { author: x }\n---\n", meta)).toBeNull();
			expect(injectGitHubMetadata("---\nmetadata:\n  - a\n---\n", meta)).toBeNull();
		});

		it("replaces existing github keys and the marker instead of duplicating them", () => {
			const content = [
				"---", "metadata:", "    author: infragistics", "    github-path: skills/old", "    github-pinned: 1.0.0",
				"    github-ref: refs/tags/1.0.0", "    github-repo: https://github.com/other/repo",
				"    github-tree-sha: 0000000000000000000000000000000000000000", "    managed-by: igniteui-cli",
				"name: theming", "---", ""
			].join("\n");
			const unpinned = { ...meta, pinned: undefined };
			expect(injectGitHubMetadata(content, unpinned)).toBe([
				"---", "metadata:", "    author: infragistics",
				...keys("    ").filter(k => !k.includes("github-pinned")), "name: theming", "---", ""
			].join("\n"));
		});

		it("is stable when applied twice", () => {
			const once = injectGitHubMetadata("---\nname: theming\n---\nBody\n", { ...meta, managedByCli: true })!;
			expect(injectGitHubMetadata(once, { ...meta, managedByCli: true })).toBe(once);
			expect(once).toContain("\n  managed-by: igniteui-cli\n---\n");
		});

		it("quotes a pin that YAML would read as a number", () => {
			expect(injectGitHubMetadata("---\nname: x\n---\n", { ...meta, pinned: "1.0" })).toContain("github-pinned: \"1.0\"\n");
			expect(injectGitHubMetadata("---\nname: x\n---\n", { ...meta, pinned: "22" })).toContain("github-pinned: \"22\"\n");
			expect(injectGitHubMetadata("---\nname: x\n---\n", { ...meta, pinned: "22.3.0" })).toContain("github-pinned: 22.3.0\n");
		});

		it("keeps the file's line endings", () => {
			const content = "---\r\nname: theming\r\n---\r\nBody\r\n";
			expect(injectGitHubMetadata(content, meta))
				.toBe(["---", "name: theming", "metadata:", ...keys("  "), "---", "Body", ""].join("\r\n"));
		});

		it("drops a byte order mark, which hides the frontmatter from gh skill", () => {
			const content = "\uFEFF---\nname: theming\n---\nBody\n";
			const result = injectGitHubMetadata(content, meta)!;
			expect(result).toBe(["---", "name: theming", "metadata:", ...keys("  "), "---", "Body", ""].join("\n"));
			expect(injectGitHubMetadata(result, meta)).toBe(result);
		});
	});

	describe("readSkillMetadata / isManagedByGhSkill", () => {
		const ghWritten = [
			"---", "description: 'Themes'", "license: MIT", "metadata:",
			"    github-path: skills/igniteui-blazor-grids", "    github-ref: refs/tags/1.0.1",
			"    github-repo: https://github.com/IgniteUI/igniteui-blazor",
			"    github-tree-sha: dbcfbdc690640689ad304b9d5903d7adc402845c",
			"name: igniteui-blazor-grids", "---", "Body"
		].join("\n");

		it("reads the entries of the metadata block", () => {
			expect(readSkillMetadata(ghWritten)).toEqual({
				"github-path": "skills/igniteui-blazor-grids",
				"github-ref": "refs/tags/1.0.1",
				"github-repo": "https://github.com/IgniteUI/igniteui-blazor",
				"github-tree-sha": "dbcfbdc690640689ad304b9d5903d7adc402845c"
			});
			expect(readSkillMetadata("---\nmetadata:\n  github-pinned: \"1.0\"\n---\n")).toEqual({ "github-pinned": "1.0" });
			expect(readSkillMetadata("# no frontmatter")).toEqual({});
		});

		it("treats github metadata without the CLI marker as managed by gh skill", () => {
			expect(isManagedByGhSkill(ghWritten)).toBeTrue();
		});

		it("treats the CLI's own files and untracked files as not managed by gh skill", () => {
			expect(isManagedByGhSkill(ghWritten.replace("name:", "    managed-by: igniteui-cli\nname:"))).toBeFalse();
			expect(isManagedByGhSkill("---\nname: igniteui-blazor-grids\n---\nBody")).toBeFalse();
			expect(isManagedByGhSkill("# no frontmatter")).toBeFalse();
		});
	});
});
