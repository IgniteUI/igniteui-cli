import { App, BaseTemplate, Config, FS_TOKEN, GoogleAnalytics, PackageManager, ProjectConfig, ProjectTemplate, TEMPLATE_MANAGER, Util } from "@igniteui/cli-core";
import * as path from "path";
import { default as newCmd } from "../../packages/cli/lib/commands/new";
import { PromptSession } from "../../packages/cli/lib/PromptSession";
import { resetSpy } from "../helpers/utils";
import * as aiConfig from "../../packages/cli/lib/commands/ai-config";

function createMockBaseTemplate(): BaseTemplate {
	return {
		id: "mock-template-id",
		name: "mock-template",
		description: "A mock template",
		delimiters: {
			content: { start: "{{", end: "}}" },
			path: { start: "[[", end: "]]" }
		},
		dependencies: ["mock-dependency"],
		framework: "angular",
		projectType: "ts",
		hasExtraConfiguration: true,
		isHidden: false,
		templatePaths: ["/path/to/template"],
		generateConfig: null as unknown as BaseTemplate["generateConfig"],
		getExtraConfiguration: jasmine.createSpy().and.returnValue([]),
		setExtraConfiguration: jasmine.createSpy()
    };
}

describe("Unit - New command", () => {
	beforeAll(() => {
		spyOn(GoogleAnalytics, "post");
	});

	beforeEach(() => {
		spyOn(Util, "log");
		spyOn(Util, "execSync");
		spyOn(process, "chdir");
		spyOn(PackageManager, "installPackages");
		spyOn(aiConfig, "configure").and.returnValue(Promise.resolve({ agents: [], assistants: [] }));
		spyOn(Util, "directoryExists").and.returnValue(false);
		spyOn(Util, "processTemplates").and.returnValue(Promise.resolve(true));
	});

	afterEach(() => {
		// clean test folder:
		process.chdir("../../");
	});

	it("New command in existing project", async () => {
		spyOn(Util, "error");
		spyOn(ProjectConfig, "hasLocalConfig").and.returnValue(true);

		await newCmd.handler({ _: ["new"], $0: "new" });
		expect(Util.error).toHaveBeenCalledWith("There is already an existing project.", "red");
	});

	it("Should validate and trim name", async () => {
		spyOn(Util, "error");
		spyOn(ProjectConfig, "getConfig").and.returnValue(null as unknown as Config);

		const errorCombos = [
			{ name: "1 is not valid", inError: "1 is not valid" },
			{ name: "   1 is   not valid  \t   ", inError: "1 is   not valid" },
			{ name: "../newProject", inError: "../newProject" },
			{ name: "/newProject", inError: "/newProject" },
			{ name: " .newProject", inError: ".newProject" },
			{ name: "name!", inError: "name!" },
			{ name: "bits~and*bobs()", inError: "bits~and*bobs()" }
		];

		for (const item of errorCombos) {
			resetSpy(Util.error);
			await newCmd.handler({ name: item.name, _: ["new"], $0: "new" });
			expect(Util.error).toHaveBeenCalledWith(`Name '${item.inError}' is not valid. `
				+ "Name should start with a letter and can also contain numbers, dashes and spaces.",
				"red");
		}
	});

	it("Logs error for wrong framework", async () => {
		spyOn(Util, "error");
		//spied getFrameworkById won't return anything, i.e. not found
		const mockTemplateManager = jasmine.createSpyObj("TemplateManager", ["getFrameworkById", "getProjectLibrary"]);
		App.container.set(TEMPLATE_MANAGER, mockTemplateManager);

		await newCmd.handler({ name: "Test", framework: "jq", _: ["new"], $0: "new" });

		expect(mockTemplateManager.getFrameworkById).toHaveBeenCalledWith("jq");
		expect(Util.error).toHaveBeenCalledWith("Framework not supported", "red");
		//no further attempts to get project:
		expect(mockTemplateManager.getProjectLibrary).toHaveBeenCalledTimes(0);
		expect(Util.log).toHaveBeenCalledTimes(0);
	});

	it("Logs error for wrong project type", async () => {
		spyOn(Util, "error");
		const mockTemplateManager = jasmine.createSpyObj("TemplateManager", {
			getFrameworkById: {},
			// return nothing, i.e. not found
			getProjectLibrary: undefined
		});
		App.container.set(TEMPLATE_MANAGER, mockTemplateManager);

		await newCmd.handler({ name: "Test", framework: "jq", type: "js", _: ["new"], $0: "new"});

		expect(mockTemplateManager.getFrameworkById).toHaveBeenCalledWith("jq");
		expect(mockTemplateManager.getProjectLibrary).toHaveBeenCalledWith("jq", "js");
		expect(Util.error).toHaveBeenCalledWith(`Project type "js" not found in framework 'jq'`);
		//no further attempts to get project:
		expect(Util.log).toHaveBeenCalledTimes(0);
	});

	it("Logs error for wrong project theme", async () => {
		spyOn(Util, "error");

		const mockProjLib = {
			getProject: () => { },
			projectIds: ["empty"],
			projectType: "type",
			themes: ["ig"]
		};
		const mockTemplateManager = jasmine.createSpyObj("TemplateManager", {
			getFrameworkById: {},
			getProjectLibrary: mockProjLib
		});
		App.container.set(TEMPLATE_MANAGER, mockTemplateManager);
		spyOn(mockProjLib, "getProject");
		await newCmd.handler({ name: "Test", framework: "jq", type: "js", theme: "mega-custom", _: ["new"], $0: "new" });

		expect(mockTemplateManager.getFrameworkById).toHaveBeenCalledWith("jq");
		expect(mockTemplateManager.getProjectLibrary).toHaveBeenCalledWith("jq", "js");
		expect(Util.error).toHaveBeenCalledWith("Theme not supported");
		//no further attempts to get project:
		expect(Util.log).toHaveBeenCalledTimes(0);
		expect(mockProjLib.getProject).toHaveBeenCalledTimes(0);
	});

	it("Should start prompt session with missing arg", async () => {
		spyOn(ProjectConfig, "getConfig").and.returnValue(null as unknown as Config);

		const mockProjLib = {};
		App.container.set(TEMPLATE_MANAGER, jasmine.createSpyObj("TemplateManager", {
			getFrameworkById: {},
			getProjectLibrary: mockProjLib
		}));

		const promptSession =  PromptSession.prototype;
		spyOn(promptSession, "start");
		//spied getFrameworkById won't return anything, i.e. not found

		await newCmd.handler({ _: ["new"], $0: "new" });
		expect(promptSession.start).toHaveBeenCalled();
	});

	it("Logs error for unavailable project", async () => {
		spyOn(Util, "error");

		const mockProjLib = {
			getProject: () => { },
			projectIds: ["empty"],
			projectType: "type",
			themes: ["ig"]
		};
		const mockTemplateManager = jasmine.createSpyObj("TemplateManager", {
			getFrameworkById: {},
			getProjectLibrary: mockProjLib
		});
		App.container.set(TEMPLATE_MANAGER, mockTemplateManager);
		spyOn(mockProjLib, "getProject");
		await newCmd.handler({ name: "Test", framework: "jq", type: "type", _: ["new"], $0: "new" });

		expect(mockTemplateManager.getFrameworkById).toHaveBeenCalledWith("jq");
		expect(mockTemplateManager.getProjectLibrary).toHaveBeenCalledWith("jq", "type");
		expect(Util.log).toHaveBeenCalledWith("Project Name: Test, framework jq, type type, theme ig");
		expect(mockProjLib.getProject).toHaveBeenCalled();
		expect(Util.error).toHaveBeenCalledWith("Project template not found");
		//no other logs:
		expect(Util.log).toHaveBeenCalledTimes(1);
	});

	it("Generates default without project type", async () => {
		const mockBaseTemplate = createMockBaseTemplate();
		const mockProjectTemplate: ProjectTemplate = {
			...mockBaseTemplate,
			installModules: jasmine.createSpy().and.callFake(() => {}),
			upgradeIgniteUIPackages: jasmine.createSpy().and.returnValue(Promise.resolve(true))
		};
		const mockConfig = { test: "test" };
		mockProjectTemplate.generateConfig = jasmine.createSpy().and.returnValue(mockConfig);
		const mockProjLib = {
			getProject: () => {
				return mockProjectTemplate;
			},
			projectIds: ["empty"],
			projectType: "js",
			themes: ["ig"]
		};
		const mockTemplateManager = jasmine.createSpyObj("TemplateManager", {
			getFrameworkById: {},
			getProjectLibrary: mockProjLib
		});
		App.container.set(TEMPLATE_MANAGER, mockTemplateManager);
		//spyOn(newCmd.template, "getFrameworkById").and.returnValue({});
		//spyOn(newCmd.template, "getProjectLibrary").and.returnValue(mockProjLib);

		spyOn(process, "cwd").and.returnValue("Mock dir");
		spyOn(Util, "fileExists").and.returnValue(false);

		const mockFileSystem = {
			fileExists: jasmine.createSpy().and.returnValue(false),
			readFile: jasmine.createSpy().and.returnValue(JSON.stringify({ key: "value" }))
		};
		App.container.set(FS_TOKEN, mockFileSystem);

		await newCmd.handler({ name: "Test", framework: "jq", theme: "ig", _: ["new"], $0: "new" });

		expect(mockTemplateManager.getFrameworkById).toHaveBeenCalledWith("jq");
		expect(mockTemplateManager.getProjectLibrary).toHaveBeenCalledWith("jq");
		expect(Util.log).toHaveBeenCalledWith("Project Name: Test, framework jq, type js, theme ig");
		expect(mockProjectTemplate.generateConfig).toHaveBeenCalledWith("Test", "ig");
		expect(Util.processTemplates)
		.toHaveBeenCalledWith("/path/to/template", path.join("Mock dir", "Test"), mockConfig, mockBaseTemplate.delimiters, false);
		expect(PackageManager.installPackages).toHaveBeenCalled();
		expect(process.chdir).toHaveBeenCalledWith("Test");
		expect(process.chdir).toHaveBeenCalledWith("..");
		expect(Util.log).toHaveBeenCalledWith(jasmine.stringMatching("Project Created"));
	});

	it("Correctly generates passed project type", async () => {
		const mockBaseTemplate = createMockBaseTemplate();
		const mockConfig = { test: "test" };
		const mockTemplate = {
			delimiters: mockBaseTemplate.delimiters,
			generateConfig: jasmine.createSpy().and.returnValue(mockConfig),
			templatePaths: ["test"]
		};
		const mockProjLib = {
			getProject: () => {
				return mockTemplate;
			},
			projectIds: ["empty"],
			projectType: "type",
			themes: ["ig"]
		};
		const mockTemplateManager = jasmine.createSpyObj("TemplateManager", {
			getFrameworkById: {},
			getProjectLibrary: mockProjLib
		});
		App.container.set(TEMPLATE_MANAGER, mockTemplateManager);

		spyOn(process, "cwd").and.returnValue("Mock dir");
		spyOn(Util, "fileExists").and.returnValue(false);

		const mockFileSystem = {
			fileExists: jasmine.createSpy().and.returnValue(false),
			readFile: jasmine.createSpy().and.returnValue(JSON.stringify({ key: "value" }))
		};
		App.container.set(FS_TOKEN, mockFileSystem);

		await newCmd.handler({ name: "Test", framework: "jq", type: "type", theme: "ig", _: ["new"], $0: "new" });

		expect(mockTemplateManager.getFrameworkById).toHaveBeenCalledWith("jq");
		expect(mockTemplateManager.getProjectLibrary).toHaveBeenCalledWith("jq", "type");
		expect(mockTemplate.generateConfig).toHaveBeenCalledWith("Test", "ig");
		expect(Util.processTemplates)
		.toHaveBeenCalledWith("test", path.join("Mock dir", "Test"), mockConfig, mockBaseTemplate.delimiters, false);
		expect(PackageManager.installPackages).toHaveBeenCalled();
		expect(process.chdir).toHaveBeenCalledWith("Test");
		expect(process.chdir).toHaveBeenCalledWith("..");
		expect(Util.log).toHaveBeenCalledWith("Project Name: Test, framework jq, type type, theme ig");
		expect(Util.log).toHaveBeenCalledWith(jasmine.stringMatching("Project Created"));
	});

	it("Should stop and not report success when template processing fails", async () => {
		const mockTemplate = {
			delimiters: {},
			generateConfig: () => ({}),
			templatePaths: ["first", "second", "third"]
		};
		App.container.set(TEMPLATE_MANAGER, jasmine.createSpyObj("TemplateManager", {
			getFrameworkById: {},
			getProjectLibrary: { getProject: () => mockTemplate, projectIds: ["empty"], projectType: "type", themes: ["ig"] }
		}));
		spyOn(ProjectConfig, "hasLocalConfig").and.returnValue(false);
		spyOn(Util, "error");
		(Util.processTemplates as jasmine.Spy).and.returnValues(Promise.resolve(true), Promise.resolve(false));

		await newCmd.handler({ name: "Test", framework: "jq", _: ["new"], $0: "new" });

		expect(Util.processTemplates).toHaveBeenCalledTimes(2);
		expect(Util.error).toHaveBeenCalledWith("Project generation failed!", "red");
		expect(Util.log).not.toHaveBeenCalledWith(jasmine.stringMatching("Project Created"));
		expect(aiConfig.configure).not.toHaveBeenCalled();
	});

	it("Git initialization", async () => {
		const projectName = "projTitle";

		const mockTemplate = {
			generateConfig: jasmine.createSpy().and.returnValue({ test: "test" }),
			templatePaths: ["test"]
		};
		const mockProjLib = {
			getProject: () => {
				return mockTemplate;
			},
			projectIds: ["empty"],
			projectType: "type",
			themes: ["ig"]
		};
		App.container.set(TEMPLATE_MANAGER, jasmine.createSpyObj("TemplateManager", {
			getFrameworkById: {},
			getProjectLibrary: mockProjLib
		}));

		await newCmd.handler({ name: projectName, framework: "jq", _: ["new"], $0: "new" });

		expect(Util.execSync).toHaveBeenCalledWith("git init", jasmine.any(Object));
		expect(Util.execSync).toHaveBeenCalledWith("git add .", jasmine.any(Object));
		expect(Util.execSync).toHaveBeenCalledWith("git commit -m \"Initial commit for project\"",
			jasmine.any(Object));
		expect(Util.log).toHaveBeenCalledWith(
			jasmine.stringMatching("Git Initialized and Project '" + projectName + "' Committed")
		);
	});

	it("Skip Git initialization with command option", async () => {
		const projectName = "projTitle";

		const mockTemplate = {
			generateConfig: jasmine.createSpy().and.returnValue({ test: "test" }),
			templatePaths: ["test"]
		};
		const mockProjLib = {
			getProject: () => {
				return mockTemplate;
			},
			projectIds: ["empty"],
			projectType: "type",
			themes: ["ig"]
		};
		App.container.set(TEMPLATE_MANAGER, jasmine.createSpyObj("TemplateManager", {
			getFrameworkById: {},
			getProjectLibrary: mockProjLib
		}));

		spyOn(Util, "gitInit");

		await newCmd.handler({ "name": projectName, "framework": "jq", "skip-git": true, _: ["new"], $0: "new" });

		expect(Util.gitInit).not.toHaveBeenCalled();
	});

	it("Skip Git initialization with configuration option", async () => {
		const projectName = "projTitle";

		const mockTemplate = {
			generateConfig: jasmine.createSpy().and.returnValue({ test: "test" }),
			templatePaths: ["test"]
		};
		const mockProjLib = {
			getProject: () => {
				return mockTemplate;
			},
			projectIds: ["empty"],
			projectType: "type",
			themes: ["ig"]
		};
		App.container.set(TEMPLATE_MANAGER, jasmine.createSpyObj("TemplateManager", {
			getFrameworkById: {},
			getProjectLibrary: mockProjLib
		}));

		const mockProjectConfig = { skipGit: true } as unknown as Config;
		spyOn(ProjectConfig, "getConfig").and.returnValue(mockProjectConfig);
		spyOn(Util, "gitInit");

		await newCmd.handler({ name: projectName, framework: "jq", _: ["new"], $0: "new" });

		expect(Util.gitInit).not.toHaveBeenCalled();
	});

	it("Skip package install with command option", async () => {
		const mockTemplate = {
			generateConfig: jasmine.createSpy().and.returnValue({ test: "test" }),
			templatePaths: ["test"]
		};
		const mockProjLib = {
			getProject: () => {
				return mockTemplate;
			},
			projectIds: ["empty"],
			projectType: "type",
			themes: ["ig"]
		};
		App.container.set(TEMPLATE_MANAGER, jasmine.createSpyObj("TemplateManager", {
			getFrameworkById: {},
			getProjectLibrary: mockProjLib
		}));

		spyOn(Util, "gitInit");

		await newCmd.handler({ name: "title", framework: "jq", skipInstall: true, _: ["new"], $0: "new" });

		expect(PackageManager.installPackages).not.toHaveBeenCalled();
	});

	describe("AI agents configuration", () => {
		let configureSpy: jasmine.Spy;

		beforeEach(() => {
			configureSpy = aiConfig.configure as jasmine.Spy;
		});

		function createProjectMocks() {
			const mockTemplate = {
				generateConfig: jasmine.createSpy().and.returnValue({ test: "test" }),
				templatePaths: ["test"]
			};
			const mockProjLib = {
				getProject: () => mockTemplate,
				projectIds: ["empty"],
				projectType: "type",
				themes: ["ig"]
			};
			App.container.set(TEMPLATE_MANAGER, jasmine.createSpyObj("TemplateManager", {
				getFrameworkById: {},
				getProjectLibrary: mockProjLib
			}));
			spyOn(Util, "gitInit");
		}

		it("calls configure with provided agents", async () => {
			createProjectMocks();

			await newCmd.handler({ name: "Test", framework: "jq", agents: ["claude", "cursor"], _: ["new"], $0: "new" });

			expect(configureSpy).toHaveBeenCalledWith("jq", jasmine.objectContaining({ agents: ["claude", "cursor"] }));
		});

		it("calls configure with undefined when --agents is not provided", async () => {
			createProjectMocks();

			await newCmd.handler({ name: "Test", framework: "jq", _: ["new"], $0: "new" });

			expect(configureSpy).toHaveBeenCalledWith("jq", jasmine.objectContaining({ agents: undefined }));
		});

		it("calls configure with single agent", async () => {
			createProjectMocks();

			await newCmd.handler({ name: "Test", framework: "jq", agents: ["generic"], _: ["new"], $0: "new" });

			expect(configureSpy).toHaveBeenCalledWith("jq", jasmine.objectContaining({ agents: ["generic"] }));
		});

		it("calls configure before package install", async () => {
			createProjectMocks();
			const callOrder: string[] = [];
			(PackageManager.installPackages as jasmine.Spy).and.callFake(() => {
				callOrder.push("install");
				return Promise.resolve();
			});
			configureSpy.and.callFake(() => {
				callOrder.push("configure");
				return Promise.resolve({ agents: [], assistants: [] });
			});

			await newCmd.handler({ name: "Test", framework: "jq", agents: ["claude"], _: ["new"], $0: "new" });

			expect(callOrder).toEqual(["configure", "install"]);
		});

		it("calls configure from within the project directory", async () => {
			createProjectMocks();
			let cwdDuringConfigure: string | undefined;
			const chdirSpy = process.chdir as jasmine.Spy;
			configureSpy.and.callFake(() => {
				// capture the chdir calls made before configure was invoked
				cwdDuringConfigure = chdirSpy.calls.mostRecent()?.args[0];
				return Promise.resolve({ agents: [], assistants: [] });
			});

			await newCmd.handler({ name: "MyProject", framework: "jq", agents: ["claude"], _: ["new"], $0: "new" });

			expect(cwdDuringConfigure).toBe("MyProject");
			// after configure, should chdir back
			const allChdirCalls = chdirSpy.calls.allArgs().map((a: string[]) => a[0]);
			const configureIdx = allChdirCalls.lastIndexOf("MyProject");
			expect(allChdirCalls[configureIdx + 1]).toBe("..");
		});

		it("calls configure even when skipInstall is true", async () => {
			createProjectMocks();

			await newCmd.handler({ name: "Test", framework: "jq", skipInstall: true, agents: ["claude"], _: ["new"], $0: "new" });

			expect(PackageManager.installPackages).not.toHaveBeenCalled();
			expect(configureSpy).toHaveBeenCalledWith("jq", jasmine.objectContaining({ agents: ["claude"] }));
		});

		it("copies skills after the package install, from within the project directory", async () => {
			createProjectMocks();
			const callOrder: string[] = [];
			const chdirSpy = process.chdir as jasmine.Spy;
			(PackageManager.installPackages as jasmine.Spy).and.callFake(() => {
				callOrder.push("install");
				return Promise.resolve();
			});
			configureSpy.and.callFake(() => {
				callOrder.push("configure");
				return Promise.resolve({ agents: ["claude"], assistants: [] });
			});
			const skillsSpy = spyOn(aiConfig, "configureSkills").and.callFake(() => {
				callOrder.push(`skills in ${chdirSpy.calls.mostRecent()?.args[0]}`);
			});

			await newCmd.handler({ name: "Test", framework: "react", agents: ["claude"], _: ["new"], $0: "new" });

			expect(callOrder).toEqual(["configure", "install", "skills in Test"]);
			expect(configureSpy).toHaveBeenCalledWith("react", jasmine.objectContaining({ skills: false }));
			expect(skillsSpy).toHaveBeenCalledOnceWith(["claude"], "react");
		});

		it("copies skills during configure when skipInstall is true", async () => {
			createProjectMocks();
			configureSpy.and.returnValue(Promise.resolve({ agents: ["claude"], assistants: [] }));
			const skillsSpy = spyOn(aiConfig, "configureSkills");

			await newCmd.handler({ name: "Test", framework: "react", skipInstall: true, agents: ["claude"], _: ["new"], $0: "new" });

			expect(configureSpy).toHaveBeenCalledWith("react", jasmine.objectContaining({ skills: true }));
			expect(skillsSpy).not.toHaveBeenCalled();
			expect(PackageManager.installPackages).not.toHaveBeenCalled();
		});

		it("does not copy skills after the install when no agents were selected", async () => {
			createProjectMocks();
			const skillsSpy = spyOn(aiConfig, "configureSkills");

			await newCmd.handler({ name: "Test", framework: "react", agents: ["none"], _: ["new"], $0: "new" });

			expect(PackageManager.installPackages).toHaveBeenCalled();
			expect(skillsSpy).not.toHaveBeenCalled();
		});

		it("does not call configure when project creation fails (bad name)", async () => {
			spyOn(Util, "error");
			spyOn(ProjectConfig, "getConfig").and.returnValue(null as unknown as Config);

			await newCmd.handler({ name: "1invalid", _: ["new"], $0: "new" });

			expect(configureSpy).not.toHaveBeenCalled();
		});
	});

	describe("scaffold project template path", () => {
		let scaffoldSpy: jasmine.Spy;
		let generateConfigSpy: jasmine.Spy;

		function createScaffoldMocks(scaffoldResult = true) {
			scaffoldSpy = jasmine.createSpy("scaffold").and.returnValue(Promise.resolve(scaffoldResult));
			generateConfigSpy = jasmine.createSpy("generateConfig").and.returnValue({});
			const mockTemplate = {
				framework: "blazor",
				projectType: "igb",
				scaffold: scaffoldSpy,
				generateConfig: generateConfigSpy,
				templatePaths: ["test"]
			};
			const mockProjLib = {
				getProject: () => mockTemplate,
				projectIds: ["empty"],
				projectType: "igb",
				themes: ["bootstrap", "material"]
			};
			App.container.set(TEMPLATE_MANAGER, jasmine.createSpyObj("TemplateManager", {
				getFrameworkById: { id: "blazor" },
				getProjectLibrary: mockProjLib
			}));
			spyOn(Util, "gitInit");
		}

		it("calls scaffold instead of the npm pipeline", async () => {
			createScaffoldMocks();

			await newCmd.handler({
				name: "my-blazor", framework: "blazor", theme: "material",
				hosting: "Auto", variant: "dark", _: ["new"], $0: "new"
			});

			expect(scaffoldSpy).toHaveBeenCalledWith({
				name: "my-blazor",
				theme: "material",
				skipInstall: false,
				skipGit: false,
				extraConfig: { Hosting: "Auto", Variant: "dark" }
			});
			expect(generateConfigSpy).not.toHaveBeenCalled();
			expect(Util.processTemplates).not.toHaveBeenCalled();
			expect(PackageManager.installPackages).not.toHaveBeenCalled();
		});

		it("omits unset hosting/variant from extraConfig and never passes a weather flag", async () => {
			createScaffoldMocks();

			await newCmd.handler({ name: "my-blazor", framework: "blazor", _: ["new"], $0: "new" });

			const options = scaffoldSpy.calls.mostRecent().args[0];
			expect(options.extraConfig).toEqual({});
			expect(JSON.stringify(options)).not.toContain("Weather");
		});

		it("runs configure and gitInit then prints dotnet next-steps on success", async () => {
			createScaffoldMocks();

			await newCmd.handler({ name: "my-blazor", framework: "blazor", _: ["new"], $0: "new" });

			expect(aiConfig.configure as jasmine.Spy).toHaveBeenCalledWith("blazor", { agents: undefined, assistants: undefined });
			expect(Util.gitInit).toHaveBeenCalled();
			expect(Util.log).toHaveBeenCalledWith("  dotnet run --project my-blazor");
		});

		it("skips gitInit and next-steps and exits with 1 when scaffold fails", async () => {
			createScaffoldMocks(false);

			try {
				await newCmd.handler({ name: "my-blazor", framework: "blazor", _: ["new"], $0: "new" });

				expect(process.exitCode).toBe(1);
			} finally {
				process.exitCode = undefined;
			}
			expect(aiConfig.configure as jasmine.Spy).not.toHaveBeenCalled();
			expect(Util.gitInit).not.toHaveBeenCalled();
			expect(Util.log).not.toHaveBeenCalledWith("  dotnet run --project my-blazor");
		});

		it("honors skip-install (→ SkipRestore) and skip-git", async () => {
			createScaffoldMocks();

			await newCmd.handler({
				name: "my-blazor", framework: "blazor",
				skipInstall: true, "skip-git": true, _: ["new"], $0: "new"
			});

			const options = scaffoldSpy.calls.mostRecent().args[0];
			expect(options.skipInstall).toBeTrue();
			expect(Util.gitInit).not.toHaveBeenCalled();
		});
	});
});
