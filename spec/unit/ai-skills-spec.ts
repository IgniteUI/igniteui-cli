import * as path from "path";
import {
	AI_AGENT_CHOICES, AI_AGENT_LABELS, AI_AGENT_PROMPT_CHOICES, AI_LEGACY_LOCATIONS, App, holdsIgniteUIInstructions, holdsIgniteUISkills, copyAgentInstructionFiles, copyAISkillsToProject, FS_TOKEN, FsFileSystem, getInstructionFilePath,
	getSkillsDir, gitTreeSha, IFileSystem, injectGitHubMetadata, readSkillMetadata, resolvePackageGitHubSource, type SkillsSource, TEMPLATE_MANAGER, Util
} from "@igniteui/cli-core";

function skillsDir(pkgName: string) {
	return `node_modules/${pkgName}/skills`;
}

function skillFile(pkgName: string, file: string) {
	return `${skillsDir(pkgName)}/${file}`;
}

function mockTemplateManager(templatePaths: string[]) {
	const mockProject = { templatePaths };
	const mockProjectLib = {
		projectIds: ["base"],
		getProject: jasmine.createSpy("getProject").and.callFake((id: string) => {
			if (id === "ai-config") return mockProject;
			return null;
		})
	};
	const mockTm = jasmine.createSpyObj("TemplateManager", ["getFrameworkById"]);
	mockTm.getFrameworkById.and.returnValue({ projectLibraries: [mockProjectLib] });
	App.container.set(TEMPLATE_MANAGER, mockTm);
	return mockTm;
}

/** Creates a mock for the container FS (may be virtual Tree): the destination, and the source of package skills */
function makeDestFs(overrides: Partial<IFileSystem> = {}): IFileSystem {
	return {
		fileExists: jasmine.createSpy("destFs.fileExists").and.returnValue(false),
		readFile: jasmine.createSpy("destFs.readFile").and.returnValue(""),
		writeFile: jasmine.createSpy("destFs.writeFile"),
		directoryExists: jasmine.createSpy("destFs.directoryExists").and.returnValue(false),
		glob: jasmine.createSpy("destFs.glob").and.returnValue([]),
		...overrides
	} as unknown as IFileSystem;
}

/**
 * Spies on FsFileSystem.prototype methods to mock the real disk, the source of bundled template skills.
 * Returns spies dict so tests can configure callFake / returnValue.
 */
function spySrcFs(overrides: {
	directoryExists?: jasmine.Spy;
	glob?: jasmine.Spy;
	readFile?: jasmine.Spy;
	fileExists?: jasmine.Spy;
} = {}) {
	const spies = {
		directoryExists: overrides.directoryExists ??
			spyOn(FsFileSystem.prototype, "directoryExists").and.returnValue(false),
		glob: overrides.glob ??
			spyOn(FsFileSystem.prototype, "glob").and.returnValue([]),
		readFile: overrides.readFile ??
			spyOn(FsFileSystem.prototype, "readFile").and.returnValue(""),
		fileExists: overrides.fileExists ??
			spyOn(FsFileSystem.prototype, "fileExists").and.returnValue(false),
	};
	return spies;
}

describe("Unit - copyAISkillsToProject", () => {
	beforeEach(() => {
		spyOn(Util, "log");
		spyOn(Util, "greenCheck").and.returnValue("✓");
	});

	describe("Angular framework", () => {
		it("should copy skills from igniteui-angular into .claude/skills/", () => {
			const angularSkillsDir = skillsDir("igniteui-angular");
			const skillFilePath = skillFile("igniteui-angular", "angular.md");
			const mockSkillContent = "# Ignite UI for Angular skills";

			const destFs = makeDestFs({
				directoryExists: jasmine.createSpy("destFs.directoryExists").and.callFake((p: string) =>
					p === angularSkillsDir
				),
				glob: jasmine.createSpy("destFs.glob").and.callFake((dir: string) =>
					dir === angularSkillsDir ? [skillFilePath] : []
				),
				readFile: jasmine.createSpy("destFs.readFile").and.callFake((p: string) => {
					if (p === skillFilePath) return mockSkillContent;
					return "";
				})
			});
			App.container.set(FS_TOKEN, destFs);

			const result = copyAISkillsToProject(["claude"], "angular");

			expect(destFs.writeFile).toHaveBeenCalledWith(".claude/skills/angular.md", mockSkillContent);
			expect(result.details).toEqual([{ path: ".claude/skills/angular.md", action: "created" }]);
		});

		it("should read package skills through the container FS, which may not be rooted at the cwd", () => {
			// Simulates `ng new`: the tree is scoped to the new project, the cwd is the folder it is created in
			const angularSkillsDir = skillsDir("igniteui-angular");
			const treeSkillFilePath = `/${skillFile("igniteui-angular", "angular.md")}`;
			const content = "# Angular skills";

			const srcSpies = spySrcFs();
			const destFs = makeDestFs({
				directoryExists: jasmine.createSpy("destFs.directoryExists").and.callFake((p: string) =>
					p === angularSkillsDir
				),
				glob: jasmine.createSpy("destFs.glob").and.callFake((dir: string) =>
					dir === angularSkillsDir ? [treeSkillFilePath] : []
				),
				readFile: jasmine.createSpy("destFs.readFile").and.callFake((p: string) =>
					p === treeSkillFilePath ? content : ""
				)
			});
			App.container.set(FS_TOKEN, destFs);

			copyAISkillsToProject(["claude"], "angular");

			expect(destFs.writeFile).toHaveBeenCalledWith(".claude/skills/angular.md", content);
			expect(srcSpies.glob).not.toHaveBeenCalled();
			expect(srcSpies.readFile).not.toHaveBeenCalled();
		});

		it("should prefer the licensed @infragistics/igniteui-angular package if installed", () => {
			const licensedPkg = "@infragistics/igniteui-angular";
			const angularSkillsDir = skillsDir(licensedPkg);
			const skillFilePath = skillFile(licensedPkg, "angular.md");

			// resolvePackage, directoryExists and the package skill reads use the container FS (destFs)
			const destFs = makeDestFs({
				directoryExists: jasmine.createSpy("destFs.directoryExists").and.callFake((p: string) =>
					p === angularSkillsDir
				),
				fileExists: jasmine.createSpy("destFs.fileExists").and.callFake((p: string) =>
					p === "./package.json"
				),
				glob: jasmine.createSpy("destFs.glob").and.callFake((dir: string) =>
					dir === angularSkillsDir ? [skillFilePath] : []
				),
				readFile: jasmine.createSpy("destFs.readFile").and.callFake((p: string) => {
					if (p === "./package.json") return JSON.stringify({ dependencies: { [licensedPkg]: "^18.0.0" } });
					if (p === skillFilePath) return "skill content";
					return "";
				})
			});
			App.container.set(FS_TOKEN, destFs);

			copyAISkillsToProject(["claude"], "angular");

			expect(destFs.writeFile).toHaveBeenCalledWith(".claude/skills/angular.md", "skill content");
		});

		it("should overwrite an existing skill file with newer content", () => {
			const angularSkillsDir = skillsDir("igniteui-angular");
			const skillFilePath = skillFile("igniteui-angular", "angular.md");
			const newContent = "# Updated Angular skills";

			const destFs = makeDestFs({
				directoryExists: jasmine.createSpy("destFs.directoryExists").and.callFake((p: string) =>
					p === angularSkillsDir
				),
				fileExists: jasmine.createSpy("destFs.fileExists").and.callFake((p: string) =>
					p === ".claude/skills/angular.md"
				),
				glob: jasmine.createSpy("destFs.glob").and.returnValue([skillFilePath]),
				readFile: jasmine.createSpy("destFs.readFile").and.callFake((p: string) =>
					p === skillFilePath ? newContent : "" // older content
				)
			});
			App.container.set(FS_TOKEN, destFs);

			const result = copyAISkillsToProject(["claude"], "angular");

			expect(destFs.writeFile).toHaveBeenCalledWith(".claude/skills/angular.md", newContent);
			expect(result.details).toContain(jasmine.objectContaining({ path: ".claude/skills/angular.md", action: "updated" }));
		});

		it("should not write when destination content is already up-to-date", () => {
			const angularSkillsDir = skillsDir("igniteui-angular");
			const skillFilePath = skillFile("igniteui-angular", "angular.md");
			const existingContent = "# Ignite UI for Angular skills";

			const destFs = makeDestFs({
				directoryExists: jasmine.createSpy("destFs.directoryExists").and.callFake((p: string) =>
					p === angularSkillsDir
				),
				fileExists: jasmine.createSpy("destFs.fileExists").and.callFake((p: string) =>
					p === ".claude/skills/angular.md"
				),
				glob: jasmine.createSpy("destFs.glob").and.callFake((dir: string) =>
					dir === angularSkillsDir ? [skillFilePath] : []
				),
				readFile: jasmine.createSpy("destFs.readFile").and.returnValue(existingContent)
			});
			App.container.set(FS_TOKEN, destFs);

			const result = copyAISkillsToProject(["claude"], "angular");

			expect(destFs.writeFile).not.toHaveBeenCalled();
			expect(result.found).toBe(1);
			expect(result.skipped).toBe(1);
			expect(result.failed).toBe(0);
			expect(result.details).toEqual([{ path: ".claude/skills/angular.md", action: "skipped" }]);
			expect(Util.log).not.toHaveBeenCalled();
		});
	});

	describe("React framework", () => {
		it("should copy skills from igniteui-react into .claude/skills/", () => {
			const reactPkg = "igniteui-react";
			const dir = skillsDir(reactPkg);
			const file = skillFile(reactPkg, "overview.md");
			const content = "# React overview";

			const destFs = makeDestFs({
				directoryExists: jasmine.createSpy("destFs.directoryExists").and.callFake((p: string) =>
					p === dir
				),
				glob: jasmine.createSpy("destFs.glob").and.callFake((d: string) =>
					d === dir ? [file] : []
				),
				readFile: jasmine.createSpy("destFs.readFile").and.callFake((p: string) => {
					if (p === file) return content;
					return "";
				})
			});
			App.container.set(FS_TOKEN, destFs);

			copyAISkillsToProject(["claude"], "react");

			expect(destFs.writeFile).toHaveBeenCalledWith(".claude/skills/overview.md", content);
		});
	});

	describe("WebComponents framework", () => {
		it("should copy skills from igniteui-webcomponents into .claude/skills/", () => {
			const wcPkg = "igniteui-webcomponents";
			const dir = skillsDir(wcPkg);
			const file = skillFile(wcPkg, "webcomponents.md");
			const content = "# Ignite UI WebComponents skills";

			const destFs = makeDestFs({
				directoryExists: jasmine.createSpy("destFs.directoryExists").and.callFake((p: string) =>
					p === dir
				),
				glob: jasmine.createSpy("destFs.glob").and.callFake((d: string) =>
					d === dir ? [file] : []
				),
				readFile: jasmine.createSpy("destFs.readFile").and.callFake((p: string) => {
					if (p === file) return content;
					return "";
				})
			});
			App.container.set(FS_TOKEN, destFs);

			copyAISkillsToProject(["claude"], "webcomponents");

			expect(destFs.writeFile).toHaveBeenCalledWith(".claude/skills/webcomponents.md", content);
		});
	});

	describe("No skills available", () => {
		it("should silently return when no npm skills exist and template paths also have no files", () => {
			const FAKE_TEMPLATE_PATH = "/no-skills/template";

			spySrcFs({
				glob: spyOn(FsFileSystem.prototype, "glob").and.returnValue([])
			});

			const destFs = makeDestFs();
			App.container.set(FS_TOKEN, destFs);
			const mockTm = mockTemplateManager([FAKE_TEMPLATE_PATH]);

			const result = copyAISkillsToProject(["claude"], "angular");

			expect(result.found).toBe(0);
			expect(result.details).toEqual([]);
			expect(destFs.writeFile).not.toHaveBeenCalled();
			expect(mockTm.getFrameworkById).toHaveBeenCalledWith("angular");
		});

		it("should silently return when skills directory exists but is empty", () => {
			const dir = skillsDir("igniteui-angular");

			const destFs = makeDestFs({
				directoryExists: jasmine.createSpy("destFs.directoryExists").and.callFake((p: string) =>
					p === dir
				),
				glob: jasmine.createSpy("destFs.glob").and.returnValue([])
			});
			App.container.set(FS_TOKEN, destFs);

			copyAISkillsToProject(["claude"], "angular");

			expect(destFs.writeFile).not.toHaveBeenCalled();
		});
	});

	describe("Error handling", () => {
		it("should increment failed when writeFile throws creating a new file", () => {
			const pkg = "igniteui-angular";
			const dir = skillsDir(pkg);
			const file = skillFile(pkg, "angular.md");

			const destFs = makeDestFs({
				directoryExists: jasmine.createSpy("destFs.directoryExists").and.callFake((p: string) =>
					p === dir
				),
				glob: jasmine.createSpy("destFs.glob").and.callFake((d: string) =>
					d === dir ? [file] : []
				),
				readFile: jasmine.createSpy("destFs.readFile").and.returnValue("skill content"),
				writeFile: jasmine.createSpy("destFs.writeFile").and.throwError("EACCES: permission denied")
			});
			App.container.set(FS_TOKEN, destFs);

			const result = copyAISkillsToProject(["claude"], "angular");

			expect(result.found).toBe(1);
			expect(result.skipped).toBe(0);
			expect(result.failed).toBe(1);
			expect(result.details).toEqual([]);
		});

		it("should increment failed when writeFile throws updating an existing file", () => {
			const pkg = "igniteui-angular";
			const dir = skillsDir(pkg);
			const file = skillFile(pkg, "angular.md");
			const destFile = ".claude/skills/angular.md";

			const destFs = makeDestFs({
				directoryExists: jasmine.createSpy("destFs.directoryExists").and.callFake((p: string) =>
					p === dir
				),
				fileExists: jasmine.createSpy("destFs.fileExists").and.callFake((p: string) =>
					p === destFile
				),
				glob: jasmine.createSpy("destFs.glob").and.callFake((d: string) =>
					d === dir ? [file] : []
				),
				readFile: jasmine.createSpy("destFs.readFile").and.callFake((p: string) =>
					p === file ? "new content" : "old content"
				),
				writeFile: jasmine.createSpy("destFs.writeFile").and.throwError("EACCES: permission denied")
			});
			App.container.set(FS_TOKEN, destFs);

			const result = copyAISkillsToProject(["claude"], "angular");

			expect(result.found).toBe(1);
			expect(result.skipped).toBe(0);
			expect(result.failed).toBe(1);
			expect(result.details).toEqual([]);
		});

		it("should report correct counts when some writes fail and some succeed", () => {
			const pkg = "igniteui-angular";
			const dir = skillsDir(pkg);
			const file1 = skillFile(pkg, "angular.md");
			const file2 = skillFile(pkg, "components.md");

			let writeCallCount = 0;
			const destFs = makeDestFs({
				directoryExists: jasmine.createSpy("destFs.directoryExists").and.callFake((p: string) =>
					p === dir
				),
				glob: jasmine.createSpy("destFs.glob").and.callFake((d: string) =>
					d === dir ? [file1, file2] : []
				),
				readFile: jasmine.createSpy("destFs.readFile").and.returnValue("skill content"),
				writeFile: jasmine.createSpy("destFs.writeFile").and.callFake(() => {
					writeCallCount++;
					if (writeCallCount === 2) {
						throw new Error("ENOSPC: no space left on device");
					}
				})
			});
			App.container.set(FS_TOKEN, destFs);

			const result = copyAISkillsToProject(["claude"], "angular");

			expect(result.found).toBe(2);
			expect(result.skipped).toBe(0);
			expect(result.failed).toBe(1);
			expect(result.details).toEqual([
				{ path: ".claude/skills/angular.md", action: "created" }
			]);
			expect(destFs.writeFile).toHaveBeenCalledTimes(2);
		});
	});

	describe("Template fallback (no package skills found)", () => {
		const FAKE_TEMPLATE_PATH = "/fake/template";
		const FAKE_SKILLS_ROOT = path.join(FAKE_TEMPLATE_PATH, "skills");

		it("should use template skill files when no npm package is installed", () => {
			const skillFilePath = path.join(FAKE_SKILLS_ROOT, "angular.md");
			const content = "# Angular skills from template";

			spySrcFs({
				glob: spyOn(FsFileSystem.prototype, "glob").and.callFake((dir: string) =>
					dir === FAKE_SKILLS_ROOT ? [skillFilePath] : []
				),
				readFile: spyOn(FsFileSystem.prototype, "readFile").and.returnValue(content)
			});

			const destFs = makeDestFs();
			App.container.set(FS_TOKEN, destFs);
			const mockTm = mockTemplateManager([FAKE_TEMPLATE_PATH]);

			copyAISkillsToProject(["claude"], "angular");

			expect(mockTm.getFrameworkById).toHaveBeenCalledWith("angular");
			expect(destFs.writeFile).toHaveBeenCalledWith(".claude/skills/angular.md", content);
		});

		it("should preserve nested directory structure from template skill paths", () => {
			const nestedFile = path.join(FAKE_SKILLS_ROOT, "grids", "grid.md");
			const content = "# Grid skills from template";

			spySrcFs({
				glob: spyOn(FsFileSystem.prototype, "glob").and.callFake((dir: string) =>
					dir === FAKE_SKILLS_ROOT ? [nestedFile] : []
				),
				readFile: spyOn(FsFileSystem.prototype, "readFile").and.returnValue(content),
				fileExists: spyOn(FsFileSystem.prototype, "fileExists").and.callFake((p: string) =>
					p === "ignite-ui-cli.json"
				)
			});

			const destFs = makeDestFs();
			App.container.set(FS_TOKEN, destFs);
			mockTemplateManager([FAKE_TEMPLATE_PATH]);

			copyAISkillsToProject(["claude"], "angular");

			expect(destFs.writeFile).toHaveBeenCalledWith(".claude/skills/grids/grid.md", content);
		});

		it("should use the provided framework param when selecting template skill files", () => {
			const skillFilePath = path.join(FAKE_SKILLS_ROOT, "react.md");
			const content = "# React skills from template";

			spySrcFs({
				glob: spyOn(FsFileSystem.prototype, "glob").and.callFake((dir: string) =>
					dir === FAKE_SKILLS_ROOT ? [skillFilePath] : []
				),
				readFile: spyOn(FsFileSystem.prototype, "readFile").and.returnValue(content)
			});

			const destFs = makeDestFs();
			App.container.set(FS_TOKEN, destFs);
			const mockTm = mockTemplateManager([FAKE_TEMPLATE_PATH]);

			copyAISkillsToProject(["claude"], "react");

			expect(mockTm.getFrameworkById).toHaveBeenCalledWith("react");
			expect(mockTm.getFrameworkById).not.toHaveBeenCalledWith("angular");
		});

		it("should copy template skills when the drive letter case differs from glob output", () => {
			if (process.platform !== "win32") {
				pending("Windows drive letter casing");
			}
			const content = "# skill";
			spySrcFs({
				glob: spyOn(FsFileSystem.prototype, "glob").and.callFake((dir: string) =>
					dir === "c:\\tpl\\files\\skills"
						? ["C:\\tpl\\files\\skills\\README.md", "C:\\tpl\\files\\skills\\grids\\SKILL.md"]
						: []
				),
				readFile: spyOn(FsFileSystem.prototype, "readFile").and.returnValue(content)
			});
			const destFs = makeDestFs();
			App.container.set(FS_TOKEN, destFs);
			mockTemplateManager(["c:\\tpl\\files"]);

			const result = copyAISkillsToProject(["claude"], "webcomponents");

			expect(result.failed).toBe(0);
			expect(destFs.writeFile).toHaveBeenCalledWith(".claude/skills/README.md", content);
			expect(destFs.writeFile).toHaveBeenCalledWith(".claude/skills/grids/SKILL.md", content);
		});

		it("should write a bundled SKILL.md.template as SKILL.md", () => {
			const skillFilePath = path.join(FAKE_SKILLS_ROOT, "grids", "SKILL.md.template");
			const referencePath = path.join(FAKE_SKILLS_ROOT, "grids", "references", "paging.md");
			const content = "# Grid skill";

			spySrcFs({
				glob: spyOn(FsFileSystem.prototype, "glob").and.callFake((dir: string) =>
					dir === FAKE_SKILLS_ROOT ? [skillFilePath, referencePath] : []
				),
				readFile: spyOn(FsFileSystem.prototype, "readFile").and.returnValue(content)
			});

			const destFs = makeDestFs();
			App.container.set(FS_TOKEN, destFs);
			mockTemplateManager([FAKE_TEMPLATE_PATH]);

			const result = copyAISkillsToProject(["claude"], "angular");

			expect(result.details).toEqual([
				{ path: ".claude/skills/grids/SKILL.md", action: "created" },
				{ path: ".claude/skills/grids/references/paging.md", action: "created" }
			]);
			expect(destFs.writeFile).toHaveBeenCalledWith(".claude/skills/grids/SKILL.md", content);
		});

		it("should skip a bundled SKILL.md.template when the project's SKILL.md is identical", () => {
			const skillFilePath = path.join(FAKE_SKILLS_ROOT, "grids", "SKILL.md.template");
			const content = "# Grid skill";

			spySrcFs({
				glob: spyOn(FsFileSystem.prototype, "glob").and.callFake((dir: string) =>
					dir === FAKE_SKILLS_ROOT ? [skillFilePath] : []
				),
				readFile: spyOn(FsFileSystem.prototype, "readFile").and.returnValue(content)
			});

			const destFs = makeDestFs({
				fileExists: jasmine.createSpy("destFs.fileExists").and.callFake((p: string) =>
					p === ".claude/skills/grids/SKILL.md"
				),
				readFile: jasmine.createSpy("destFs.readFile").and.returnValue(content)
			});
			App.container.set(FS_TOKEN, destFs);
			mockTemplateManager([FAKE_TEMPLATE_PATH]);

			const result = copyAISkillsToProject(["claude"], "angular");

			expect(destFs.writeFile).not.toHaveBeenCalled();
			expect(result.details).toEqual([{ path: ".claude/skills/grids/SKILL.md", action: "skipped" }]);
		});

		it("should not rename a SKILL.md.template that comes from a package", () => {
			const dir = skillsDir("igniteui-angular");
			const file = skillFile("igniteui-angular", "grids/SKILL.md.template");

			const destFs = makeDestFs({
				directoryExists: jasmine.createSpy("destFs.directoryExists").and.callFake((p: string) => p === dir),
				glob: jasmine.createSpy("destFs.glob").and.callFake((d: string) => d === dir ? [file] : []),
				readFile: jasmine.createSpy("destFs.readFile").and.returnValue("content")
			});
			App.container.set(FS_TOKEN, destFs);

			copyAISkillsToProject(["claude"], "angular");

			expect(destFs.writeFile).toHaveBeenCalledWith(".claude/skills/grids/SKILL.md.template", "content");
		});

		it("should read bundled skill sources from real disk FS even when destFs is virtual", () => {
			// Simulates the schematics scenario: template files outside the project are read from disk,
			// destFs (NgTreeFileSystem) writes into the virtual Tree.
			const ABS_TEMPLATE_PATH = path.resolve("/usr/lib/node_modules/fake-templates/base/files");
			const SKILLS_ROOT = path.join(ABS_TEMPLATE_PATH, "skills");
			const skillFilePath = path.join(SKILLS_ROOT, "angular.md");
			const content = "# Angular skills from template";

			const srcSpies = spySrcFs({
				glob: spyOn(FsFileSystem.prototype, "glob").and.callFake((dir: string) =>
					dir === SKILLS_ROOT ? [skillFilePath] : []
				),
				readFile: spyOn(FsFileSystem.prototype, "readFile").and.returnValue(content)
			});

			const destFs = makeDestFs();
			App.container.set(FS_TOKEN, destFs);
			mockTemplateManager([ABS_TEMPLATE_PATH]);

			copyAISkillsToProject(["claude"], "angular");

			// Source reads go to real FsFileSystem (srcFs)
			expect(srcSpies.glob).toHaveBeenCalledWith(SKILLS_ROOT, "**/*");
			expect(srcSpies.readFile).toHaveBeenCalledWith(skillFilePath);
			// Dest writes go to the injected FS (virtual Tree)
			expect(destFs.writeFile).toHaveBeenCalledWith(".claude/skills/angular.md", content);
			// destFs.glob should NOT have been called — bundled source ops use srcFs
			expect(destFs.glob).not.toHaveBeenCalled();
		});
	});

	describe("Nested skill files", () => {
		it("should preserve directory structure when copying nested skill files", () => {
			const pkg = "igniteui-angular";
			const dir = skillsDir(pkg);
			const nestedFile = skillFile(pkg, "grids/grid.md");
			const content = "# Grid skills";

			const destFs = makeDestFs({
				directoryExists: jasmine.createSpy("destFs.directoryExists").and.callFake((p: string) =>
					p === dir
				),
				glob: jasmine.createSpy("destFs.glob").and.callFake((d: string) =>
					d === dir ? [nestedFile] : []
				),
				readFile: jasmine.createSpy("destFs.readFile").and.returnValue(content)
			});
			App.container.set(FS_TOKEN, destFs);

			copyAISkillsToProject(["claude"], "angular");

			expect(destFs.writeFile).toHaveBeenCalledWith(".claude/skills/grids/grid.md", content);
		});
	});

	describe("Agent-aware destination", () => {
		it("should copy skills to .agents/skills/ when targeting the cursor alias", () => {
			const angularSkillsDir = skillsDir("igniteui-angular");
			const skillFilePath = skillFile("igniteui-angular", "angular.md");
			const content = "# Angular skills";

			const destFs = makeDestFs({
				directoryExists: jasmine.createSpy("destFs.directoryExists").and.callFake((p: string) =>
					p === angularSkillsDir
				),
				glob: jasmine.createSpy("destFs.glob").and.callFake((dir: string) =>
					dir === angularSkillsDir ? [skillFilePath] : []
				),
				readFile: jasmine.createSpy("destFs.readFile").and.returnValue(content)
			});
			App.container.set(FS_TOKEN, destFs);

			copyAISkillsToProject(["cursor"], "angular");

			expect(destFs.writeFile).toHaveBeenCalledWith(".agents/skills/angular.md", content);
			expect(destFs.writeFile).toHaveBeenCalledTimes(1);
		});

		it("should copy skills to .agents/skills/ when targeting generic agent", () => {
			const angularSkillsDir = skillsDir("igniteui-angular");
			const skillFilePath = skillFile("igniteui-angular", "angular.md");
			const content = "# Angular skills";

			const destFs = makeDestFs({
				directoryExists: jasmine.createSpy("destFs.directoryExists").and.callFake((p: string) =>
					p === angularSkillsDir
				),
				glob: jasmine.createSpy("destFs.glob").and.callFake((dir: string) =>
					dir === angularSkillsDir ? [skillFilePath] : []
				),
				readFile: jasmine.createSpy("destFs.readFile").and.returnValue(content)
			});
			App.container.set(FS_TOKEN, destFs);

			copyAISkillsToProject(["generic"], "angular");

			expect(destFs.writeFile).toHaveBeenCalledWith(".agents/skills/angular.md", content);
		});

		it("should copy skills to .github/skills/ when targeting copilot agent", () => {
			const reactPkg = "igniteui-react";
			const dir = skillsDir(reactPkg);
			const file = skillFile(reactPkg, "overview.md");
			const content = "# React overview";

			const destFs = makeDestFs({
				directoryExists: jasmine.createSpy("destFs.directoryExists").and.callFake((p: string) =>
					p === dir
				),
				glob: jasmine.createSpy("destFs.glob").and.callFake((d: string) =>
					d === dir ? [file] : []
				),
				readFile: jasmine.createSpy("destFs.readFile").and.returnValue(content)
			});
			App.container.set(FS_TOKEN, destFs);

			copyAISkillsToProject(["copilot"], "react");

			expect(destFs.writeFile).toHaveBeenCalledWith(".github/skills/overview.md", content);
		});

		it("should copy skills to multiple agent directories when given multiple agents", () => {
			const angularSkillsDir = skillsDir("igniteui-angular");
			const skillFilePath = skillFile("igniteui-angular", "angular.md");
			const content = "# Angular skills";

			const destFs = makeDestFs({
				directoryExists: jasmine.createSpy("destFs.directoryExists").and.callFake((p: string) =>
					p === angularSkillsDir
				),
				glob: jasmine.createSpy("destFs.glob").and.callFake((dir: string) =>
					dir === angularSkillsDir ? [skillFilePath] : []
				),
				readFile: jasmine.createSpy("destFs.readFile").and.returnValue(content)
			});
			App.container.set(FS_TOKEN, destFs);

			const result = copyAISkillsToProject(["claude", "copilot", "generic"], "angular");

			expect(destFs.writeFile).toHaveBeenCalledWith(".claude/skills/angular.md", content);
			expect(destFs.writeFile).toHaveBeenCalledWith(".github/skills/angular.md", content);
			expect(destFs.writeFile).toHaveBeenCalledWith(".agents/skills/angular.md", content);
			expect(destFs.writeFile).toHaveBeenCalledTimes(3);
			expect(result.found).toBe(3);
			expect(result.details).toEqual([
				{ path: ".claude/skills/angular.md", action: "created" },
				{ path: ".github/skills/angular.md", action: "created" },
				{ path: ".agents/skills/angular.md", action: "created" }
			]);
		});

		it("should write .agents/skills once for generic and the aliases that share it", () => {
			const angularSkillsDir = skillsDir("igniteui-angular");
			const skillFilePath = skillFile("igniteui-angular", "angular.md");
			const content = "# Angular skills";

			const destFs = makeDestFs({
				directoryExists: jasmine.createSpy("destFs.directoryExists").and.callFake((p: string) =>
					p === angularSkillsDir
				),
				glob: jasmine.createSpy("destFs.glob").and.callFake((dir: string) =>
					dir === angularSkillsDir ? [skillFilePath] : []
				),
				readFile: jasmine.createSpy("destFs.readFile").and.returnValue(content)
			});
			App.container.set(FS_TOKEN, destFs);

			const result = copyAISkillsToProject(["generic", "cursor", "codex", "windsurf", "gemini", "junie"], "angular");

			expect(destFs.writeFile).toHaveBeenCalledOnceWith(".agents/skills/angular.md", content);
			expect(result.found).toBe(1);
		});
	});
});

describe("Unit - agent skills folders", () => {
	it("should prompt for one choice for each skills folder, and Antigravity", () => {
		expect([...AI_AGENT_PROMPT_CHOICES]).toEqual(["generic", "claude", "copilot", "antigravity"]);
		expect(AI_AGENT_PROMPT_CHOICES.map(getSkillsDir)).toEqual([".agents/skills", ".claude/skills", ".github/skills", ".agents/skills"]);
		expect(AI_AGENT_PROMPT_CHOICES.map(getInstructionFilePath))
			.toEqual(["AGENTS.md", ".claude/CLAUDE.md", ".github/copilot-instructions.md", "GEMINI.md"]);
	});

	it("should keep every value earlier versions accepted, with a label", () => {
		expect([...AI_AGENT_CHOICES])
			.toEqual(["generic", "claude", "copilot", "antigravity", "cursor", "codex", "windsurf", "gemini", "junie"]);
		for (const agent of AI_AGENT_CHOICES) {
			expect(AI_AGENT_LABELS[agent]).withContext(agent).toBeTruthy();
		}
	});

	it("should give gemini what antigravity writes, and the other agents the prompt leaves out what generic writes", () => {
		expect(getSkillsDir("gemini")).toBe(getSkillsDir("antigravity"));
		expect(getInstructionFilePath("gemini")).toBe(getInstructionFilePath("antigravity"));
		const others = AI_AGENT_CHOICES.filter(a => a !== "gemini" && !(AI_AGENT_PROMPT_CHOICES as readonly string[]).includes(a));
		for (const agent of others) {
			expect(getSkillsDir(agent)).withContext(agent).toBe(".agents/skills");
			expect(getInstructionFilePath(agent)).withContext(agent).toBe("AGENTS.md");
		}
	});

	it("should pair each location of earlier versions with its replacement", () => {
		expect(AI_LEGACY_LOCATIONS.map(l => `${l.path} -> ${l.replacement}`)).toEqual([
			".cursor/skills -> .agents/skills", ".cursor/rules/cursor.mdc -> AGENTS.md",
			".codex/skills -> .agents/skills", ".codex/instructions.md -> AGENTS.md",
			".windsurf/skills -> .agents/skills", ".windsurf/rules/guidelines.md -> AGENTS.md",
			".gemini/skills -> .agents/skills", ".gemini/GEMINI.md -> GEMINI.md",
			".junie/skills -> .agents/skills", ".junie/guidelines.md -> AGENTS.md"
		]);
	});

	it("should tell Ignite UI skills and instructions from a user's own", () => {
		const files: { [p: string]: string } = {
			".cursor/skills/igniteui-angular-grids/SKILL.md": "# Grids",
			".junie/skills/igniteui-react/igniteui-react-components/SKILL.md": "# Components",
			".codex/skills/my-skill/SKILL.md": "# Mine",
			".cursor/rules/cursor.mdc": "Use the igniteui-angular components.",
			".junie/guidelines.md": "# Our team's rules"
		};
		const fs = makeDestFs({
			fileExists: jasmine.createSpy("fileExists").and.callFake((p: string) => p in files),
			readFile: jasmine.createSpy("readFile").and.callFake((p: string) => files[p]),
			directoryExists: jasmine.createSpy("directoryExists").and.callFake((d: string) => Object.keys(files).some(f => f.startsWith(`${d}/`))),
			glob: jasmine.createSpy("glob").and.callFake((d: string) => Object.keys(files).filter(f => f.startsWith(`${d}/`)))
		});

		expect(holdsIgniteUISkills(fs, ".cursor/skills")).toBeTrue();
		expect(holdsIgniteUISkills(fs, ".junie/skills")).toBeTrue();
		expect(holdsIgniteUISkills(fs, ".codex/skills")).toBeFalse();
		expect(holdsIgniteUISkills(fs, ".gemini/skills")).toBeFalse();
		expect(holdsIgniteUIInstructions(fs, ".cursor/rules/cursor.mdc")).toBeTrue();
		expect(holdsIgniteUIInstructions(fs, ".junie/guidelines.md")).toBeFalse();
		expect(holdsIgniteUIInstructions(fs, ".gemini/GEMINI.md")).toBeFalse();
	});

	describe("skills an earlier version wrote to an agent's own folder", () => {
		const angularSkillsDir = skillsDir("igniteui-angular");
		const NOTE = ".cursor/skills holds copies of the Ignite UI skills, where earlier versions wrote them. They are now in " +
			".agents/skills, and .cursor/skills was left as it is: delete the Ignite UI skills in it, " +
			"so agents that read .cursor/skills don't load a second, possibly outdated copy.";

		/** A project with the package skill `grids`, and the given files; files written are kept */
		function project(existing: string[], writeFails = false): IFileSystem {
			const files = new Set(existing);
			const destFs = makeDestFs({
				directoryExists: jasmine.createSpy("destFs.directoryExists").and.callFake((p: string) => p === angularSkillsDir),
				glob: jasmine.createSpy("destFs.glob").and.callFake((dir: string) =>
					dir === angularSkillsDir ? [`${angularSkillsDir}/grids/SKILL.md`] : []
				),
				fileExists: jasmine.createSpy("destFs.fileExists").and.callFake((p: string) => files.has(p)),
				readFile: jasmine.createSpy("destFs.readFile").and.returnValue("# Grids"),
				writeFile: jasmine.createSpy("destFs.writeFile").and.callFake((p: string) => {
					if (writeFails) {
						throw new Error("EACCES");
					}
					files.add(p);
				})
			});
			App.container.set(FS_TOKEN, destFs);
			return destFs;
		}

		it("should note them when the prompt's generic choice writes .agents/skills", () => {
			const destFs = project([".cursor/skills/grids/SKILL.md"]);

			const result = copyAISkillsToProject(["generic"], "angular");

			expect(result.notes).toEqual([NOTE]);
			expect(destFs.writeFile).toHaveBeenCalledOnceWith(".agents/skills/grids/SKILL.md", "# Grids");
		});

		it("should note them also when .agents/skills already had the skill", () => {
			project([".cursor/skills/grids/SKILL.md", ".agents/skills/grids/SKILL.md"]);

			expect(copyAISkillsToProject(["generic"], "angular").notes).toEqual([NOTE]);
		});

		it("should note them in the folder of the package, where several packages put them", () => {
			project([".cursor/skills/igniteui-angular/grids/SKILL.md"]);

			expect(copyAISkillsToProject(["generic"], "angular").notes).toEqual([NOTE]);
		});

		it("should not note them when a file of the skill could not be written to .agents/skills", () => {
			const files = new Set([".cursor/skills/grids/SKILL.md"]);
			const destFs = makeDestFs({
				directoryExists: jasmine.createSpy("destFs.directoryExists").and.callFake((p: string) => p === angularSkillsDir),
				glob: jasmine.createSpy("destFs.glob").and.callFake((dir: string) => dir === angularSkillsDir
					? [`${angularSkillsDir}/grids/SKILL.md`, `${angularSkillsDir}/grids/references/paging.md`]
					: []),
				fileExists: jasmine.createSpy("destFs.fileExists").and.callFake((p: string) => files.has(p)),
				readFile: jasmine.createSpy("destFs.readFile").and.returnValue("# Grids"),
				writeFile: jasmine.createSpy("destFs.writeFile").and.callFake((p: string) => {
					if (p.endsWith("paging.md")) {
						throw new Error("EACCES");
					}
					files.add(p);
				})
			});
			App.container.set(FS_TOKEN, destFs);

			const result = copyAISkillsToProject(["generic"], "angular");

			expect(destFs.writeFile).toHaveBeenCalledWith(".agents/skills/grids/SKILL.md", "# Grids");
			expect(result.failed).toBe(1);
			expect(result.notes).toEqual([]);
		});

		it("should not note them when an outdated skill in .agents/skills could not be updated", () => {
			const destFs = project([".cursor/skills/grids/SKILL.md", ".agents/skills/grids/SKILL.md"], true);
			(destFs.readFile as jasmine.Spy).and.callFake((p: string) => p.startsWith(".agents/") ? "# Old grids" : "# Grids");

			const result = copyAISkillsToProject(["generic"], "angular");

			expect(result.failed).toBe(1);
			expect(result.notes).toEqual([]);
		});

		it("should not note them when .agents/skills could not be written", () => {
			project([".cursor/skills/grids/SKILL.md"], true);

			const result = copyAISkillsToProject(["generic"], "angular");

			expect(result.failed).toBe(1);
			expect(result.notes).toEqual([]);
		});

		it("should not note them when .agents/skills is not written", () => {
			project([".cursor/skills/grids/SKILL.md"]);

			expect(copyAISkillsToProject(["claude", "copilot"], "angular").notes).toEqual([]);
		});

		it("should not note a folder that holds only other skills", () => {
			project([".cursor/skills/my-own-skill/SKILL.md"]);

			expect(copyAISkillsToProject(["generic"], "angular").notes).toEqual([]);
		});
	});
});

describe("Unit - copyAISkillsToProject sources metadata", () => {
	beforeEach(() => {
		spyOn(Util, "log");
		spyOn(Util, "greenCheck").and.returnValue("✓");
	});

	it("should return package source with name and version when npm package is found", () => {
		const angularSkillsDir = skillsDir("igniteui-angular");
		const skillFilePath = skillFile("igniteui-angular", "angular.md");

		const destFs = makeDestFs({
			directoryExists: jasmine.createSpy("destFs.directoryExists").and.callFake((p: string) =>
				p === angularSkillsDir
			),
			glob: jasmine.createSpy("destFs.glob").and.callFake((dir: string) =>
				dir === angularSkillsDir ? [skillFilePath] : []
			),
			readFile: jasmine.createSpy("destFs.readFile").and.callFake((p: string) => {
				if (p === "node_modules/igniteui-angular/package.json") {
					return JSON.stringify({ name: "igniteui-angular", version: "18.2.0" });
				}
				return "# skill content";
			})
		});
		App.container.set(FS_TOKEN, destFs);

		const result = copyAISkillsToProject(["claude"], "angular");

		expect(result.sources.length).toBe(1);
		const source = result.sources[0] as SkillsSource & { type: "package" };
		expect(source.type).toBe("package");
		expect(source.packageName).toBe("igniteui-angular");
		expect(source.packageVersion).toBe("18.2.0");
		expect(source.path).toBe(angularSkillsDir);
	});

	it("should return bundled source when no npm package is found", () => {
		const FAKE_TEMPLATE_PATH = "/fake/template";

		spySrcFs({
			glob: spyOn(FsFileSystem.prototype, "glob").and.callFake((dir: string) => {
				const expected = path.join(FAKE_TEMPLATE_PATH, "skills");
				return dir === expected ? [path.join(expected, "angular.md")] : [];
			}),
			readFile: spyOn(FsFileSystem.prototype, "readFile").and.returnValue("# skill")
		});

		const destFs = makeDestFs();
		App.container.set(FS_TOKEN, destFs);
		mockTemplateManager([FAKE_TEMPLATE_PATH]);

		const result = copyAISkillsToProject(["claude"], "angular");

		expect(result.sources.length).toBe(1);
		expect(result.sources[0].type).toBe("bundled");
		expect(result.sources[0].path).toBe(path.join(FAKE_TEMPLATE_PATH, "skills"));
	});

	it("should default packageVersion to 'unknown' when package.json is unreadable", () => {
		const angularSkillsDir = skillsDir("igniteui-angular");
		const skillFilePath = skillFile("igniteui-angular", "angular.md");

		const destFs = makeDestFs({
			directoryExists: jasmine.createSpy("destFs.directoryExists").and.callFake((p: string) =>
				p === angularSkillsDir
			),
			glob: jasmine.createSpy("destFs.glob").and.callFake((dir: string) =>
				dir === angularSkillsDir ? [skillFilePath] : []
			),
			readFile: jasmine.createSpy("destFs.readFile").and.callFake((p: string) => {
				if (p === "node_modules/igniteui-angular/package.json") {
					throw new Error("ENOENT");
				}
				return "# skill content";
			})
		});
		App.container.set(FS_TOKEN, destFs);

		const result = copyAISkillsToProject(["claude"], "angular");

		expect(result.sources.length).toBe(1);
		const source = result.sources[0] as SkillsSource & { type: "package" };
		expect(source.type).toBe("package");
		expect(source.packageVersion).toBe("unknown");
	});

	it("should return empty sources when no skills are found anywhere", () => {
		spySrcFs({
			glob: spyOn(FsFileSystem.prototype, "glob").and.returnValue([])
		});

		const destFs = makeDestFs();
		App.container.set(FS_TOKEN, destFs);
		mockTemplateManager([]);

		const result = copyAISkillsToProject(["claude"], "angular");

		expect(result.sources).toEqual([]);
	});
});

describe("Unit - copyAISkillsToProject gh skill tracking", () => {
	const SKILL = "---\nname: igniteui-x-grids\ndescription: Grids\n---\n# Grids\n";
	const SHA = "48e0858ca8dc08c82a020fe6b5b4fe5be0f71fb4";

	/** In-memory project FS; writes are visible to later reads */
	function memoryFs(files: { [filePath: string]: string }): IFileSystem & { files: { [filePath: string]: string } } {
		return {
			files,
			fileExists: (p: string) => p in files,
			readFile: (p: string) => {
				if (!(p in files)) {
					throw new Error(`ENOENT: ${p}`);
				}
				return files[p];
			},
			writeFile: jasmine.createSpy("writeFile").and.callFake((p: string, text: string) => { files[p] = text; }),
			directoryExists: (p: string) => Object.keys(files).some(f => f.startsWith(`${p}/`)),
			glob: (dir: string) => Object.keys(files).filter(f => f.startsWith(`${dir}/`))
		} as any;
	}

	function packageFiles(pkg: string, version: string | null) {
		const root = `node_modules/${pkg}`;
		return {
			...(version ? { [`${root}/package.json`]: JSON.stringify({ name: pkg, version }) } : {}),
			[`${root}/skills/README.md`]: "# Skills\n",
			[`${root}/skills/igniteui-x-grids/SKILL.md`]: SKILL,
			[`${root}/skills/igniteui-x-grids/references/paging.md`]: "# Paging\n"
		};
	}

	const TEMPLATE = "/tpl/files";
	const BUNDLED_ROOT = path.join(TEMPLATE, "skills");
	function bundledFiles(record: object | null) {
		const files: { [filePath: string]: string } = {
			[path.join(BUNDLED_ROOT, "README.md")]: "# Skills\n",
			[path.join(BUNDLED_ROOT, "igniteui-x-grids", "SKILL.md.template")]: SKILL,
			[path.join(BUNDLED_ROOT, "igniteui-x-grids", "references", "paging.md")]: "# Paging\n",
			[path.join(BUNDLED_ROOT, "igniteui-x-theming", "SKILL.md.template")]: SKILL.replace(/grids/gi, "theming")
		};
		if (record) {
			files[path.join(TEMPLATE, "skills-source.json")] = JSON.stringify(record);
		}
		spyOn(FsFileSystem.prototype, "glob").and.callFake((dir: string) =>
			Object.keys(files).filter(f => f.startsWith(dir + path.sep)));
		spyOn(FsFileSystem.prototype, "readFile").and.callFake(((p: string) => {
			if (!(p in files)) {
				throw new Error(`ENOENT: ${p}`);
			}
			return files[p];
		}) as any);
		mockTemplateManager([TEMPLATE]);
	}
	const RECORD = {
		repo: "https://github.com/IgniteUI/igniteui-blazor",
		ref: "refs/tags/1.0.1",
		commit: SHA,
		skills: { "igniteui-x-grids": SHA, "igniteui-x-theming": SHA }
	};

	it("adds pinned metadata to a package skill and leaves other files as they are", () => {
		const fs = memoryFs(packageFiles("igniteui-angular", "22.3.1"));
		App.container.set(FS_TOKEN, fs);

		const result = copyAISkillsToProject(["claude"], "angular");

		const treeSha = gitTreeSha(fs, "node_modules/igniteui-angular/skills/igniteui-x-grids");
		expect(readSkillMetadata(fs.files[".claude/skills/igniteui-x-grids/SKILL.md"])).toEqual({
			"github-path": "skills/igniteui-x-grids",
			"github-pinned": "22.3.1",
			"github-ref": resolvePackageGitHubSource("igniteui-angular", "22.3.1")!.ref,
			"github-repo": "https://github.com/IgniteUI/igniteui-angular",
			"github-tree-sha": treeSha!,
			"managed-by": "igniteui-cli"
		});
		expect(fs.files[".claude/skills/README.md"]).toBe("# Skills\n");
		expect(fs.files[".claude/skills/igniteui-x-grids/references/paging.md"]).toBe("# Paging\n");
		expect(result.sources[0].github).toEqual(resolvePackageGitHubSource("igniteui-angular", "22.3.1")!);
		expect(result.untracked).toEqual([]);
	});

	it("writes the same metadata for every agent and reports a second run as skipped", () => {
		const fs = memoryFs(packageFiles("igniteui-react", "19.11.0"));
		App.container.set(FS_TOKEN, fs);

		copyAISkillsToProject(["claude", "copilot"], "react");
		expect(fs.files[".github/skills/igniteui-x-grids/SKILL.md"]).toBe(fs.files[".claude/skills/igniteui-x-grids/SKILL.md"]);

		(fs.writeFile as jasmine.Spy).calls.reset();
		const second = copyAISkillsToProject(["claude", "copilot"], "react");
		expect(fs.writeFile).not.toHaveBeenCalled();
		expect(second.found).toBe(6);
		expect(second.skipped).toBe(6);
	});

	it("copies a package skill unchanged when the package version is unknown", () => {
		const fs = memoryFs(packageFiles("igniteui-angular", null));
		App.container.set(FS_TOKEN, fs);

		const result = copyAISkillsToProject(["claude"], "angular");

		expect(fs.files[".claude/skills/igniteui-x-grids/SKILL.md"]).toBe(SKILL);
		expect(result.sources[0].github).toBeUndefined();
	});

	it("copies a skill unchanged and reports it when its frontmatter cannot be extended", () => {
		const files = packageFiles("igniteui-angular", "22.3.1");
		files["node_modules/igniteui-angular/skills/igniteui-x-grids/SKILL.md"] = "# No frontmatter\n";
		const fs = memoryFs(files);
		App.container.set(FS_TOKEN, fs);

		const result = copyAISkillsToProject(["claude"], "angular");

		expect(fs.files[".claude/skills/igniteui-x-grids/SKILL.md"]).toBe("# No frontmatter\n");
		expect(result.untracked).toEqual(["igniteui-x-grids/SKILL.md"]);
	});

	it("overwrites a package skill that gh skill updated", () => {
		const ghManaged = injectGitHubMetadata(SKILL, {
			repo: "https://github.com/IgniteUI/igniteui-angular", path: "skills/igniteui-x-grids",
			ref: "refs/tags/23.0.0", treeSha: SHA
		})!;
		const fs = memoryFs({
			...packageFiles("igniteui-angular", "22.3.1"),
			".claude/skills/igniteui-x-grids/SKILL.md": ghManaged
		});
		App.container.set(FS_TOKEN, fs);

		const result = copyAISkillsToProject(["claude"], "angular");

		expect(readSkillMetadata(fs.files[".claude/skills/igniteui-x-grids/SKILL.md"])["github-pinned"]).toBe("22.3.1");
		expect(result.managedExternally).toEqual([]);
		expect(result.replacedExternally).toEqual([".claude/skills/igniteui-x-grids"]);
	});

	it("does not report a package skill the CLI wrote earlier as replaced", () => {
		const fs = memoryFs(packageFiles("igniteui-angular", "22.3.1"));
		App.container.set(FS_TOKEN, fs);
		copyAISkillsToProject(["claude"], "angular");
		// a newer package version rewrites the folder
		fs.files["node_modules/igniteui-angular/package.json"] = JSON.stringify({ name: "igniteui-angular", version: "22.3.2" });

		const result = copyAISkillsToProject(["claude"], "angular");

		expect(readSkillMetadata(fs.files[".claude/skills/igniteui-x-grids/SKILL.md"])["github-pinned"]).toBe("22.3.2");
		expect(result.replacedExternally).toEqual([]);
	});

	it("adds unpinned metadata and the CLI marker to bundled skills from the source record", () => {
		bundledFiles(RECORD);
		const fs = memoryFs({});
		App.container.set(FS_TOKEN, fs);

		const result = copyAISkillsToProject(["claude"], "blazor");

		expect(readSkillMetadata(fs.files[".claude/skills/igniteui-x-grids/SKILL.md"])).toEqual({
			"github-path": "skills/igniteui-x-grids",
			"github-ref": RECORD.ref,
			"github-repo": RECORD.repo,
			"github-tree-sha": SHA,
			"managed-by": "igniteui-cli"
		});
		expect(fs.files[".claude/skills/README.md"]).toBe("# Skills\n");
		expect(result.sources[0].github).toEqual({ repo: RECORD.repo, ref: RECORD.ref, treeShas: RECORD.skills });
	});

	it("copies bundled skills unchanged without a source record", () => {
		bundledFiles(null);
		const fs = memoryFs({});
		App.container.set(FS_TOKEN, fs);

		const result = copyAISkillsToProject(["claude"], "blazor");

		expect(fs.files[".claude/skills/igniteui-x-grids/SKILL.md"]).toBe(SKILL);
		expect(result.sources[0].github).toBeUndefined();
		expect(result.untracked).toEqual([]);
	});

	it("copies a bundled skill unchanged when the record has no tree SHA for it", () => {
		bundledFiles({ ...RECORD, skills: { "igniteui-x-theming": SHA } });
		const fs = memoryFs({});
		App.container.set(FS_TOKEN, fs);

		const result = copyAISkillsToProject(["claude"], "blazor");

		expect(fs.files[".claude/skills/igniteui-x-grids/SKILL.md"]).toBe(SKILL);
		expect(readSkillMetadata(fs.files[".claude/skills/igniteui-x-theming/SKILL.md"])["github-tree-sha"]).toBe(SHA);
		expect(result.untracked).toEqual(["igniteui-x-grids/SKILL.md"]);
	});

	it("leaves a bundled skill folder that gh skill updated as it is, including its other files", () => {
		bundledFiles(RECORD);
		const ghManaged = injectGitHubMetadata(SKILL + "newer\n", {
			repo: RECORD.repo, path: "skills/igniteui-x-grids", ref: "refs/tags/1.1.0", treeSha: SHA
		})!;
		const fs = memoryFs({
			".claude/skills/igniteui-x-grids/SKILL.md": ghManaged,
			".claude/skills/igniteui-x-grids/references/paging.md": "# Paging, newer\n"
		});
		App.container.set(FS_TOKEN, fs);

		const result = copyAISkillsToProject(["claude", "generic"], "blazor");

		expect(fs.files[".claude/skills/igniteui-x-grids/SKILL.md"]).toBe(ghManaged);
		expect(fs.files[".claude/skills/igniteui-x-grids/references/paging.md"]).toBe("# Paging, newer\n");
		expect(result.managedExternally).toEqual([".claude/skills/igniteui-x-grids"]);
		// the other skill, the top-level file and the other agent's folder are still written
		expect(result.details.map(d => d.path).sort()).toEqual([
			".agents/skills/README.md",
			".agents/skills/igniteui-x-grids/SKILL.md",
			".agents/skills/igniteui-x-grids/references/paging.md",
			".agents/skills/igniteui-x-theming/SKILL.md",
			".claude/skills/README.md",
			".claude/skills/igniteui-x-theming/SKILL.md"
		]);
		expect(result.found).toBe(8);
		expect(result.skipped).toBe(0);
	});

	it("overwrites a bundled skill folder that the CLI wrote earlier", () => {
		bundledFiles(RECORD);
		const fs = memoryFs({});
		App.container.set(FS_TOKEN, fs);
		copyAISkillsToProject(["claude"], "blazor");
		fs.files[".claude/skills/igniteui-x-grids/references/paging.md"] = "# Paging, older\n";

		const result = copyAISkillsToProject(["claude"], "blazor");

		expect(fs.files[".claude/skills/igniteui-x-grids/references/paging.md"]).toBe("# Paging\n");
		expect(result.managedExternally).toEqual([]);
		expect(result.details.filter(d => d.action === "updated").map(d => d.path))
			.toEqual([".claude/skills/igniteui-x-grids/references/paging.md"]);
	});

	it("replaces a package skill the CLI wrote earlier when a later run falls back to the bundled skills", () => {
		const fs = memoryFs(packageFiles("igniteui-angular", "22.3.1"));
		App.container.set(FS_TOKEN, fs);
		copyAISkillsToProject(["claude"], "angular");
		expect(readSkillMetadata(fs.files[".claude/skills/igniteui-x-grids/SKILL.md"])["github-pinned"]).toBe("22.3.1");

		// the package is gone, e.g. node_modules was removed
		Object.keys(fs.files).filter(f => f.startsWith("node_modules/")).forEach(f => delete fs.files[f]);
		bundledFiles(RECORD);

		const result = copyAISkillsToProject(["claude"], "angular");

		expect(result.sources[0].type).toBe("bundled");
		expect(result.managedExternally).toEqual([]);
		expect(readSkillMetadata(fs.files[".claude/skills/igniteui-x-grids/SKILL.md"])).toEqual({
			"github-path": "skills/igniteui-x-grids",
			"github-ref": RECORD.ref,
			"github-repo": RECORD.repo,
			"github-tree-sha": SHA,
			"managed-by": "igniteui-cli"
		});
	});
});

describe("Unit - getInstructionFilePath", () => {
	it("should return .claude/CLAUDE.md for 'claude'", () => {
		expect(getInstructionFilePath("claude")).toBe(".claude/CLAUDE.md");
	});

	it("should return .github/copilot-instructions.md for 'copilot'", () => {
		expect(getInstructionFilePath("copilot")).toBe(".github/copilot-instructions.md");
	});

	it("should return AGENTS.md for 'cursor'", () => {
		expect(getInstructionFilePath("cursor")).toBe("AGENTS.md");
	});

	it("should return AGENTS.md for 'codex'", () => {
		expect(getInstructionFilePath("codex")).toBe("AGENTS.md");
	});

	it("should return AGENTS.md for 'windsurf'", () => {
		expect(getInstructionFilePath("windsurf")).toBe("AGENTS.md");
	});

	it("should return GEMINI.md in the project root for 'antigravity'", () => {
		expect(getInstructionFilePath("antigravity")).toBe("GEMINI.md");
	});

	it("should return GEMINI.md in the project root for 'gemini'", () => {
		expect(getInstructionFilePath("gemini")).toBe("GEMINI.md");
	});

	it("should return AGENTS.md for 'junie'", () => {
		expect(getInstructionFilePath("junie")).toBe("AGENTS.md");
	});

	it("should return AGENTS.md for 'generic'", () => {
		expect(getInstructionFilePath("generic")).toBe("AGENTS.md");
	});
});

describe("Unit - copyAgentInstructionFiles", () => {
	beforeEach(() => {
		spyOn(Util, "log");
		spyOn(Util, "greenCheck").and.returnValue("✓");
	});

	it("should copy AGENTS.md content to each agent's instruction file path", () => {
		const agentsContent = "# AI Agent Instructions\nFollow these rules.";
		const FAKE_FILES_DIR = "/fake/template/files";

		spySrcFs({
			readFile: spyOn(FsFileSystem.prototype, "readFile").and.returnValue(agentsContent)
		});

		const destFs = makeDestFs();
		App.container.set(FS_TOKEN, destFs);
		mockTemplateManager([FAKE_FILES_DIR]);

		const result = copyAgentInstructionFiles(["claude", "copilot"], "angular");

		expect(destFs.writeFile).toHaveBeenCalledWith(".claude/CLAUDE.md", agentsContent);
		expect(destFs.writeFile).toHaveBeenCalledWith(".github/copilot-instructions.md", agentsContent);
		expect(result.found).toBe(2);
		expect(result.skipped).toBe(0);
		expect(result.failed).toBe(0);
		expect(result.details).toEqual([
			{ path: ".claude/CLAUDE.md", action: "created" },
			{ path: ".github/copilot-instructions.md", action: "created" }
		]);
	});

	it("should write AGENTS.md once for the agents that read it", () => {
		const agentsContent = "# AI Agent Instructions";

		spySrcFs({
			readFile: spyOn(FsFileSystem.prototype, "readFile").and.returnValue(agentsContent)
		});

		const destFs = makeDestFs();
		App.container.set(FS_TOKEN, destFs);
		mockTemplateManager(["/fake/template/files"]);

		const result = copyAgentInstructionFiles(["generic", "cursor", "codex", "windsurf", "junie", "gemini"], "angular");

		expect(destFs.writeFile).toHaveBeenCalledTimes(2);
		expect(destFs.writeFile).toHaveBeenCalledWith("AGENTS.md", agentsContent);
		expect(destFs.writeFile).toHaveBeenCalledWith("GEMINI.md", agentsContent);
		expect(result.found).toBe(2);
		expect(result.notes).toEqual([]);
	});

	it("should write GEMINI.md once for antigravity and gemini", () => {
		spySrcFs({
			readFile: spyOn(FsFileSystem.prototype, "readFile").and.returnValue("# Instructions")
		});
		const destFs = makeDestFs();
		App.container.set(FS_TOKEN, destFs);
		mockTemplateManager(["/fake/template/files"]);

		const result = copyAgentInstructionFiles(["antigravity", "gemini"], "angular");

		expect(destFs.writeFile).toHaveBeenCalledOnceWith("GEMINI.md", "# Instructions");
		expect(result.found).toBe(1);
	});

	it("should note instruction files an earlier version wrote, and leave them as they are", () => {
		spySrcFs({
			readFile: spyOn(FsFileSystem.prototype, "readFile").and.returnValue("# Instructions")
		});
		const files: { [p: string]: string } = {
			".cursor/rules/cursor.mdc": "Use igniteui-angular.",
			".windsurf/rules/guidelines.md": "Use IgniteUI.Blazor.",
			".gemini/GEMINI.md": "Use Ignite UI for React.",
			".cursor/rules/other.mdc": "Use igniteui-angular.",
			".junie/guidelines.md": "# Our team's own rules"
		};
		const destFs = makeDestFs({
			fileExists: jasmine.createSpy("destFs.fileExists").and.callFake((p: string) => p in files),
			readFile: jasmine.createSpy("destFs.readFile").and.callFake((p: string) => files[p])
		});
		App.container.set(FS_TOKEN, destFs);
		mockTemplateManager(["/fake/template/files"]);

		const result = copyAgentInstructionFiles(["generic", "gemini"], "angular");

		expect(result.notes).toEqual([
			"Earlier versions wrote the Ignite UI instructions to .cursor/rules/cursor.mdc; they are now in AGENTS.md. " +
				".cursor/rules/cursor.mdc was left as it is: if it holds only those instructions, delete it.",
			"Earlier versions wrote the Ignite UI instructions to .windsurf/rules/guidelines.md; they are now in AGENTS.md. " +
				".windsurf/rules/guidelines.md was left as it is: if it holds only those instructions, delete it.",
			"Earlier versions wrote the Ignite UI instructions to .gemini/GEMINI.md; they are now in GEMINI.md. " +
				".gemini/GEMINI.md was left as it is: if it holds only those instructions, delete it."
		]);
		expect(destFs.writeFile).toHaveBeenCalledTimes(2);
	});

	it("should not note an earlier version's instruction file when its replacement could not be written", () => {
		spySrcFs({
			readFile: spyOn(FsFileSystem.prototype, "readFile").and.returnValue("# Instructions")
		});
		const destFs = makeDestFs({
			fileExists: jasmine.createSpy("destFs.fileExists").and.callFake((p: string) => p === ".codex/instructions.md"),
			readFile: jasmine.createSpy("destFs.readFile").and.returnValue("Use igniteui-angular."),
			writeFile: jasmine.createSpy("destFs.writeFile").and.throwError("EACCES")
		});
		App.container.set(FS_TOKEN, destFs);
		mockTemplateManager(["/fake/template/files"]);

		const result = copyAgentInstructionFiles(["generic"], "angular");

		expect(result.failed).toBe(1);
		expect(result.notes).toEqual([]);
	});

	it("should skip writing when instruction file already has same content", () => {
		const agentsContent = "# AI Agent Instructions - same content";
		const FAKE_FILES_DIR = "/fake/template/files";
		const claudeDest = ".claude/CLAUDE.md";

		spySrcFs({
			readFile: spyOn(FsFileSystem.prototype, "readFile").and.returnValue(agentsContent)
		});

		const destFs = makeDestFs({
			fileExists: jasmine.createSpy("destFs.fileExists").and.callFake((p: string) =>
				p === claudeDest
			),
			readFile: jasmine.createSpy("destFs.readFile").and.callFake((p: string) => {
				if (p === claudeDest) return agentsContent;
				return "{}";
			})
		});
		App.container.set(FS_TOKEN, destFs);
		mockTemplateManager([FAKE_FILES_DIR]);

		const result = copyAgentInstructionFiles(["claude"], "angular");

		expect(destFs.writeFile).not.toHaveBeenCalled();
		expect(result.found).toBe(1);
		expect(result.skipped).toBe(1);
		expect(result.failed).toBe(0);
		expect(result.details).toEqual([{ path: ".claude/CLAUDE.md", action: "skipped" }]);
	});

	it("should not write anything when AGENTS.md source is not found", () => {
		spySrcFs({
			readFile: spyOn(FsFileSystem.prototype, "readFile").and.throwError("ENOENT")
		});

		const destFs = makeDestFs();
		App.container.set(FS_TOKEN, destFs);
		mockTemplateManager(["/fake/files"]);

		const result = copyAgentInstructionFiles(["claude", "generic"], "angular");

		expect(destFs.writeFile).not.toHaveBeenCalled();
		expect(result.found).toBe(0);
		expect(result.skipped).toBe(0);
		expect(result.failed).toBe(0);
		expect(result.details).toEqual([]);
	});

	it("should keep and note an instruction file with other content instead of replacing it", () => {
		const files: { [p: string]: string } = {
			"GEMINI.md": "# Project notes from gemini /init",
			".gemini/GEMINI.md": "Use Ignite UI for React."
		};
		spySrcFs({
			readFile: spyOn(FsFileSystem.prototype, "readFile").and.returnValue("# Instructions")
		});
		const destFs = makeDestFs({
			fileExists: jasmine.createSpy("destFs.fileExists").and.callFake((p: string) => p in files),
			readFile: jasmine.createSpy("destFs.readFile").and.callFake((p: string) => files[p])
		});
		App.container.set(FS_TOKEN, destFs);
		mockTemplateManager(["/fake/template/files"]);

		const result = copyAgentInstructionFiles(["generic", "gemini"], "angular");

		expect(destFs.writeFile).toHaveBeenCalledOnceWith("AGENTS.md", "# Instructions");
		expect(result.found).toBe(2);
		expect(result.skipped).toBe(0);
		expect(result.failed).toBe(0);
		expect(result.details).toEqual([
			{ path: "AGENTS.md", action: "created" },
			{ path: "GEMINI.md", action: "kept" }
		]);
		// GEMINI.md doesn't hold the instructions, so .gemini/GEMINI.md isn't noted as a leftover
		expect(result.notes).toEqual([
			"GEMINI.md already exists and differs from the Ignite UI instructions, so it was left as it is. " +
				"To get them, rename GEMINI.md, run the AI configuration again and move what you want to keep into the new file."
		]);
	});

	it("should increment failed and not add to details when writeFile throws", () => {
		const agentsContent = "# Instructions";
		const FAKE_FILES_DIR = "/fake/template/files";

		spySrcFs({
			readFile: spyOn(FsFileSystem.prototype, "readFile").and.returnValue(agentsContent)
		});

		const destFs = makeDestFs({
			writeFile: jasmine.createSpy("destFs.writeFile").and.throwError("EACCES: permission denied")
		});
		App.container.set(FS_TOKEN, destFs);
		mockTemplateManager([FAKE_FILES_DIR]);

		const result = copyAgentInstructionFiles(["claude"], "angular");

		expect(result.found).toBe(1);
		expect(result.skipped).toBe(0);
		expect(result.failed).toBe(1);
		expect(result.details).toEqual([]);
	});

	it("should not call Util.log (logging is caller responsibility)", () => {
		const agentsContent = "# Instructions";
		const FAKE_FILES_DIR = "/fake/template/files";

		spySrcFs({
			readFile: spyOn(FsFileSystem.prototype, "readFile").and.returnValue(agentsContent)
		});

		const destFs = makeDestFs();
		App.container.set(FS_TOKEN, destFs);
		mockTemplateManager([FAKE_FILES_DIR]);

		copyAgentInstructionFiles(["claude", "generic"], "angular");

		expect(Util.log).not.toHaveBeenCalled();
	});
});

