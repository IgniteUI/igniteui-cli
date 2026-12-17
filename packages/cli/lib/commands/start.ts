import { GoogleAnalytics, ProjectConfig, Util } from "@igniteui/cli-core";
import { ExecSyncOptions } from "child_process";
import * as path from "path";
import * as resolve from "resolve";
import { default as build } from "./build";
import { CUSTOM_FRAMEWORK, projectScripts } from "../templates/CustomTemplate";
import { PositionalArgs, StartCommandType } from "./types";
import { ArgumentsCamelCase } from "yargs";

const execSyncNpmStart = (port: number, options: ExecSyncOptions, script = "start"): void => {
	const run = script === "start" ? "npm start" : `npm run ${script}`;
	if (port) {
		// Validate port is a number to prevent command injection
		if (!Number.isInteger(port) || port < 0 || port > 65535) {
			Util.error(`Invalid port number: ${port}`, "red");
			return;
		}
		Util.execSync(`${run} -- --port=${port}`, options);
		return;
	}
	Util.execSync(run, options);
};

const command: StartCommandType = {
	command: "start",
	describe: "Starts the project",
	builder: (yargs) => {
		return yargs
			.option("port", {
				alias: "p",
				describe: "Port to serve the app on",
				type: "number"
			});
	},
	async handler(argv: ArgumentsCamelCase<PositionalArgs>) {
		GoogleAnalytics.post({
			t: "screenview",
			cd: "Start"
		});

		command.start(argv);
	},
	async start(argv: ArgumentsCamelCase<PositionalArgs>) {
		if (!ProjectConfig.hasLocalConfig()) {
			Util.error("Start command is supported only on existing project created with igniteui-cli", "red");
			return;
		}

		//build
		if (await build.build() === false) {
			return;
		}

		const config = ProjectConfig.getConfig();
		const framework = config.project.framework;
		const projectType = config.project.projectType;
		const defaultPort = config.project.defaultPort;

		Util.log(`Starting project.`, "green");

		GoogleAnalytics.post({
			t: "event",
			ec: "$ig start",
			cd1: framework,
			// the project type of a custom project is a label of its registry
			cd2: framework === CUSTOM_FRAMEWORK ? undefined : projectType,
			cd11: !!config.skipGit,
			cd14: config.project.theme
		});

		const port = Number(argv.port) || defaultPort;
		// TODO: consider piping the stdin so that we handle the cp's termination
		// this may require additional logic to be implemented if the cp asks for input
		const options: ExecSyncOptions = { stdio: "inherit", killSignal: "SIGINT" };
		switch (framework.toLowerCase()) {
			case "jquery":
				// browser-sync installed per project
				const bs = require(resolve.sync("browser-sync", { basedir: process.cwd() }));
				const browserSync = bs.create("igniteui-cli");
				const filePath = path.join(process.cwd(), "bs-config.js");
				const bsConfig = require(filePath);
				if (port) {
					bsConfig.port = port;
				}

				browserSync.init(bsConfig);
				break;
			case "angular":
			case "react":
			case "webcomponents":
				execSyncNpmStart(port, options);
				break;
			case CUSTOM_FRAMEWORK: {
				// the CLI knows nothing of the project's tooling: it runs the script the project names
				const script = ["dev", "start"].find(x => typeof projectScripts()[x] === "string");
				if (!script) {
					Util.error(`The project's package.json has no "dev" or "start" script to run.`, "red");
					process.exitCode = 1;
					break;
				}
				execSyncNpmStart(Number(argv.port), options, script);
				break;
			}
			default:
				break;
		}
	}
};
export default command;
