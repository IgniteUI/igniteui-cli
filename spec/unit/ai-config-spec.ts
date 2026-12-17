import * as path from "path";
import { App, Config, FS_TOKEN, FsFileSystem, GoogleAnalytics, IFileSystem, InquirerWrapper, ProjectConfig, TEMPLATE_MANAGER, Util } from "@igniteui/cli-core";
import * as coreDetect from "../../packages/core/util/detect-framework";
import { configureMCP, configureSkills, configureInstructions } from "../../packages/cli/lib/commands/ai-config";
import * as aiConfig  from "../../packages/cli/lib/commands/ai-config";
import { addMcpServers, InvalidMcpConfigError } from "../../packages/core/util/mcp-config";
import { applyExclusiveToggle, exclusiveCheckbox, exclusiveCheckboxTesting } from "../../packages/core/prompt/ExclusiveCheckbox";
import { InquirerWrapper as LocalInquirerWrapper, inquirerWrapperTesting } from "../../packages/core/prompt/InquirerWrapper";
import { Separator } from "@inquirer/prompts";
import { PassThrough, Writable } from "stream";

const IGNITEUI_SERVER_KEY = "igniteui-cli";
const IGNITEUI_THEMING_SERVER_KEY = "igniteui-theming";
const igniteuiServer = { command: "npx", args: ["-y", "@igniteui/mcp-server"] };
const igniteuiCliServer = { command: "npx", args: ["-y", "igniteui-cli", "mcp"] };
const igniteuiThemingServer = { command: "npx", args: ["-y", "igniteui-theming", "igniteui-theming-mcp"] };

function createMockFs(existingContent?: string): IFileSystem {
	return {
		fileExists: jasmine.createSpy("fileExists"),
		readFile: existingContent
			? jasmine.createSpy("readFile").and.returnValue(existingContent)
			: jasmine.createSpy("readFile").and.throwError("ENOENT"),
		writeFile: jasmine.createSpy("writeFile"),
		directoryExists: jasmine.createSpy("directoryExists"),
		glob: jasmine.createSpy("glob").and.returnValue([])
	};
}

function createProjectMockFs(packageJson: object, existingContent?: string): IFileSystem {
	const mockFs = createMockFs(existingContent);
	(mockFs.fileExists as jasmine.Spy).and.callFake((p: string) => p === "./package.json");
	(mockFs.readFile as jasmine.Spy).and.callFake((p: string) => {
		if (p === "./package.json") {
			return JSON.stringify(packageJson);
		}
		if (existingContent) {
			return existingContent;
		}
		throw new Error("ENOENT");
	});
	return mockFs;
}

describe("Unit - ai-config command", () => {
	const configPath = path.join(process.cwd(), ".vscode", "mcp.json");

	beforeAll(() => {
		spyOn(GoogleAnalytics, "post");
	});

	beforeEach(() => {
		spyOn(Util, "log");
		spyOn(Util, "greenCheck").and.returnValue("✓");
	});

	function writtenConfig(mockFs: IFileSystem): Record<string, unknown> {
		const content = (mockFs.writeFile as jasmine.Spy).calls.mostRecent().args[1] as string;
		return JSON.parse(content);
	}

	describe("configureMCP", () => {
		it("creates .cursor/mcp.json with both servers when file does not exist", () => {
			const mockFs = createMockFs();
			App.container.set(FS_TOKEN, mockFs);

			configureMCP(["cursor"]);

			expect(mockFs.writeFile).toHaveBeenCalled();
			const config = writtenConfig(mockFs);
			expect((config.mcpServers as any)[IGNITEUI_SERVER_KEY]).toEqual(igniteuiServer);
			expect((config.mcpServers as any)[IGNITEUI_THEMING_SERVER_KEY]).toEqual(igniteuiThemingServer);
		});

		it("creates .mcp.json with stdio entries under mcpServers for the generic assistant", () => {
			const mockFs = createMockFs();
			App.container.set(FS_TOKEN, mockFs);

			configureMCP(["generic"]);

			expect(mockFs.writeFile).toHaveBeenCalledWith(".mcp.json", jasmine.any(String));
			const config = writtenConfig(mockFs);
			expect((config.mcpServers as any)[IGNITEUI_SERVER_KEY]).toEqual({ type: "stdio", ...igniteuiServer });
			expect((config.mcpServers as any)[IGNITEUI_THEMING_SERVER_KEY]).toEqual({ type: "stdio", ...igniteuiThemingServer });
			expect(config.servers).toBeUndefined();
		});

		it("adds the stdio type to Ignite UI entries of an existing .mcp.json and leaves other servers as they are", () => {
			const thirdPartyServer = { command: "node", args: ["server.js"] };
			const mockFs = createMockFs(JSON.stringify({
				mcpServers: {
					"other-server": thirdPartyServer,
					[IGNITEUI_SERVER_KEY]: igniteuiServer,
					[IGNITEUI_THEMING_SERVER_KEY]: igniteuiThemingServer
				}
			}, null, 2));
			App.container.set(FS_TOKEN, mockFs);

			expect(addMcpServers("generic")).toBe(true);

			const config = writtenConfig(mockFs);
			expect((config.mcpServers as any)["other-server"]).toEqual(thirdPartyServer);
			expect((config.mcpServers as any)[IGNITEUI_SERVER_KEY]).toEqual({ ...igniteuiServer, type: "stdio" });
			expect((config.mcpServers as any)[IGNITEUI_THEMING_SERVER_KEY]).toEqual({ ...igniteuiThemingServer, type: "stdio" });
		});

		for (const [description, content] of [
			["whitespace only", " \n\n"],
			["comments only", "// todo\n/* nothing yet */\n"],
			["null", "null\n"]
		]) {
			it(`writes a new config when the existing file holds ${description}`, () => {
				const mockFs = createMockFs(content);
				App.container.set(FS_TOKEN, mockFs);

				const result = addMcpServers("generic");

				expect(result).toBe(true);
				expect(mockFs.writeFile).toHaveBeenCalledWith(".mcp.json", jasmine.any(String));
				const config = writtenConfig(mockFs);
				expect((config.mcpServers as any)[IGNITEUI_SERVER_KEY]).toEqual({ type: "stdio", ...igniteuiServer });
				expect((config.mcpServers as any)[IGNITEUI_THEMING_SERVER_KEY]).toEqual({ type: "stdio", ...igniteuiThemingServer });
			});

			it(`writes a new mcpServers config when the existing file holds ${description}`, () => {
				const mockFs = createMockFs(content);
				App.container.set(FS_TOKEN, mockFs);

				const result = addMcpServers("cursor");

				expect(result).toBe(true);
				expect(mockFs.writeFile).toHaveBeenCalledWith(".cursor/mcp.json", jasmine.any(String));
				const config = writtenConfig(mockFs);
				expect((config.mcpServers as any)[IGNITEUI_SERVER_KEY]).toEqual(igniteuiServer);
				expect((config.mcpServers as any)[IGNITEUI_THEMING_SERVER_KEY]).toEqual(igniteuiThemingServer);
			});
		}

		for (const [description, content] of [
			["a truncated object", "{ \"mcpServers\": {"],
			["a missing comma", "{ \"mcpServers\": { \"a\": {} \"b\": {} } }"],
			["punctuation only", "}"],
			["a stray comma", ","],
			["an array server entry", "{ \"mcpServers\": [] }"],
			["a string server entry", "{ \"mcpServers\": \"x\" }"],
			["a null server entry", "{ \"mcpServers\": null }"],
			["an array root", "[]"],
			["a number root", "42"]
		]) {
			it(`throws and does not write when the existing file holds ${description}`, () => {
				const mockFs = createMockFs(content);
				App.container.set(FS_TOKEN, mockFs);

				expect(() => addMcpServers("generic")).toThrowError(InvalidMcpConfigError, /\.mcp\.json/);
				expect(mockFs.writeFile).not.toHaveBeenCalled();
			});
		}

		it("updates a file that starts with a UTF-8 BOM and keeps the BOM and the existing servers", () => {
			const other = { command: "x", args: [] };
			const mockFs = createMockFs("\uFEFF{ \"mcpServers\": { \"other\": { \"command\": \"x\", \"args\": [] } } }");
			App.container.set(FS_TOKEN, mockFs);

			expect(addMcpServers("generic")).toBe(true);

			const written = (mockFs.writeFile as jasmine.Spy).calls.mostRecent().args[1] as string;
			expect(written.startsWith("\uFEFF")).toBe(true);
			const config = JSON.parse(written.slice(1));
			expect(config.mcpServers.other).toEqual(other);
			expect(config.mcpServers[IGNITEUI_SERVER_KEY]).toEqual({ type: "stdio", ...igniteuiServer });
			expect(config.mcpServers[IGNITEUI_THEMING_SERVER_KEY]).toEqual({ type: "stdio", ...igniteuiThemingServer });
		});

		it("still updates a file with comments and trailing commas", () => {
			const mockFs = createMockFs("{\n// mine\n\"mcpServers\": { \"other\": { \"command\": \"x\", \"args\": [], }, },\n}");
			App.container.set(FS_TOKEN, mockFs);

			expect(addMcpServers("generic")).toBe(true);
			expect(mockFs.writeFile).toHaveBeenCalled();
		});

		it("configureMCP warns about an invalid file and still configures the other assistants", () => {
			spyOn(Util, "warn");
			const mockFs = createMockFs();
			(mockFs.readFile as jasmine.Spy).and.callFake((p: string) => {
				if (p === ".mcp.json") {
					return "{ \"mcpServers\": {";
				}
				throw new Error("ENOENT");
			});
			App.container.set(FS_TOKEN, mockFs);

			configureMCP(["generic", "cursor"]);

			expect(Util.warn).toHaveBeenCalledWith(jasmine.stringContaining(".mcp.json"), "yellow");
			expect(mockFs.writeFile).toHaveBeenCalledTimes(1);
			expect(mockFs.writeFile).toHaveBeenCalledWith(".cursor/mcp.json", jasmine.any(String));
		});

		it("writes Antigravity's .agents/mcp_config.json and Gemini CLI's .gemini/settings.json under mcpServers, without a type", () => {
			const mockFs = createMockFs();
			App.container.set(FS_TOKEN, mockFs);

			expect(configureMCP(["antigravity"])).toEqual(["antigravity"]);

			const expected = JSON.stringify({
				mcpServers: { [IGNITEUI_SERVER_KEY]: igniteuiServer, [IGNITEUI_THEMING_SERVER_KEY]: igniteuiThemingServer }
			}, null, 2) + "\n";
			expect((mockFs.writeFile as jasmine.Spy).calls.allArgs())
				.toEqual([[".agents/mcp_config.json", expected], [".gemini/settings.json", expected]]);
			expect(Util.log).toHaveBeenCalledWith("✓ MCP servers configured in .agents/mcp_config.json");
			expect(Util.log).toHaveBeenCalledWith("✓ MCP servers configured in .gemini/settings.json");
		});

		it("writes what antigravity writes for the gemini alias, with a note", () => {
			const mockFs = createMockFs();
			App.container.set(FS_TOKEN, mockFs);

			expect(configureMCP(["gemini"])).toEqual(["antigravity"]);

			expect((mockFs.writeFile as jasmine.Spy).calls.allArgs().map(args => args[0]))
				.toEqual([".agents/mcp_config.json", ".gemini/settings.json"]);
			expect(Util.log).toHaveBeenCalledWith("Google moves Gemini CLI users to Antigravity, so the gemini assistant now " +
				"configures Antigravity: it writes .agents/mcp_config.json as well as .gemini/settings.json.");
		});

		it("keeps the other servers of an existing .agents/mcp_config.json", () => {
			const mockFs = createMockFs();
			const other = { command: "node", args: ["server.js"] };
			(mockFs.readFile as jasmine.Spy).and.callFake((p: string) => {
				if (p === ".agents/mcp_config.json") {
					return JSON.stringify({ mcpServers: { other } });
				}
				throw new Error("ENOENT");
			});
			App.container.set(FS_TOKEN, mockFs);

			configureMCP(["antigravity"]);

			const [file, content] = (mockFs.writeFile as jasmine.Spy).calls.first().args;
			expect(file).toBe(".agents/mcp_config.json");
			expect(JSON.parse(content)).toEqual({
				mcpServers: { other, [IGNITEUI_SERVER_KEY]: igniteuiServer, [IGNITEUI_THEMING_SERVER_KEY]: igniteuiThemingServer }
			});
		});

		it("keeps the other settings of an existing .gemini/settings.json", () => {
			const mockFs = createMockFs();
			(mockFs.readFile as jasmine.Spy).and.callFake((p: string) => {
				if (p === ".gemini/settings.json") {
					return JSON.stringify({ theme: "dark" });
				}
				throw new Error("ENOENT");
			});
			App.container.set(FS_TOKEN, mockFs);

			configureMCP(["antigravity"]);

			expect((mockFs.writeFile as jasmine.Spy).calls.mostRecent().args[0]).toBe(".gemini/settings.json");
			expect(writtenConfig(mockFs)).toEqual({
				theme: "dark",
				mcpServers: { [IGNITEUI_SERVER_KEY]: igniteuiServer, [IGNITEUI_THEMING_SERVER_KEY]: igniteuiThemingServer }
			});
		});

		it("writes each file once when antigravity and gemini are passed", () => {
			const mockFs = createMockFs();
			App.container.set(FS_TOKEN, mockFs);

			expect(configureMCP(["antigravity", "gemini"])).toEqual(["antigravity"]);

			expect((mockFs.writeFile as jasmine.Spy).calls.allArgs().map(args => args[0]))
				.toEqual([".agents/mcp_config.json", ".gemini/settings.json"]);
		});

		it("still writes .agents/mcp_config.json when .gemini/settings.json is invalid, and warns about it", () => {
			spyOn(Util, "warn");
			const mockFs = createMockFs();
			(mockFs.readFile as jasmine.Spy).and.callFake((p: string) => {
				if (p === ".gemini/settings.json") {
					return "{ \"mcpServers\": {";
				}
				throw new Error("ENOENT");
			});
			App.container.set(FS_TOKEN, mockFs);

			expect(configureMCP(["antigravity"])).toEqual(["antigravity"]);

			expect(Util.warn).toHaveBeenCalledWith(jasmine.stringContaining(".gemini/settings.json"), "yellow");
			expect(mockFs.writeFile).toHaveBeenCalledOnceWith(".agents/mcp_config.json", jasmine.any(String));
		});

		for (const assistant of ["antigravity", "gemini"] as const) {
			it(`addMcpServers writes both files for ${assistant}`, () => {
				const mockFs = createMockFs();
				App.container.set(FS_TOKEN, mockFs);

				expect(addMcpServers(assistant)).toBe(true);

				expect((mockFs.writeFile as jasmine.Spy).calls.allArgs().map(args => args[0]))
					.toEqual([".agents/mcp_config.json", ".gemini/settings.json"]);
			});
		}

		it("addMcpServers writes .agents/mcp_config.json before throwing for an invalid .gemini/settings.json", () => {
			const mockFs = createMockFs();
			(mockFs.readFile as jasmine.Spy).and.callFake((p: string) => {
				if (p === ".gemini/settings.json") {
					return "[]";
				}
				throw new Error("ENOENT");
			});
			App.container.set(FS_TOKEN, mockFs);

			expect(() => addMcpServers("antigravity")).toThrowError(InvalidMcpConfigError, /\.gemini\/settings\.json/);
			expect(mockFs.writeFile).toHaveBeenCalledOnceWith(".agents/mcp_config.json", jasmine.any(String));
		});

		it("writes .mcp.json for the vscode alias that callers built against earlier versions pass", () => {
			const mockFs = createMockFs();
			App.container.set(FS_TOKEN, mockFs);

			expect(addMcpServers("vscode")).toBe(true);

			expect((mockFs.writeFile as jasmine.Spy).calls.allArgs().map(args => args[0])).toEqual([".mcp.json"]);
			expect((writtenConfig(mockFs).mcpServers as any)[IGNITEUI_SERVER_KEY]).toEqual({ type: "stdio", ...igniteuiServer });
		});

		it("adds the stdio type to additional servers written to .mcp.json", () => {
			const mockFs = createMockFs();
			App.container.set(FS_TOKEN, mockFs);

			addMcpServers("generic", { "angular-cli": { command: "npx", args: ["-y", "@angular/cli", "mcp"] } });

			const config = writtenConfig(mockFs);
			expect((config.mcpServers as any)["angular-cli"]).toEqual({ type: "stdio", command: "npx", args: ["-y", "@angular/cli", "mcp"] });
		});

		it("adds both servers when file exists but servers object is empty", () => {
			const mockFs = createMockFs(JSON.stringify({ mcpServers: {} }));
			App.container.set(FS_TOKEN, mockFs);

			configureMCP(["cursor"]);

			expect(mockFs.writeFile).toHaveBeenCalled();
			const config = writtenConfig(mockFs);
			expect((config.mcpServers as any)[IGNITEUI_SERVER_KEY]).toEqual(igniteuiServer);
			expect((config.mcpServers as any)[IGNITEUI_THEMING_SERVER_KEY]).toEqual(igniteuiThemingServer);
		});

		it("adds missing igniteui-theming server when only igniteui-cli is present", () => {
			const mockFs = createMockFs(JSON.stringify({
				mcpServers: { [IGNITEUI_SERVER_KEY]: igniteuiServer }
			}));
			App.container.set(FS_TOKEN, mockFs);

			configureMCP(["cursor"]);

			expect(mockFs.writeFile).toHaveBeenCalled();
			const config = writtenConfig(mockFs);
			expect((config.mcpServers as any)[IGNITEUI_SERVER_KEY]).toEqual(igniteuiServer);
			expect((config.mcpServers as any)[IGNITEUI_THEMING_SERVER_KEY]).toEqual(igniteuiThemingServer);
		});

		it("adds missing igniteui-cli server when only igniteui-theming is present", () => {
			const mockFs = createMockFs(JSON.stringify({
				mcpServers: { [IGNITEUI_THEMING_SERVER_KEY]: igniteuiThemingServer }
			}));
			App.container.set(FS_TOKEN, mockFs);

			configureMCP(["cursor"]);

			expect(mockFs.writeFile).toHaveBeenCalled();
			const config = writtenConfig(mockFs);
			expect((config.mcpServers as any)[IGNITEUI_SERVER_KEY]).toEqual(igniteuiServer);
			expect((config.mcpServers as any)[IGNITEUI_THEMING_SERVER_KEY]).toEqual(igniteuiThemingServer);
		});

		it("is a no-op when both servers are already configured", () => {
			const mockFs = createMockFs(JSON.stringify({
				mcpServers: {
					[IGNITEUI_SERVER_KEY]: igniteuiServer,
					[IGNITEUI_THEMING_SERVER_KEY]: igniteuiThemingServer
				}
			}, null, 2));
			App.container.set(FS_TOKEN, mockFs);

			const result = addMcpServers("cursor");

			expect(result).toBe(false);
			expect(mockFs.writeFile).not.toHaveBeenCalled();
		});

		it("updates config when server configuration is outdated", () => {
			const mockFs = createMockFs(JSON.stringify({
				mcpServers: {
					[IGNITEUI_SERVER_KEY]: { command: "npx", args: ["-y", "igniteui-cli", "old-command"] },
					[IGNITEUI_THEMING_SERVER_KEY]: igniteuiThemingServer
				}
			}, null, 2));
			App.container.set(FS_TOKEN, mockFs);

			const result = addMcpServers("cursor");

			expect(result).toBe(true);
			expect(mockFs.writeFile).toHaveBeenCalled();
			const config = writtenConfig(mockFs);
			expect((config.mcpServers as any)[IGNITEUI_SERVER_KEY]).toEqual(igniteuiServer);
			expect((config.mcpServers as any)[IGNITEUI_THEMING_SERVER_KEY]).toEqual(igniteuiThemingServer);
		});

		it("preserves existing third-party servers when adding igniteui servers", () => {
			const thirdPartyServer = { command: "node", args: ["server.js"] };
			const mockFs = createMockFs(JSON.stringify({
				mcpServers: { "other-server": thirdPartyServer }
			}));
			App.container.set(FS_TOKEN, mockFs);

			configureMCP(["cursor"]);

			expect(mockFs.writeFile).toHaveBeenCalled();
			const config = writtenConfig(mockFs);
			expect((config.mcpServers as any)["other-server"]).toEqual(thirdPartyServer);
			expect((config.mcpServers as any)[IGNITEUI_SERVER_KEY]).toEqual(igniteuiServer);
			expect((config.mcpServers as any)[IGNITEUI_THEMING_SERVER_KEY]).toEqual(igniteuiThemingServer);
		});

		it("starts the server through the project's CLI when package.json lists igniteui-cli in devDependencies", () => {
			const mockFs = createProjectMockFs({ devDependencies: { "igniteui-cli": "~15.8.2" } });
			App.container.set(FS_TOKEN, mockFs);

			configureMCP(["cursor"]);

			const config = writtenConfig(mockFs);
			expect((config.mcpServers as any)[IGNITEUI_SERVER_KEY]).toEqual(igniteuiCliServer);
			expect((config.mcpServers as any)[IGNITEUI_THEMING_SERVER_KEY]).toEqual(igniteuiThemingServer);
		});

		it("starts the server through the project's CLI when package.json lists igniteui-cli in dependencies", () => {
			const mockFs = createProjectMockFs({ dependencies: { "igniteui-cli": "~15.8.2" } });
			App.container.set(FS_TOKEN, mockFs);

			configureMCP(["cursor"]);

			const config = writtenConfig(mockFs);
			expect((config.mcpServers as any)[IGNITEUI_SERVER_KEY]).toEqual(igniteuiCliServer);
		});

		it("starts the server package when package.json does not list igniteui-cli", () => {
			const mockFs = createProjectMockFs({ devDependencies: { "typescript": "~5.9.0" } });
			App.container.set(FS_TOKEN, mockFs);

			configureMCP(["cursor"]);

			const config = writtenConfig(mockFs);
			expect((config.mcpServers as any)[IGNITEUI_SERVER_KEY]).toEqual(igniteuiServer);
		});

		it("starts the server package when package.json cannot be parsed", () => {
			const mockFs = createMockFs();
			(mockFs.fileExists as jasmine.Spy).and.callFake((p: string) => p === "./package.json");
			(mockFs.readFile as jasmine.Spy).and.callFake((p: string) => {
				if (p === "./package.json") {
					return "{ not json";
				}
				throw new Error("ENOENT");
			});
			App.container.set(FS_TOKEN, mockFs);

			configureMCP(["cursor"]);

			const config = writtenConfig(mockFs);
			expect((config.mcpServers as any)[IGNITEUI_SERVER_KEY]).toEqual(igniteuiServer);
		});

		it("replaces the igniteui-cli mcp entry of earlier versions when the project does not list igniteui-cli", () => {
			const mockFs = createMockFs(JSON.stringify({
				mcpServers: {
					[IGNITEUI_SERVER_KEY]: igniteuiCliServer,
					[IGNITEUI_THEMING_SERVER_KEY]: igniteuiThemingServer
				}
			}, null, 2));
			App.container.set(FS_TOKEN, mockFs);

			const result = addMcpServers("cursor");

			expect(result).toBe(true);
			const config = writtenConfig(mockFs);
			expect(Object.keys(config.mcpServers as object)).toEqual([IGNITEUI_SERVER_KEY, IGNITEUI_THEMING_SERVER_KEY]);
			expect((config.mcpServers as any)[IGNITEUI_SERVER_KEY]).toEqual(igniteuiServer);
		});

		it("keeps user-added fields of an existing entry when updating it", () => {
			const env = { IGNITEUI_MCP_DOCS_BACKEND_URL: "https://example.com" };
			const mockFs = createMockFs(JSON.stringify({
				mcpServers: {
					[IGNITEUI_SERVER_KEY]: { type: "stdio", ...igniteuiCliServer, env },
					[IGNITEUI_THEMING_SERVER_KEY]: igniteuiThemingServer
				}
			}, null, 2));
			App.container.set(FS_TOKEN, mockFs);

			addMcpServers("cursor");

			const config = writtenConfig(mockFs);
			expect((config.mcpServers as any)[IGNITEUI_SERVER_KEY]).toEqual({ type: "stdio", ...igniteuiServer, env });
		});

		it("does not rewrite a configured file whose formatting differs from the CLI's", () => {
			const mockFs = createMockFs(JSON.stringify({
				mcpServers: {
					[IGNITEUI_SERVER_KEY]: igniteuiServer,
					[IGNITEUI_THEMING_SERVER_KEY]: igniteuiThemingServer
				}
			}));
			App.container.set(FS_TOKEN, mockFs);

			const result = addMcpServers("cursor");

			expect(result).toBe(false);
			expect(mockFs.writeFile).not.toHaveBeenCalled();
		});
	});

	describe("exclusive checkbox behavior", () => {
		async function runExclusivePrompt(keys: string[], config: any) {
			const input = new PassThrough();
			let rendered = "";
			const output = new Writable({
				write(chunk, _encoding, callback) {
					rendered += chunk.toString();
					callback();
				}
			});

			const promise = exclusiveCheckbox(config, { input, output, clearPromptOnDone: true } as any);
			for (const key of keys) {
				input.write(key);
			}

			const result = await promise;
			return { result, rendered };
		}

		it("clears other selections when None is selected", () => {
			const items = [
				{ value: "none", name: "None", checked: false, disabled: false },
				{ value: "generic", name: "Generic", checked: true, disabled: false },
				{ value: "claude", name: "Claude", checked: true, disabled: false }
			];

			const result = applyExclusiveToggle(items, 0, ["none"]);

			expect(result[0]).toEqual(jasmine.objectContaining({ checked: true }));
			expect(result[1]).toEqual(jasmine.objectContaining({ checked: false }));
			expect(result[2]).toEqual(jasmine.objectContaining({ checked: false }));
		});

		it("clears None when another selection is made", () => {
			const items = [
				{ value: "none", name: "None", checked: true, disabled: false },
				{ value: "generic", name: "Generic", checked: false, disabled: false }
			];

			const result = applyExclusiveToggle(items, 1, ["none"]);

			expect(result[0]).toEqual(jasmine.objectContaining({ checked: false }));
			expect(result[1]).toEqual(jasmine.objectContaining({ checked: true }));
		});

		it("returns the same array when toggling a disabled option", () => {
			const items = [
				{ value: "none", name: "None", checked: false, disabled: true },
				{ value: "generic", name: "Generic", checked: true, disabled: false }
			];

			const result = applyExclusiveToggle(items, 0, ["none"]);

			expect(result).toBe(items);
			expect(result[1]).toEqual(jasmine.objectContaining({ checked: true }));
		});

		it("preserves separators while clearing others for exclusive selection", () => {
			const separator = new Separator("---");
			const items = [
				{ value: "none", name: "None", checked: false, disabled: false },
				separator,
				{ value: "generic", name: "Generic", checked: true, disabled: false }
			];

			const result = applyExclusiveToggle(items, 0, ["none"]);

			expect(result[0]).toEqual(jasmine.objectContaining({ checked: true }));
			expect(result[1]).toBe(separator);
			expect(result[2]).toEqual(jasmine.objectContaining({ checked: false }));
		});

		it("does not clear others when turning an exclusive option off", () => {
			const items = [
				{ value: "none", name: "None", checked: true, disabled: false },
				{ value: "generic", name: "Generic", checked: true, disabled: false }
			];

			const result = applyExclusiveToggle(items, 0, ["none"]);

			expect(result[0]).toEqual(jasmine.objectContaining({ checked: false }));
			expect(result[1]).toEqual(jasmine.objectContaining({ checked: true }));
		});

		it("rejects selecting another option when a disabled exclusive option is checked", () => {
			const items = [
				{ value: "none", name: "None", checked: true, disabled: true },
				{ value: "generic", name: "Generic", checked: false, disabled: false }
			];

			const result = applyExclusiveToggle(items, 1, ["none"]);

			expect(result).toBe(items);
			expect(result[0]).toEqual(jasmine.objectContaining({ checked: true }));
			expect(result[1]).toEqual(jasmine.objectContaining({ checked: false }));
		});

		it("rejects selecting an exclusive option when a disabled non-exclusive option is already checked", () => {
			const items = [
				{ value: "generic", name: "Generic", checked: true, disabled: true },
				{ value: "none", name: "None", checked: false, disabled: false }
			];

			const result = applyExclusiveToggle(items, 1, ["none"]);

			expect(result).toBe(items);
			expect(result[0]).toEqual(jasmine.objectContaining({ checked: true }));
			expect(result[1]).toEqual(jasmine.objectContaining({ checked: false }));
		});

		it("allows toggling a disabled-checked item off without conflict", () => {
			const items = [
				{ value: "none", name: "None", checked: false, disabled: false },
				{ value: "generic", name: "Generic", checked: true, disabled: false }
			];

			const result = applyExclusiveToggle(items, 1, ["none"]);

			expect(result[0]).toEqual(jasmine.objectContaining({ checked: false }));
			expect(result[1]).toEqual(jasmine.objectContaining({ checked: false }));
		});

		it("normalizes primitive choices to selectable items", () => {
			const result = exclusiveCheckboxTesting.normalizeChoice("vscode") as any;

			expect(result).toEqual({
				value: "vscode",
				name: "vscode",
				checked: false,
				disabled: false
			});
		});

		it("normalizes object choices and applies defaults", () => {
			const result = exclusiveCheckboxTesting.normalizeChoice({
				value: "claude",
				checked: true
			}) as any;

			expect(result).toEqual({
				value: "claude",
				name: "claude",
				checked: true,
				disabled: false
			});
		});

		it("detects separators as non-selectable and not checked", () => {
			const separator = new Separator("---");

			expect(exclusiveCheckboxTesting.isSelectable(separator as any)).toBe(false);
			expect(exclusiveCheckboxTesting.isChecked(separator as any)).toBe(false);
		});

		it("moves to next selectable item when loop is disabled", () => {
			const separator = new Separator("---");
			const items = [
				{ value: "none", name: "None", checked: false, disabled: false },
				separator,
				{ value: "generic", name: "Generic", checked: false, disabled: true },
				{ value: "claude", name: "Claude", checked: false, disabled: false }
			] as any;

			const result = exclusiveCheckboxTesting.moveActiveIndex(items, 0, 1, false);

			expect(result).toBe(3);
		});

		it("wraps to last selectable item when moving up with loop enabled", () => {
			const items = [
				{ value: "none", name: "None", checked: false, disabled: false },
				{ value: "generic", name: "Generic", checked: false, disabled: true },
				{ value: "claude", name: "Claude", checked: false, disabled: false }
			] as any;

			const result = exclusiveCheckboxTesting.moveActiveIndex(items, 0, -1, true);

			expect(result).toBe(2);
		});

		it("returns every item unchanged when the list fits within pageSize", () => {
			const items = [
				{ value: "a", name: "A", checked: false, disabled: false },
				{ value: "b", name: "B", checked: false, disabled: false },
				{ value: "c", name: "C", checked: false, disabled: false }
			] as any;

			const result = exclusiveCheckboxTesting.getVisibleItems(items, 1, 5);

			expect(result.map(entry => entry.index)).toEqual([0, 1, 2]);
			expect(result.map(entry => entry.item)).toEqual(items);
		});

		it("windows the list around the active item when it exceeds pageSize", () => {
			const items = Array.from({ length: 10 }, (_, i) => ({
				value: `v${i}`,
				name: `Item ${i}`,
				checked: false,
				disabled: false
			})) as any;

			const result = exclusiveCheckboxTesting.getVisibleItems(items, 8, 4);

			expect(result.length).toBe(4);
			expect(result.map(entry => entry.index)).toContain(8);
			expect(result[0].index).toBeGreaterThanOrEqual(0);
			expect(result[result.length - 1].index).toBeLessThan(items.length);
		});

		it("keeps the window within bounds when active is near the start", () => {
			const items = Array.from({ length: 10 }, (_, i) => ({
				value: `v${i}`,
				name: `Item ${i}`,
				checked: false,
				disabled: false
			})) as any;

			const result = exclusiveCheckboxTesting.getVisibleItems(items, 0, 4);

			expect(result.map(entry => entry.index)).toEqual([0, 1, 2, 3]);
		});

		it("renders only pageSize items in the interactive prompt output", async () => {
			const choices = Array.from({ length: 10 }, (_, i) => `option-${i}`);
			const { rendered } = await runExclusivePrompt(["\r"], {
				message: "Select option",
				choices,
				pageSize: 3,
				loop: false
			});

			const visibleCount = choices.filter(choice => rendered.includes(choice)).length;
			expect(visibleCount).toBeLessThanOrEqual(3);
		});

		it("accepts numeric selection and submits selected value", async () => {
			const { result, rendered } = await runExclusivePrompt(["2", "\r"], {
				message: "Select agent",
				choices: ["none", "claude"],
				exclusiveValues: ["none"],
				required: true,
				loop: false
			});

			expect(result).toEqual(["claude"]);
			expect(rendered).toContain("Select agent");
		});

		it("shows required error then allows completion after selection", async () => {
			const { result, rendered } = await runExclusivePrompt(["\r", " ", "\r"], {
				message: "Select at least one",
				choices: ["none", "claude"],
				exclusiveValues: ["none"],
				required: true,
				loop: true
			});

			expect(result).toEqual(["none"]);
			expect(rendered).toContain("Select at least one option.");
		});

		it("supports arrow navigation and space toggle", async () => {
			const { result } = await runExclusivePrompt(["\u001b[B", " ", "\r"], {
				message: "Select with arrows",
				choices: ["none", "claude"],
				exclusiveValues: ["none"],
				required: true,
				loop: false
			});

			expect(result).toEqual(["claude"]);
		});
	});

	describe("InquirerWrapper delegates", () => {
		it("delegates input calls", async () => {
			const context = {} as any;
			const config = { message: "Input" } as any;
			spyOn(inquirerWrapperTesting.promptDelegates, "input").and.returnValue(Promise.resolve("value") as any);

			const result = await LocalInquirerWrapper.input(config, context);

			expect(result).toBe("value");
			expect(inquirerWrapperTesting.promptDelegates.input).toHaveBeenCalledWith(config, context);
		});

		it("delegates select calls", async () => {
			const context = {} as any;
			const config = { message: "Select", choices: ["A"] } as any;
			spyOn(inquirerWrapperTesting.promptDelegates, "select").and.returnValue(Promise.resolve("A") as any);

			const result = await LocalInquirerWrapper.select(config, context);

			expect(result).toBe("A");
			expect(inquirerWrapperTesting.promptDelegates.select).toHaveBeenCalledWith(config, context);
		});

		it("delegates checkbox calls", async () => {
			const context = {} as any;
			const config = { message: "Check", choices: ["A"] } as any;
			spyOn(inquirerWrapperTesting.promptDelegates, "checkbox").and.returnValue(Promise.resolve(["A"]) as any);

			const result = await LocalInquirerWrapper.checkbox(config, context);

			expect(result).toEqual(["A"]);
			expect(inquirerWrapperTesting.promptDelegates.checkbox).toHaveBeenCalledWith(config, context);
		});

		it("delegates exclusive checkbox calls", async () => {
			const context = {} as any;
			const config = { message: "Exclusive", choices: [{ value: "none" }], exclusiveValues: ["none"] } as any;
			spyOn(inquirerWrapperTesting.promptDelegates, "exclusiveCheckbox").and.returnValue(Promise.resolve(["none"]) as any);

			const result = await LocalInquirerWrapper.exclusiveCheckbox(config, context);

			expect(result).toEqual(["none"]);
			expect(inquirerWrapperTesting.promptDelegates.exclusiveCheckbox).toHaveBeenCalledWith(config, context);
		});

		it("delegates confirm calls", async () => {
			const context = {} as any;
			const config = { message: "Confirm", default: true };
			spyOn(inquirerWrapperTesting.promptDelegates, "confirm").and.returnValue(Promise.resolve(true) as any);

			const result = await LocalInquirerWrapper.confirm(config, context);

			expect(result).toBe(true);
			expect(inquirerWrapperTesting.promptDelegates.confirm).toHaveBeenCalledWith(config, context);
		});
	});

	describe("configureSkills", () => {
		const angularSkillsDir = "node_modules/igniteui-angular/skills";

		beforeEach(() => {
			spyOn(Util, "warn");
		});

		function setupAngularConfig() {
			spyOn(ProjectConfig, "hasLocalConfig").and.returnValue(true);
			spyOn(ProjectConfig, "getConfig").and.returnValue({
				project: { framework: "angular" }
			} as unknown as Config);
		}

		it("warns when no skill files are found", () => {
			const mockFs: IFileSystem = {
				fileExists: jasmine.createSpy("fileExists").and.callFake((p: string) =>
					p === "ignite-ui-cli.json"
				),
				readFile: jasmine.createSpy("readFile").and.returnValue(""),
				writeFile: jasmine.createSpy("writeFile"),
				directoryExists: jasmine.createSpy("directoryExists").and.returnValue(false),
				glob: jasmine.createSpy("glob").and.returnValue([])
			} as unknown as IFileSystem;

			spyOn(App.container, "get").and.callFake(token => {
				if (token === FS_TOKEN) {
					return mockFs;
				}
				if (token === TEMPLATE_MANAGER) {
					return { getFrameworkById: () => null } as any;
				}
			})

			configureSkills(["claude"], "angular");

			expect(Util.warn).toHaveBeenCalledWith(jasmine.stringContaining("No AI skill files found"), "yellow");
			expect(Util.log).not.toHaveBeenCalled();
		});

		it("warns with failure count when some writes fail", () => {
			const skillFile = `${angularSkillsDir}/angular.md`;
			const mockFs: IFileSystem = {
				fileExists: jasmine.createSpy("fileExists").and.callFake((p: string) =>
					p === "ignite-ui-cli.json"
				),
				readFile: jasmine.createSpy("readFile").and.returnValue("skill content"),
				writeFile: jasmine.createSpy("writeFile").and.throwError("EACCES: permission denied"),
				directoryExists: jasmine.createSpy("directoryExists").and.callFake((p: string) =>
					p === angularSkillsDir
				),
				glob: jasmine.createSpy("glob").and.callFake((d: string) =>
					d === angularSkillsDir ? [skillFile] : []
				)
			} as unknown as IFileSystem;

			spyOn(App.container, "get").and.returnValue(mockFs);

			configureSkills(["claude"], "angular");

			expect(Util.warn).toHaveBeenCalledWith(jasmine.stringContaining("Failed to write 1 AI skill file(s) out of 1"), "yellow");
			const logCalls = (Util.log as jasmine.Spy).calls.allArgs().map(a => a[0] as string);
			expect(logCalls.some(m => m.includes("Created"))).toBe(false);
			expect(logCalls.some(m => m.includes("Updated"))).toBe(false);
		});

		it("logs up-to-date when all files are already current", () => {
			const skillFile = `${angularSkillsDir}/angular.md`;
			const destFile = ".claude/skills/angular.md";
			const content = "# Ignite UI skills";
			const mockFs: IFileSystem = {
				fileExists: jasmine.createSpy("fileExists").and.callFake((p: string) =>
					p === "ignite-ui-cli.json" || p === destFile
				),
				readFile: jasmine.createSpy("readFile").and.returnValue(content),
				writeFile: jasmine.createSpy("writeFile"),
				directoryExists: jasmine.createSpy("directoryExists").and.callFake((p: string) =>
					p === angularSkillsDir
				),
				glob: jasmine.createSpy("glob").and.callFake((d: string) =>
					d === angularSkillsDir ? [skillFile] : []
				)
			} as unknown as IFileSystem;

			spyOn(App.container, "get").and.returnValue(mockFs);

			configureSkills(["claude"], "angular");

			expect(Util.log).toHaveBeenCalledWith(jasmine.stringContaining("already up-to-date"));
			expect(Util.warn).not.toHaveBeenCalled();
		});

		it("logs created/updated count when skills are written successfully", () => {
			const skillFile = `${angularSkillsDir}/angular.md`;
			const mockFs: IFileSystem = {
				fileExists: jasmine.createSpy("fileExists").and.callFake((p: string) =>
					p === "ignite-ui-cli.json"
				),
				readFile: jasmine.createSpy("readFile").and.returnValue("skill content"),
				writeFile: jasmine.createSpy("writeFile"),
				directoryExists: jasmine.createSpy("directoryExists").and.callFake((p: string) =>
					p === angularSkillsDir
				),
				glob: jasmine.createSpy("glob").and.callFake((d: string) =>
					d === angularSkillsDir ? [skillFile] : []
				)
			} as unknown as IFileSystem;

			spyOn(App.container, "get").and.returnValue(mockFs);

			configureSkills(["claude"], "angular");

			expect(Util.log).toHaveBeenCalledWith(jasmine.stringContaining("1 AI skill file(s) created or updated"));
			expect(Util.warn).not.toHaveBeenCalled();
		});

		it("logs per-file Created messages for new skill files", () => {
			const skillFile = `${angularSkillsDir}/angular.md`;
			const mockFs: IFileSystem = {
				fileExists: jasmine.createSpy("fileExists").and.callFake((p: string) =>
					p === "ignite-ui-cli.json"
				),
				readFile: jasmine.createSpy("readFile").and.returnValue("skill content"),
				writeFile: jasmine.createSpy("writeFile"),
				directoryExists: jasmine.createSpy("directoryExists").and.callFake((p: string) =>
					p === angularSkillsDir
				),
				glob: jasmine.createSpy("glob").and.callFake((d: string) =>
					d === angularSkillsDir ? [skillFile] : []
				)
			} as unknown as IFileSystem;

			spyOn(App.container, "get").and.returnValue(mockFs);

			configureSkills(["claude"], "angular");

			expect(Util.log).toHaveBeenCalledWith("  Created .claude/skills/angular.md");
		});

		it("logs per-file Updated messages for changed skill files", () => {
			const skillFile = `${angularSkillsDir}/angular.md`;
			const destFile = ".claude/skills/angular.md";
			const mockFs: IFileSystem = {
				fileExists: jasmine.createSpy("fileExists").and.callFake((p: string) =>
					p === "ignite-ui-cli.json" || p === destFile
				),
				readFile: jasmine.createSpy("readFile").and.callFake((p: string) =>
					p === skillFile ? "new content" : "old content"
				),
				writeFile: jasmine.createSpy("writeFile"),
				directoryExists: jasmine.createSpy("directoryExists").and.callFake((p: string) =>
					p === angularSkillsDir
				),
				glob: jasmine.createSpy("glob").and.callFake((d: string) =>
					d === angularSkillsDir ? [skillFile] : []
				)
			} as unknown as IFileSystem;

			spyOn(App.container, "get").and.returnValue(mockFs);

			configureSkills(["claude"], "angular");

			expect(Util.log).toHaveBeenCalledWith("  Updated .claude/skills/angular.md");
		});

		it("does not log per-file messages for skipped (up-to-date) files", () => {
			const skillFile = `${angularSkillsDir}/angular.md`;
			const destFile = ".claude/skills/angular.md";
			const content = "# Ignite UI skills";
			const mockFs: IFileSystem = {
				fileExists: jasmine.createSpy("fileExists").and.callFake((p: string) =>
					p === "ignite-ui-cli.json" || p === destFile
				),
				readFile: jasmine.createSpy("readFile").and.returnValue(content),
				writeFile: jasmine.createSpy("writeFile"),
				directoryExists: jasmine.createSpy("directoryExists").and.callFake((p: string) =>
					p === angularSkillsDir
				),
				glob: jasmine.createSpy("glob").and.callFake((d: string) =>
					d === angularSkillsDir ? [skillFile] : []
				)
			} as unknown as IFileSystem;

			spyOn(App.container, "get").and.returnValue(mockFs);

			configureSkills(["claude"], "angular");

			const logCalls = (Util.log as jasmine.Spy).calls.allArgs().map(a => a[0] as string);
			expect(logCalls.some(m => m.includes("Created"))).toBe(false);
			expect(logCalls.some(m => m.includes("Updated"))).toBe(false);
		});

		it("logs package source with version when skills come from npm package", () => {
			const skillFile = `${angularSkillsDir}/angular.md`;
			const mockFs: IFileSystem = {
				fileExists: jasmine.createSpy("fileExists").and.callFake((p: string) =>
					p === "ignite-ui-cli.json"
				),
				readFile: jasmine.createSpy("readFile").and.callFake((p: string) => {
					if (p === "node_modules/igniteui-angular/package.json") {
						return JSON.stringify({ version: "18.2.0" });
					}
					return "skill content";
				}),
				writeFile: jasmine.createSpy("writeFile"),
				directoryExists: jasmine.createSpy("directoryExists").and.callFake((p: string) =>
					p === angularSkillsDir
				),
				glob: jasmine.createSpy("glob").and.callFake((d: string) =>
					d === angularSkillsDir ? [skillFile] : []
				)
			} as unknown as IFileSystem;

			spyOn(App.container, "get").and.returnValue(mockFs);

			configureSkills(["claude"], "angular");

			expect(Util.log).toHaveBeenCalledWith("Using skills from igniteui-angular@18.2.0");
		});

		it("logs bundled source when skills come from templates", () => {
			const mockFs: IFileSystem = {
				fileExists: jasmine.createSpy("fileExists").and.returnValue(false),
				readFile: jasmine.createSpy("readFile").and.returnValue(""),
				writeFile: jasmine.createSpy("writeFile"),
				directoryExists: jasmine.createSpy("directoryExists").and.returnValue(false),
				glob: jasmine.createSpy("glob").and.returnValue([])
			} as unknown as IFileSystem;

			App.container.set(FS_TOKEN, mockFs);
			App.container.set(TEMPLATE_MANAGER, jasmine.createSpyObj("TemplateManager", {
				getFrameworkById: {
					projectLibraries: [{
						getProject: (id: string) => id === "ai-config" ? { templatePaths: ["/fake/files"] } : null
					}]
				}
			}));

			const fakeSkillsRoot = path.join("/fake/files", "skills");
			spyOn(FsFileSystem.prototype, "glob").and.callFake((d: string) =>
				d === fakeSkillsRoot ? [path.join(fakeSkillsRoot, "angular.md")] : []
			);
			spyOn(FsFileSystem.prototype, "readFile").and.returnValue("# skill content");

			configureSkills(["claude"], "angular");

			expect(Util.log).toHaveBeenCalledWith("Using bundled Ignite UI skills");
		});

		describe("gh skill tracking", () => {
			const SKILL = "---\nname: grids\n---\n# Grids\n";
			const GH_MANAGED = "---\nmetadata:\n    github-repo: https://github.com/IgniteUI/igniteui-blazor\nname: grids\n---\n# Newer\n";
			const SHA = "48e0858ca8dc08c82a020fe6b5b4fe5be0f71fb4";
			const logged = () => (Util.log as jasmine.Spy).calls.allArgs().map(a => a[0] as string);

			function projectFs(files: { [p: string]: string }): IFileSystem {
				return {
					fileExists: (p: string) => p in files,
					readFile: (p: string) => {
						if (!(p in files)) {
							throw new Error(`ENOENT: ${p}`);
						}
						return files[p];
					},
					writeFile: (p: string, text: string) => { files[p] = text; },
					directoryExists: (p: string) => Object.keys(files).some(f => f.startsWith(`${p}/`)),
					glob: (dir: string) => Object.keys(files).filter(f => f.startsWith(`${dir}/`))
				} as unknown as IFileSystem;
			}

			function useBundledSkills(project: { [p: string]: string }, extra: { [name: string]: string } = {}) {
				const root = path.join("/fake/files", "skills");
				const bundled: { [p: string]: string } = {
					[path.join(root, "grids", "SKILL.md.template")]: SKILL,
					[path.join(root, "theming", "SKILL.md.template")]: SKILL.replace(/grids/gi, "theming"),
					[path.join("/fake/files", "skills-source.json")]: JSON.stringify({
						repo: "https://github.com/IgniteUI/igniteui-blazor", ref: "refs/tags/1.0.1", commit: SHA,
						skills: { grids: SHA, theming: SHA }
					})
				};
				for (const [name, content] of Object.entries(extra)) {
					bundled[path.join(root, name)] = content;
				}
				App.container.set(FS_TOKEN, projectFs(project));
				App.container.set(TEMPLATE_MANAGER, jasmine.createSpyObj("TemplateManager", {
					getFrameworkById: {
						projectLibraries: [{
							getProject: (id: string) => id === "ai-config" ? { templatePaths: ["/fake/files"] } : null
						}]
					}
				}));
				spyOn(FsFileSystem.prototype, "glob").and.callFake((d: string) =>
					Object.keys(bundled).filter(f => f.startsWith(d + path.sep)));
				spyOn(FsFileSystem.prototype, "readFile").and.callFake(((p: string) => {
					if (!(p in bundled)) {
						throw new Error(`ENOENT: ${p}`);
					}
					return bundled[p];
				}) as any);
			}

			function usePackageSkills(project: { [p: string]: string } = {}) {
				App.container.set(FS_TOKEN, projectFs({
					...project,
					"node_modules/igniteui-angular/package.json": JSON.stringify({ version: "22.3.1" }),
					[`${angularSkillsDir}/grids/SKILL.md`]: SKILL
				}));
			}

			it("says package skills are tracked and pinned to the installed version", () => {
				usePackageSkills();

				configureSkills(["claude"], "angular");

				expect(Util.log).toHaveBeenCalledWith(
					"  Tracked by gh skill as IgniteUI/igniteui-angular, pinned to your installed Ignite UI version 22.3.1");
				expect(logged().some(m => m.includes("--dir"))).toBeFalse();
			});

			it("says bundled skills are tracked and how to update them", () => {
				useBundledSkills({});

				configureSkills(["generic"], "blazor");

				expect(Util.log).toHaveBeenCalledWith(
					"  Tracked by gh skill as IgniteUI/igniteui-blazor at 1.0.1; update with: gh skill update");
				expect(Util.log).toHaveBeenCalledWith(jasmine.stringContaining("2 AI skill file(s) created or updated"));
			});

			it("says so when the skills are not tracked", () => {
				App.container.set(FS_TOKEN, projectFs({ [`${angularSkillsDir}/grids/SKILL.md`]: SKILL }));

				configureSkills(["claude"], "angular");

				expect(logged().some(m => m.includes("Not tracked by gh skill"))).toBeTrue();
			});

			it("prints the --dir commands for folders gh skill does not scan", () => {
				usePackageSkills();

				configureSkills(["claude", "cursor", "copilot"], "angular", false);

				const hints = logged().filter(m => m.includes("--dir"));
				expect(hints).toEqual([
					"gh skill does not look in .github/skills by default. Pass the folder, e.g. " +
						"gh skill list --dir .github/skills or gh skill update --dir .github/skills"
				]);
			});

			it("notes skills an earlier version wrote, also when gh skill manages the skill in .agents/skills", () => {
				useBundledSkills({
					".agents/skills/grids/SKILL.md": GH_MANAGED,
					".cursor/skills/grids/SKILL.md": SKILL
				});

				configureSkills(["generic"], "blazor", false);

				expect(Util.log).toHaveBeenCalledWith("  .agents/skills/grids");
				expect(Util.log).toHaveBeenCalledWith(jasmine.stringMatching(/^\.cursor\/skills holds copies of the Ignite UI skills/));
			});

			it("notes skills an earlier version wrote to an agent's own folder, also when not verbose", () => {
				usePackageSkills({ ".junie/skills/grids/SKILL.md": SKILL });

				configureSkills(["generic"], "angular", false);

				expect(Util.log).toHaveBeenCalledWith(jasmine.stringMatching(
					/^\.junie\/skills holds copies of the Ignite UI skills, where earlier versions wrote them\. They are now in \.agents\/skills/));
			});

			it("lists package skills that replace ones gh skill had updated, also when not verbose", () => {
				usePackageSkills({ ".claude/skills/grids/SKILL.md": GH_MANAGED });

				configureSkills(["claude"], "angular", false);

				expect(Util.log).toHaveBeenCalledWith("Replaced 1 skill(s) that gh skill had updated with the installed package's skills:");
				expect(Util.log).toHaveBeenCalledWith("  .claude/skills/grids");
				expect(logged().some(m => m.startsWith("Left "))).toBeFalse();
				expect(Util.log).toHaveBeenCalledWith(jasmine.stringContaining("1 AI skill file(s) created or updated"));
			});

			it("does not mention replaced skills when the package skills were written by the CLI", () => {
				usePackageSkills();
				configureSkills(["claude"], "angular", false);
				(Util.log as jasmine.Spy).calls.reset();

				configureSkills(["claude"], "angular", false);

				expect(logged().some(m => m.startsWith("Replaced "))).toBeFalse();
				expect(Util.log).toHaveBeenCalledWith(jasmine.stringContaining("AI skill file(s) already up-to-date"));
			});

			it("reports all skills as managed by gh skill without a warning or a written count", () => {
				useBundledSkills({
					".claude/skills/grids/SKILL.md": GH_MANAGED,
					".claude/skills/theming/SKILL.md": GH_MANAGED
				});

				configureSkills(["claude"], "blazor", false);

				expect(Util.warn).not.toHaveBeenCalled();
				expect(Util.log).toHaveBeenCalledWith("Left 2 skill(s) managed by gh skill as they are:");
				expect(Util.log).toHaveBeenCalledWith("  .claude/skills/grids");
				expect(Util.log).toHaveBeenCalledWith("  .claude/skills/theming");
				expect(logged().some(m => m.includes("created or updated"))).toBeFalse();
				expect(Util.log).toHaveBeenCalledWith(jasmine.stringContaining("AI skill file(s) are managed by gh skill. Nothing to write."));
			});

			it("reports all skills as managed by gh skill when only files next to the skill folders are up-to-date", () => {
				useBundledSkills({
					".claude/skills/grids/SKILL.md": GH_MANAGED,
					".claude/skills/theming/SKILL.md": GH_MANAGED,
					".claude/skills/README.md": "# Skills"
				}, { "README.md": "# Skills" });

				configureSkills(["claude"], "blazor", false);

				expect(Util.log).toHaveBeenCalledWith("Left 2 skill(s) managed by gh skill as they are:");
				expect(logged().some(m => m.includes("already up-to-date"))).toBeFalse();
				expect(Util.log).toHaveBeenCalledWith(jasmine.stringContaining("AI skill file(s) are managed by gh skill. Nothing to write."));
			});

			it("counts only written files when some skills are managed by gh skill", () => {
				useBundledSkills({ ".claude/skills/grids/SKILL.md": GH_MANAGED });

				configureSkills(["claude"], "blazor", false);

				expect(Util.log).toHaveBeenCalledWith("Left 1 skill(s) managed by gh skill as they are:");
				expect(Util.log).toHaveBeenCalledWith(jasmine.stringContaining("1 AI skill file(s) created or updated"));
			});

			it("reports up-to-date when the rest is identical and some skills are managed by gh skill", () => {
				const project: { [p: string]: string } = {};
				useBundledSkills(project);
				configureSkills(["claude"], "blazor", false);
				project[".claude/skills/grids/SKILL.md"] = GH_MANAGED;
				(Util.log as jasmine.Spy).calls.reset();

				configureSkills(["claude"], "blazor", false);

				expect(Util.log).toHaveBeenCalledWith("Left 1 skill(s) managed by gh skill as they are:");
				expect(Util.log).toHaveBeenCalledWith(jasmine.stringContaining("AI skill file(s) already up-to-date"));
			});
		});

		it("suppresses per-file and source messages when verbose is false", () => {
			const skillFile = `${angularSkillsDir}/angular.md`;
			const mockFs: IFileSystem = {
				fileExists: jasmine.createSpy("fileExists").and.callFake((p: string) =>
					p === "ignite-ui-cli.json"
				),
				readFile: jasmine.createSpy("readFile").and.callFake((p: string) => {
					if (p === "node_modules/igniteui-angular/package.json") {
						return JSON.stringify({ version: "18.2.0" });
					}
					return "skill content";
				}),
				writeFile: jasmine.createSpy("writeFile"),
				directoryExists: jasmine.createSpy("directoryExists").and.callFake((p: string) =>
					p === angularSkillsDir
				),
				glob: jasmine.createSpy("glob").and.callFake((d: string) =>
					d === angularSkillsDir ? [skillFile] : []
				)
			} as unknown as IFileSystem;

			spyOn(App.container, "get").and.returnValue(mockFs);

			configureSkills(["claude"], "angular", false);

			const logCalls = (Util.log as jasmine.Spy).calls.allArgs().map(a => a[0] as string);
			expect(logCalls.some(m => m.includes("Created"))).toBe(false);
			expect(logCalls.some(m => m.includes("Using skills from"))).toBe(false);
			expect(Util.log).toHaveBeenCalledWith(jasmine.stringContaining("AI skill file(s) created or updated"));
		});
	});

	describe("configureInstructions", () => {
		it("logs per-file Created messages for new instruction files", () => {
			const mockFs = createMockFs();
			App.container.set(FS_TOKEN, mockFs);

			spyOn(FsFileSystem.prototype, "readFile").and.returnValue("# Instructions content");

			App.container.set(TEMPLATE_MANAGER, jasmine.createSpyObj("TemplateManager", {
				getFrameworkById: {
					projectLibraries: [{
						getProject: (id: string) => id === "ai-config" ? { templatePaths: ["/fake/files"] } : null
					}]
				}
			}));

			configureInstructions(["claude"], "angular");

			expect(Util.log).toHaveBeenCalledWith("  Created .claude/CLAUDE.md");
			expect(Util.log).toHaveBeenCalledWith(jasmine.stringContaining("1 instruction file(s) created or updated"));
		});

		it("logs a note for an instruction file an earlier version wrote, also when not verbose", () => {
			const mockFs = createMockFs("Use the igniteui-angular components.");
			(mockFs.fileExists as jasmine.Spy).and.callFake((p: string) => p === ".codex/instructions.md");
			App.container.set(FS_TOKEN, mockFs);

			spyOn(FsFileSystem.prototype, "readFile").and.returnValue("# Instructions content");

			App.container.set(TEMPLATE_MANAGER, jasmine.createSpyObj("TemplateManager", {
				getFrameworkById: {
					projectLibraries: [{
						getProject: (id: string) => id === "ai-config" ? { templatePaths: ["/fake/files"] } : null
					}]
				}
			}));

			configureInstructions(["generic"], "angular", false);

			expect(Util.log).toHaveBeenCalledWith(
				"Earlier versions wrote the Ignite UI instructions to .codex/instructions.md; they are now in AGENTS.md. " +
				".codex/instructions.md was left as it is: if it holds only those instructions, delete it.");
		});

		it("keeps an instruction file with other content and logs a note instead of a summary", () => {
			const destFile = ".claude/CLAUDE.md";
			const mockFs: IFileSystem = {
				fileExists: jasmine.createSpy("fileExists").and.callFake((p: string) =>
					p === destFile
				),
				readFile: jasmine.createSpy("readFile").and.returnValue("old instructions"),
				writeFile: jasmine.createSpy("writeFile"),
				directoryExists: jasmine.createSpy("directoryExists"),
				glob: jasmine.createSpy("glob").and.returnValue([])
			};
			App.container.set(FS_TOKEN, mockFs);

			spyOn(FsFileSystem.prototype, "readFile").and.returnValue("new instructions");

			App.container.set(TEMPLATE_MANAGER, jasmine.createSpyObj("TemplateManager", {
				getFrameworkById: {
					projectLibraries: [{
						getProject: (id: string) => id === "ai-config" ? { templatePaths: ["/fake/files"] } : null
					}]
				}
			}));

			configureInstructions(["claude"], "angular");

			expect(mockFs.writeFile).not.toHaveBeenCalled();
			expect(Util.log).toHaveBeenCalledWith(jasmine.stringContaining(".claude/CLAUDE.md already exists and differs"));
			const logCalls = (Util.log as jasmine.Spy).calls.allArgs().map(a => a[0] as string);
			expect(logCalls.some(m => m.includes("Updated") || m.includes("created or updated") || m.includes("up-to-date"))).toBe(false);
		});

		it("does not log up-to-date when one instruction file is current and another is kept", () => {
			const files: { [p: string]: string } = {
				"AGENTS.md": "# Instructions",
				".claude/CLAUDE.md": "# Our team's own rules"
			};
			const mockFs: IFileSystem = {
				fileExists: jasmine.createSpy("fileExists").and.callFake((p: string) => p in files),
				readFile: jasmine.createSpy("readFile").and.callFake((p: string) => files[p]),
				writeFile: jasmine.createSpy("writeFile"),
				directoryExists: jasmine.createSpy("directoryExists"),
				glob: jasmine.createSpy("glob").and.returnValue([])
			};
			App.container.set(FS_TOKEN, mockFs);

			spyOn(FsFileSystem.prototype, "readFile").and.returnValue("# Instructions");

			App.container.set(TEMPLATE_MANAGER, jasmine.createSpyObj("TemplateManager", {
				getFrameworkById: {
					projectLibraries: [{
						getProject: (id: string) => id === "ai-config" ? { templatePaths: ["/fake/files"] } : null
					}]
				}
			}));

			configureInstructions(["generic", "claude"], "angular");

			expect(mockFs.writeFile).not.toHaveBeenCalled();
			expect(Util.log).toHaveBeenCalledWith(jasmine.stringContaining(".claude/CLAUDE.md already exists and differs"));
			const logCalls = (Util.log as jasmine.Spy).calls.allArgs().map(a => a[0] as string);
			expect(logCalls.some(m => m.includes("up-to-date"))).toBe(false);
		});

		it("logs up-to-date when all instruction files are current", () => {
			const content = "# Instructions";
			const destFile = ".claude/CLAUDE.md";
			const mockFs: IFileSystem = {
				fileExists: jasmine.createSpy("fileExists").and.callFake((p: string) =>
					p === destFile
				),
				readFile: jasmine.createSpy("readFile").and.returnValue(content),
				writeFile: jasmine.createSpy("writeFile"),
				directoryExists: jasmine.createSpy("directoryExists"),
				glob: jasmine.createSpy("glob").and.returnValue([])
			};
			App.container.set(FS_TOKEN, mockFs);

			spyOn(FsFileSystem.prototype, "readFile").and.returnValue(content);

			App.container.set(TEMPLATE_MANAGER, jasmine.createSpyObj("TemplateManager", {
				getFrameworkById: {
					projectLibraries: [{
						getProject: (id: string) => id === "ai-config" ? { templatePaths: ["/fake/files"] } : null
					}]
				}
			}));

			configureInstructions(["claude"], "angular");

			expect(Util.log).toHaveBeenCalledWith(jasmine.stringContaining("instruction file(s) already up-to-date"));
		});

		it("does not log when source content is not found", () => {
			const mockFs = createMockFs();
			App.container.set(FS_TOKEN, mockFs);

			spyOn(FsFileSystem.prototype, "readFile").and.throwError("ENOENT");

			App.container.set(TEMPLATE_MANAGER, jasmine.createSpyObj("TemplateManager", {
				getFrameworkById: {
					projectLibraries: [{
						getProject: (id: string) => id === "ai-config" ? { templatePaths: ["/fake/files"] } : null
					}]
				}
			}));

			configureInstructions(["claude"], "angular");

			expect(Util.log).not.toHaveBeenCalled();
		});

		it("suppresses per-file messages but keeps summary when verbose is false", () => {
			const mockFs = createMockFs();
			App.container.set(FS_TOKEN, mockFs);

			spyOn(FsFileSystem.prototype, "readFile").and.returnValue("# Instructions content");

			App.container.set(TEMPLATE_MANAGER, jasmine.createSpyObj("TemplateManager", {
				getFrameworkById: {
					projectLibraries: [{
						getProject: (id: string) => id === "ai-config" ? { templatePaths: ["/fake/files"] } : null
					}]
				}
			}));

			configureInstructions(["claude"], "angular", false);

			const logCalls = (Util.log as jasmine.Spy).calls.allArgs().map(a => a[0] as string);
			expect(logCalls.some(m => m.includes("Created"))).toBe(false);
			expect(Util.log).toHaveBeenCalledWith(jasmine.stringContaining("instruction file(s) created or updated"));
		});
	});

	describe("handler", () => {
		beforeEach(() => {
			(GoogleAnalytics.post as jasmine.Spy).calls.reset();
			App.container.set(TEMPLATE_MANAGER, jasmine.createSpyObj("TemplateManager", {
				getFrameworkById: { projectLibraries: [] },
				getFrameworkIds: ["angular"],
				getFrameworkNames: ["Angular"],
				getFrameworkByName: { id: "angular" }
			}));
			spyOn(Util, "warn");
		});

		it("prompts for agents when --agent is not provided", async () => {
			App.container.set(FS_TOKEN, createMockFs());
			spyOn(Util, "canPrompt").and.returnValue(true);
			spyOn(InquirerWrapper, "exclusiveCheckbox").and.returnValues(
				Promise.resolve(["claude"]),
				Promise.resolve(["cursor"])
			);

			await aiConfig.default.handler({ _: ["ai-config"], $0: "ig", framework: "angular" });

			expect(InquirerWrapper.exclusiveCheckbox).toHaveBeenCalledWith(jasmine.objectContaining({
				message: "Which AI agents do you want to generate skills and instructions for?",
				required: true
			}));
			expect(GoogleAnalytics.post).toHaveBeenCalledWith(jasmine.objectContaining({ t: "screenview", cd: "Ai Config" }));
			expect(GoogleAnalytics.post).toHaveBeenCalledWith(jasmine.objectContaining({ t: "event", ea: "agent: claude; assistant: cursor", cd1: "angular" }));
		});

		it("uses defaults without prompting when canPrompt returns false", async () => {
			App.container.set(FS_TOKEN, createMockFs());
			spyOn(Util, "canPrompt").and.returnValue(false);
			spyOn(InquirerWrapper, "exclusiveCheckbox");

			await aiConfig.default.handler({ _: ["ai-config"], $0: "ig", framework: "angular" });

			expect(InquirerWrapper.exclusiveCheckbox).not.toHaveBeenCalled();
			expect(GoogleAnalytics.post).toHaveBeenCalledWith(jasmine.objectContaining({ t: "event", ea: "agent: generic, claude; assistant: generic", cd1: "angular" }));
		});

		it("logs skipping and does not post analytics when none is selected", async () => {
			App.container.set(FS_TOKEN, createMockFs());
			spyOn(Util, "canPrompt").and.returnValue(true);
			spyOn(InquirerWrapper, "exclusiveCheckbox").and.returnValue(Promise.resolve(["none"]));

			await aiConfig.default.handler({ _: ["ai-config"], $0: "ig", framework: "angular" });

			expect(Util.log).toHaveBeenCalledWith(jasmine.stringContaining("Skipping"));
			expect(GoogleAnalytics.post).toHaveBeenCalledWith(jasmine.objectContaining({ t: "screenview", cd: "Ai Config" }));
			expect(GoogleAnalytics.post).toHaveBeenCalledWith(jasmine.objectContaining({ t: "event", ea: "agent: none; assistant: none", cd1: "angular" }));
		});

		it("still configures MCP when none is selected for skills", async () => {
			const mockFs = createMockFs();
			App.container.set(FS_TOKEN, mockFs);
			spyOn(Util, "canPrompt").and.returnValue(true);
			spyOn(InquirerWrapper, "exclusiveCheckbox").and.returnValues(
				Promise.resolve(["none"]),
				Promise.resolve(["cursor"])
			);

			await aiConfig.default.handler({ _: ["ai-config"], $0: "ig", framework: "angular" });

			expect(mockFs.writeFile).toHaveBeenCalled();
			const config = writtenConfig(mockFs);
			expect(config.mcpServers).toBeDefined();
			expect(GoogleAnalytics.post).toHaveBeenCalledWith(jasmine.objectContaining({ t: "screenview", cd: "Ai Config" }));
			expect(GoogleAnalytics.post).toHaveBeenCalledWith(jasmine.objectContaining({ ea: "agent: none; assistant: cursor", cd1: "angular" }));
			expect(InquirerWrapper.exclusiveCheckbox).toHaveBeenCalledTimes(2);
			expect(
				(Util.log as jasmine.Spy).calls.allArgs()
					.filter(([msg]) => String(msg).includes("Skipping"))
			).toHaveSize(1);
			expect(Util.log).toHaveBeenCalledWith("No AI configuration selected. Skipping.");
		});

		it("configures multiple agents when selected interactively", async () => {
			App.container.set(FS_TOKEN, createMockFs());
			spyOn(Util, "canPrompt").and.returnValue(true);
			spyOn(InquirerWrapper, "exclusiveCheckbox").and.returnValues(
				Promise.resolve(["claude", "cursor"]),
				Promise.resolve(["cursor"])
			);

			await aiConfig.default.handler({ _: ["ai-config"], $0: "ig", framework: "angular" });

			expect(InquirerWrapper.exclusiveCheckbox).toHaveBeenCalledWith(jasmine.objectContaining({
				message: "Which AI agents do you want to generate skills and instructions for?"
			}));
			expect(GoogleAnalytics.post).toHaveBeenCalledWith(jasmine.objectContaining({ ea: "agent: claude, cursor; assistant: cursor", cd1: "angular" }));
		});

		it("skips prompt when --agent is provided", async () => {
			App.container.set(FS_TOKEN, createMockFs());
			spyOn(Util, "canPrompt").and.returnValue(true);
			spyOn(InquirerWrapper, "exclusiveCheckbox").and.returnValue(Promise.resolve(["cursor"]));

			await aiConfig.default.handler({ _: ["ai-config"], $0: "ig", agents: ["cursor"], framework: "angular" });

			expect(InquirerWrapper.exclusiveCheckbox).not.toHaveBeenCalledWith(jasmine.objectContaining({
				message: "Which AI agents do you want to generate skills and instructions for?"
			}));
			expect(GoogleAnalytics.post).toHaveBeenCalledWith(jasmine.objectContaining({ ea: "agent: cursor; assistant: cursor", cd1: "angular" }));
		});

		it("skips assistant prompt when --assistant is provided", async () => {
			App.container.set(FS_TOKEN, createMockFs());
			spyOn(Util, "canPrompt").and.returnValue(true);
			spyOn(InquirerWrapper, "exclusiveCheckbox").and.returnValue(Promise.resolve(["claude"]));

			await aiConfig.default.handler({ _: ["ai-config"], $0: "ig", assistants: ["cursor"], framework: "angular" });

			expect(InquirerWrapper.exclusiveCheckbox).toHaveBeenCalledTimes(1);
		});

		it("prompts for assistant with correct message", async () => {
			App.container.set(FS_TOKEN, createMockFs());
			spyOn(Util, "canPrompt").and.returnValue(true);
			spyOn(InquirerWrapper, "exclusiveCheckbox").and.returnValues(
				Promise.resolve(["claude"]),
				Promise.resolve(["cursor"])
			);

			await aiConfig.default.handler({ _: ["ai-config"], $0: "ig", framework: "angular" });

			expect(InquirerWrapper.exclusiveCheckbox).toHaveBeenCalledWith(jasmine.objectContaining({
				message: "Which coding assistants should MCP servers be configured for?"
			}));
		});

		it("writes to correct config path for selected assistant", async () => {
			const mockFs = createMockFs();
			App.container.set(FS_TOKEN, mockFs);
			spyOn(Util, "canPrompt").and.returnValue(true);
			spyOn(InquirerWrapper, "exclusiveCheckbox").and.returnValues(
				Promise.resolve(["claude"]),
				Promise.resolve(["generic"])
			);

			await aiConfig.default.handler({ _: ["ai-config"], $0: "ig", framework: "angular" });

			expect(mockFs.writeFile).toHaveBeenCalledWith(".mcp.json", jasmine.any(String));
			const config = writtenConfig(mockFs);
			expect((config.mcpServers as any)[IGNITEUI_SERVER_KEY]).toEqual({ type: "stdio", ...igniteuiServer });
		});

		it("writes .mcp.json once for --assistants vscode generic and says vscode now uses .mcp.json", async () => {
			const mockFs = createMockFs();
			App.container.set(FS_TOKEN, mockFs);
			spyOn(Util, "canPrompt").and.returnValue(false);

			await aiConfig.default.handler({
				_: ["ai-config"], $0: "ig", agents: ["none"], assistants: ["vscode", "generic"], framework: "angular"
			});

			const paths = (mockFs.writeFile as jasmine.Spy).calls.allArgs().map(args => args[0]);
			expect(paths).toEqual([".mcp.json"]);
			expect(writtenConfig(mockFs).mcpServers).toBeDefined();
			expect(Util.log).toHaveBeenCalledWith("VS Code reads .mcp.json, so the vscode assistant now writes it instead of .vscode/mcp.json.");
			expect(GoogleAnalytics.post).toHaveBeenCalledWith(jasmine.objectContaining({ ea: "agent: none; assistant: generic", cd1: "angular" }));
		});

		it("offers one agent for each skills folder and Antigravity, and leaves out the other agent values", async () => {
			App.container.set(FS_TOKEN, createMockFs());
			spyOn(Util, "canPrompt").and.returnValue(true);
			const prompt = spyOn(InquirerWrapper, "exclusiveCheckbox").and.returnValue(Promise.resolve(["none"]));

			await aiConfig.default.handler({ _: ["ai-config"], $0: "ig", framework: "angular" });

			const values = prompt.calls.first().args[0].choices.map((choice: any) => choice.value);
			expect(values).toEqual(["none", "generic", "claude", "copilot", "antigravity"]);
		});

		it("offers Antigravity in place of Gemini, and leaves out the gemini and vscode aliases from the assistant prompt", async () => {
			App.container.set(FS_TOKEN, createMockFs());
			spyOn(Util, "canPrompt").and.returnValue(true);
			const prompt = spyOn(InquirerWrapper, "exclusiveCheckbox").and.returnValue(Promise.resolve(["none"]));

			await aiConfig.default.handler({ _: ["ai-config"], $0: "ig", framework: "angular" });

			const values = prompt.calls.mostRecent().args[0].choices.map((choice: any) => choice.value);
			expect(values).toEqual(["none", "generic", "cursor", "antigravity", "junie"]);
		});

		it("does not mention vscode when none is passed with it", async () => {
			const mockFs = createMockFs();
			App.container.set(FS_TOKEN, mockFs);
			spyOn(Util, "canPrompt").and.returnValue(false);

			await aiConfig.default.handler({
				_: ["ai-config"], $0: "ig", agents: ["none"], assistants: ["none", "vscode"], framework: "angular"
			});

			expect(mockFs.writeFile).not.toHaveBeenCalled();
			expect(Util.log).not.toHaveBeenCalledWith(jasmine.stringContaining("vscode"));
		});

		/** A file system that keeps what is written, so the notes see the files the run wrote */
		function memoryFs(files: Record<string, object | string>): Map<string, string> {
			const contents = new Map(Object.entries(files)
				.map(([file, content]) => [file, typeof content === "string" ? content : JSON.stringify(content)]));
			const mockFs = createMockFs();
			(mockFs.fileExists as jasmine.Spy).and.callFake((p: string) => contents.has(p));
			(mockFs.readFile as jasmine.Spy).and.callFake((p: string) => {
				if (!contents.has(p)) {
					throw new Error("ENOENT");
				}
				return contents.get(p);
			});
			(mockFs.writeFile as jasmine.Spy).and.callFake((p: string, content: string) => contents.set(p, content));
			App.container.set(FS_TOKEN, mockFs);
			spyOn(Util, "canPrompt").and.returnValue(false);
			return contents;
		}

		async function run(assistants: string[]): Promise<void> {
			await aiConfig.default.handler({ _: ["ai-config"], $0: "ig", agents: ["none"], assistants, framework: "angular" });
		}

		describe("with a .gemini/settings.json", () => {
			const geminiDetail = ".gemini/settings.json lists Ignite UI MCP servers, but Antigravity reads them from .agents/mcp_config.json, ";
			const allServers = { [IGNITEUI_SERVER_KEY]: igniteuiServer, [IGNITEUI_THEMING_SERVER_KEY]: igniteuiThemingServer };

			it("suggests --assistants antigravity when .agents/mcp_config.json doesn't exist", async () => {
				memoryFs({ ".gemini/settings.json": { mcpServers: allServers } });

				await run(["generic"]);

				expect(Util.log).toHaveBeenCalledWith(geminiDetail + "which doesn't exist. Run: ig ai-config --assistants antigravity.");
			});

			it("names the servers .agents/mcp_config.json lacks", async () => {
				memoryFs({
					".gemini/settings.json": { mcpServers: allServers },
					".agents/mcp_config.json": { mcpServers: { [IGNITEUI_SERVER_KEY]: igniteuiServer } }
				});

				await run(["generic"]);

				expect(Util.log).toHaveBeenCalledWith(geminiDetail + "which lacks igniteui-theming. Run: ig ai-config --assistants antigravity.");
			});

			it("asks to fix the JSON of .agents/mcp_config.json before adding the servers to it", async () => {
				memoryFs({ ".gemini/settings.json": { mcpServers: allServers }, ".agents/mcp_config.json": `{ "mcpServers": {` });

				await run(["antigravity"]);

				expect(Util.warn).toHaveBeenCalledWith(jasmine.stringContaining(".agents/mcp_config.json"), "yellow");
				expect(Util.log).toHaveBeenCalledWith(geminiDetail +
					"which is not a valid MCP configuration. Fix .agents/mcp_config.json, then run: ig ai-config --assistants antigravity.");
			});

			it("says nothing once --assistants antigravity adds the servers to .agents/mcp_config.json, and keeps the other settings of .gemini/settings.json", async () => {
				const settings = { theme: "dark", mcpServers: allServers };
				const files = memoryFs({ ".gemini/settings.json": settings });

				await run(["antigravity"]);

				expect(JSON.parse(files.get(".agents/mcp_config.json")!)).toEqual({ mcpServers: allServers });
				expect(files.get(".gemini/settings.json")).toBe(JSON.stringify(settings));
				expect(Util.log).not.toHaveBeenCalledWith(jasmine.stringContaining(".gemini/settings.json lists"));
			});

			it("says nothing when it lists no Ignite UI server", async () => {
				memoryFs({ ".gemini/settings.json": { theme: "dark" } });

				await run(["generic"]);

				expect(Util.log).not.toHaveBeenCalledWith(jasmine.stringContaining(".gemini/settings.json lists"));
			});
		});

		describe("with a .vscode/mcp.json", () => {
			const legacyDetail = ".vscode/mcp.json lists Ignite UI MCP servers, but VS Code reads it only in its deprecated Local harness. ";
			const removeNote = legacyDetail + "Remove the Ignite UI servers from .vscode/mcp.json: .mcp.json lists them too.";
			const addNote = legacyDetail + "Run: ig ai-config --assistants generic.";

			it("says the Ignite UI servers can be removed from it after writing .mcp.json, and leaves it as it is", async () => {
				const legacy = { servers: { [IGNITEUI_SERVER_KEY]: igniteuiCliServer } };
				const files = memoryFs({ ".vscode/mcp.json": legacy });

				await run(["generic"]);

				expect([...files.keys()]).toEqual([".vscode/mcp.json", ".mcp.json"]);
				expect(files.get(".vscode/mcp.json")).toBe(JSON.stringify(legacy));
				expect(Util.log).toHaveBeenCalledWith(removeNote);
			});

			it("says the Ignite UI servers can be removed from it when .mcp.json already lists them", async () => {
				memoryFs({
					".vscode/mcp.json": { servers: { [IGNITEUI_SERVER_KEY]: igniteuiCliServer } },
					".mcp.json": { mcpServers: { [IGNITEUI_SERVER_KEY]: igniteuiServer, [IGNITEUI_THEMING_SERVER_KEY]: igniteuiThemingServer } }
				});

				await run(["cursor"]);

				expect(Util.log).toHaveBeenCalledWith(removeNote);
			});

			it("suggests --assistants generic when .mcp.json does not list the servers", async () => {
				memoryFs({
					".vscode/mcp.json": { servers: { [IGNITEUI_THEMING_SERVER_KEY]: igniteuiThemingServer } },
					".mcp.json": { mcpServers: { [IGNITEUI_SERVER_KEY]: igniteuiServer } }
				});

				await run(["cursor"]);

				expect(Util.log).toHaveBeenCalledWith(addNote);
			});

			it("asks to fix the JSON of .mcp.json before adding the servers to it", async () => {
				memoryFs({
					".vscode/mcp.json": { servers: { [IGNITEUI_SERVER_KEY]: igniteuiCliServer } },
					".mcp.json": `{ "mcpServers": {`
				});

				await run(["cursor"]);

				expect(Util.log).toHaveBeenCalledWith(legacyDetail + "Fix .mcp.json, then run: ig ai-config --assistants generic.");
			});

			it("says nothing when none is passed", async () => {
				const files = memoryFs({ ".vscode/mcp.json": { servers: { [IGNITEUI_SERVER_KEY]: igniteuiCliServer } } });

				await run(["none"]);

				expect([...files.keys()]).toEqual([".vscode/mcp.json"]);
				expect(Util.log).not.toHaveBeenCalledWith(jasmine.stringContaining(".vscode/mcp.json lists"));
			});

			it("says nothing when it lists no Ignite UI server", async () => {
				memoryFs({ ".vscode/mcp.json": { servers: { other: { command: "node", args: ["server.js"] } } } });

				await run(["generic"]);

				expect(Util.log).not.toHaveBeenCalledWith(jasmine.stringContaining(".vscode/mcp.json lists"));
			});
		});

		it("logs and returns early when framework is jquery", async () => {
			App.container.set(FS_TOKEN, createMockFs());
			spyOn(Util, "canPrompt").and.returnValue(true);
			spyOn(InquirerWrapper, "exclusiveCheckbox");

			await aiConfig.default.handler({ _: ["ai-config"], $0: "ig", framework: "jquery" });

			expect(Util.log).toHaveBeenCalledWith("AI Config currently not available for jQuery projects.");
			expect(InquirerWrapper.exclusiveCheckbox).not.toHaveBeenCalled();
		});

		describe("framework resolution", () => {
			const NO_DETECT_MESSAGE = "Framework not provided and couldn't detect project from config or structure.";
			beforeEach(() => {
				App.container.set(FS_TOKEN, createMockFs());
				spyOn(Util, "canPrompt").and.returnValue(true);
				spyOn(InquirerWrapper, "exclusiveCheckbox").and.returnValue(Promise.resolve(["none"]));
			});

			it("uses detected framework when --framework is not provided", async () => {
				spyOn(coreDetect, "detectFramework").and.returnValue("react");
				spyOn(InquirerWrapper, "select");

				await aiConfig.default.handler({ _: ["ai-config"], $0: "ig" });

				expect(coreDetect.detectFramework).toHaveBeenCalled();
				expect(InquirerWrapper.select).not.toHaveBeenCalled();
			expect(GoogleAnalytics.post).toHaveBeenCalledWith(jasmine.objectContaining({ t: "event", cd1: "react" }));
			});

			it("prompts for framework when --framework is absent and detection returns null", async () => {
				spyOn(coreDetect, "detectFramework").and.returnValue(null);
				spyOn(InquirerWrapper, "select").and.returnValue(Promise.resolve("Angular"));

				await aiConfig.default.handler({ _: ["ai-config"], $0: "ig" });

				expect(Util.log).toHaveBeenCalledWith(NO_DETECT_MESSAGE);
				expect(InquirerWrapper.select).toHaveBeenCalledWith(jasmine.objectContaining({
					message: "Choose framework:"
				}));
			expect(GoogleAnalytics.post).toHaveBeenCalledWith(jasmine.objectContaining({ t: "event", cd1: "angular" }));
			});

			it("shows framework choices from template manager when prompting", async () => {
				spyOn(coreDetect, "detectFramework").and.returnValue(null);
				spyOn(InquirerWrapper, "select").and.returnValue(Promise.resolve("Angular"));

				await aiConfig.default.handler({ _: ["ai-config"], $0: "ig" });

				expect(InquirerWrapper.select).toHaveBeenCalledWith(jasmine.objectContaining({
					choices: ["Angular"]
				}));
			});

			it("errors without prompting when framework is absent and canPrompt is false", async () => {
				spyOn(coreDetect, "detectFramework").and.returnValue(null);
				spyOn(InquirerWrapper, "select");
				spyOn(Util, "error");
				(Util.canPrompt as jasmine.Spy).and.returnValue(false);

				await aiConfig.default.handler({ _: ["ai-config"], $0: "ig" });

				expect(InquirerWrapper.select).not.toHaveBeenCalled();
				expect(Util.log).toHaveBeenCalledWith(NO_DETECT_MESSAGE);
				expect(Util.error).toHaveBeenCalledWith("Please provide --framework argument.", "red");
			});

			it("errors when provided framework is not supported", async () => {
				spyOn(Util, "error");
				// override the spy to return undefined (unknown framework)
				(App.container.get(TEMPLATE_MANAGER) as jasmine.SpyObj<any>)
					.getFrameworkById.and.returnValue(undefined);

				await aiConfig.default.handler({ _: ["ai-config"], $0: "ig", framework: "unknown" });

				expect(Util.error).toHaveBeenCalledWith("Framework not supported", "red");
			});
		});
	});
});
