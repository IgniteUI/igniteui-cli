import * as path from "path";
import { App, copyAgentInstructionFiles, copyAISkillsToProject, FS_TOKEN, FsFileSystem, getInstructionFilePath, IFileSystem, type SkillsSource, TEMPLATE_MANAGER, Util } from "@igniteui/cli-core";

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
		it("should copy skills to .cursor/skills/ when skillsDir targets cursor", () => {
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

			expect(destFs.writeFile).toHaveBeenCalledWith(".cursor/skills/angular.md", content);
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

			const result = copyAISkillsToProject(["claude", "cursor", "generic"], "angular");

			expect(destFs.writeFile).toHaveBeenCalledWith(".claude/skills/angular.md", content);
			expect(destFs.writeFile).toHaveBeenCalledWith(".cursor/skills/angular.md", content);
			expect(destFs.writeFile).toHaveBeenCalledWith(".agents/skills/angular.md", content);
			expect(destFs.writeFile).toHaveBeenCalledTimes(3);
			expect(result.found).toBe(3);
			expect(result.details).toEqual([
				{ path: ".claude/skills/angular.md", action: "created" },
				{ path: ".cursor/skills/angular.md", action: "created" },
				{ path: ".agents/skills/angular.md", action: "created" }
			]);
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

describe("Unit - getInstructionFilePath", () => {
	it("should return .claude/CLAUDE.md for 'claude'", () => {
		expect(getInstructionFilePath("claude")).toBe(".claude/CLAUDE.md");
	});

	it("should return .github/copilot-instructions.md for 'copilot'", () => {
		expect(getInstructionFilePath("copilot")).toBe(".github/copilot-instructions.md");
	});

	it("should return .cursor/rules/cursor.mdc for 'cursor'", () => {
		expect(getInstructionFilePath("cursor")).toBe(".cursor/rules/cursor.mdc");
	});

	it("should return .codex/instructions.md for 'codex'", () => {
		expect(getInstructionFilePath("codex")).toBe(".codex/instructions.md");
	});

	it("should return .windsurf/rules/guidelines.md for 'windsurf'", () => {
		expect(getInstructionFilePath("windsurf")).toBe(".windsurf/rules/guidelines.md");
	});

	it("should return .gemini/GEMINI.md for 'gemini'", () => {
		expect(getInstructionFilePath("gemini")).toBe(".gemini/GEMINI.md");
	});

	it("should return .junie/guidelines.md for 'junie'", () => {
		expect(getInstructionFilePath("junie")).toBe(".junie/guidelines.md");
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

		const result = copyAgentInstructionFiles(["claude", "cursor"], "angular");

		const cursorFrontmatter = "---\ncontext: true\npriority: high\nscope: project\n---\n";
		expect(destFs.writeFile).toHaveBeenCalledWith(".claude/CLAUDE.md", agentsContent);
		expect(destFs.writeFile).toHaveBeenCalledWith(".cursor/rules/cursor.mdc", cursorFrontmatter + agentsContent);
		expect(result.found).toBe(2);
		expect(result.skipped).toBe(0);
		expect(result.failed).toBe(0);
		expect(result.details).toEqual([
			{ path: ".claude/CLAUDE.md", action: "created" },
			{ path: ".cursor/rules/cursor.mdc", action: "created" }
		]);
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

	it("should return updated details when overwriting an instruction file with new content", () => {
		const oldContent = "# Old instructions";
		const newContent = "# Updated instructions";
		const FAKE_FILES_DIR = "/fake/template/files";
		const claudeDest = ".claude/CLAUDE.md";

		spySrcFs({
			readFile: spyOn(FsFileSystem.prototype, "readFile").and.returnValue(newContent)
		});

		const destFs = makeDestFs({
			fileExists: jasmine.createSpy("destFs.fileExists").and.callFake((p: string) =>
				p === claudeDest
			),
			readFile: jasmine.createSpy("destFs.readFile").and.callFake((p: string) => {
				if (p === claudeDest) return oldContent;
				return "";
			})
		});
		App.container.set(FS_TOKEN, destFs);
		mockTemplateManager([FAKE_FILES_DIR]);

		const result = copyAgentInstructionFiles(["claude"], "angular");

		expect(destFs.writeFile).toHaveBeenCalledWith(claudeDest, newContent);
		expect(result.found).toBe(1);
		expect(result.skipped).toBe(0);
		expect(result.failed).toBe(0);
		expect(result.details).toEqual([{ path: claudeDest, action: "updated" }]);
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

