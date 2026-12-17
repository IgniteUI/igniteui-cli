import { App, Config, GoogleAnalytics, PackageManager, ProjectConfig, TEMPLATE_MANAGER, Util } from "@igniteui/cli-core";
import * as fs from "fs";
const os = require("os"); // the module itself: a namespace import cannot be spied on
import * as path from "path";
import { default as addCmd } from "../../packages/cli/lib/commands/add";
import { default as aiConfigCmd } from "../../packages/cli/lib/commands/ai-config";
import { default as buildCmd } from "../../packages/cli/lib/commands/build";
import { default as listCmd } from "../../packages/cli/lib/commands/list";
import { default as startCmd } from "../../packages/cli/lib/commands/start";
import { default as upgradeCmd } from "../../packages/cli/lib/commands/upgrade";

describe("Unit - commands in a project of the custom framework", () => {
	const options = { stdio: "inherit", killSignal: "SIGINT" };
	let originalCwd: string;
	let tempRoot: string;
	let config: Config;

	const scripts = (value: { [name: string]: string }) =>
		fs.writeFileSync("package.json", JSON.stringify({ name: "p", scripts: value }));

	beforeEach(() => {
		originalCwd = process.cwd();
		tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "igniteui-custom-"));
		process.chdir(tempRoot);
		config = { project: { framework: "custom", projectType: "vue-ts", components: [] } } as unknown as Config;

		// the registries of the developer's own global configuration are not part of the specs
		spyOn(os, "homedir").and.returnValue(path.join(tempRoot, "home"));
		spyOn(GoogleAnalytics, "post");
		spyOn(Util, "log");
		spyOn(Util, "error");
		spyOn(Util, "execSync");
		spyOn(ProjectConfig, "hasLocalConfig").and.returnValue(true);
		spyOn(ProjectConfig, "getConfig").and.callFake(() => config);
		spyOn(PackageManager, "ensureIgniteUISource").and.returnValue(Promise.resolve());
		spyOn(PackageManager, "installPackages").and.returnValue(Promise.resolve(true));
		App.container.set(TEMPLATE_MANAGER, jasmine.createSpyObj("TemplateManager", {
			getFrameworkById: { id: "custom", projectLibraries: [] },
			getProjectLibrary: {}
		}));
	});

	afterEach(() => {
		process.chdir(originalCwd);
		process.exitCode = 0;
		fs.rmSync(tempRoot, { recursive: true, force: true });
	});

	it("start runs the dev script, and start when there is no dev", async () => {
		scripts({ dev: "vite", start: "node server.js" });
		await startCmd.start({ _: ["start"], $0: "start" });
		expect(Util.execSync).toHaveBeenCalledWith("npm run dev", options as any);

		scripts({ start: "node server.js" });
		await startCmd.start({ _: ["start"], $0: "start" });
		expect(Util.execSync).toHaveBeenCalledWith("npm start", options as any);
		expect(Util.error).not.toHaveBeenCalled();
	});

	it("start passes a port only when it is asked for", async () => {
		scripts({ dev: "vite" });
		config.project.defaultPort = 4200;
		await startCmd.start({ _: ["start"], $0: "start" });
		expect(Util.execSync).toHaveBeenCalledWith("npm run dev", options as any);

		await startCmd.start({ port: 5000, _: ["start"], $0: "start" });
		expect(Util.execSync).toHaveBeenCalledWith("npm run dev -- --port=5000", options as any);
	});

	it("start fails when the project has neither script", async () => {
		scripts({ build: "vite build" });
		await startCmd.start({ _: ["start"], $0: "start" });
		expect(Util.execSync).not.toHaveBeenCalled();
		expect(Util.error).toHaveBeenCalledWith(`The project's package.json has no "dev" or "start" script to run.`, "red");
		expect(process.exitCode).toBe(1);
	});

	it("build runs the build script and needs no theme", async () => {
		scripts({ build: "vite build" });
		await buildCmd.handler({ _: ["build"], $0: "build" });
		expect(Util.execSync).toHaveBeenCalledWith("npm run build", { stdio: "inherit" });
		expect(Util.error).not.toHaveBeenCalled();
	});

	it("reads a package.json that starts with a byte order mark", async () => {
		fs.writeFileSync("package.json", "\uFEFF" + JSON.stringify({ name: "p", scripts: { build: "vite build" } }));
		await buildCmd.handler({ _: ["build"], $0: "build" });
		expect(Util.execSync).toHaveBeenCalledWith("npm run build", { stdio: "inherit" });
	});

	it("build stops when the packages could not be installed", async () => {
		scripts({ build: "vite build" });
		(PackageManager.installPackages as jasmine.Spy).and.resolveTo(false);
		await buildCmd.handler({ _: ["build"], $0: "build" });
		expect(Util.execSync).not.toHaveBeenCalled();
		expect(process.exitCode).toBe(1);
	});

	it("build fails when the project has no build script", async () => {
		scripts({ dev: "vite" });
		await buildCmd.handler({ _: ["build"], $0: "build" });
		expect(Util.execSync).not.toHaveBeenCalled();
		expect(Util.error).toHaveBeenCalledWith(`The project's package.json has no "build" script to run.`, "red");
		expect(process.exitCode).toBe(1);
	});

	it("does not send the project type to analytics", async () => {
		scripts({ dev: "vite", build: "vite build" });
		await startCmd.start({ _: ["start"], $0: "start" });
		await buildCmd.handler({ _: ["build"], $0: "build" });
		const sent = JSON.stringify((GoogleAnalytics.post as jasmine.Spy).calls.allArgs());
		expect(sent).toContain("custom");
		expect(sent).not.toContain("vue-ts");
	});

	it("upgrade-packages and ai-config say they do not apply", async () => {
		await upgradeCmd.handler({ _: ["upgrade"], $0: "upgrade" });
		expect(Util.log).toHaveBeenCalledWith(jasmine.stringMatching(/does not apply/));

		spyOn(ProjectConfig, "localConfig").and.callFake(() => config);
		await aiConfigCmd.handler({ _: ["ai-config"], $0: "ig" });
		expect(Util.log).toHaveBeenCalledWith(jasmine.stringMatching(/nothing to configure for this project/));
		expect(Util.execSync).not.toHaveBeenCalled();
		expect(fs.readdirSync(tempRoot)).toEqual([]);
	});

	it("list leaves the project templates of a registry out", async () => {
		config.registries = { "@acme": "https://templates.example/r/{name}.json" };
		spyOn(ProjectConfig, "localConfig").and.callFake(() => config);
		spyOn(ProjectConfig, "globalConfig").and.returnValue({} as Config);
		const entry = { framework: "custom", projectType: config.project.projectType, version: "1.0.0" };
		spyOn(globalThis, "fetch").and.callFake(async () => new Response(JSON.stringify({
			items: [{ ...entry, id: "starter", type: "project" }, { ...entry, id: "data-table" }]
		})));

		await listCmd.handler({ _: ["list"], $0: "list" });

		const output = (Util.log as jasmine.Spy).calls.allArgs().join("\n");
		expect(output).toContain("@acme/data-table");
		expect(output).not.toContain("starter");
		expect(output).not.toContain("Project templates");
	});

	it("list and add without arguments point to registries when none is configured", async () => {
		spyOn(ProjectConfig, "localConfig").and.callFake(() => config);
		spyOn(ProjectConfig, "globalConfig").and.returnValue({} as Config);
		await listCmd.handler({ _: ["list"], $0: "list" });
		expect(Util.log).toHaveBeenCalledWith(jasmine.stringMatching(/none is configured.*ig registry add/));

		(Util.log as jasmine.Spy).calls.reset();
		await addCmd.handler({ _: ["add"], $0: "add" });
		expect(Util.log).toHaveBeenCalledTimes(1);
		expect(Util.log).toHaveBeenCalledWith(jasmine.stringMatching(/none is configured/));
	});
});
