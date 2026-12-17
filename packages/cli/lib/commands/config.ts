import { Config, GoogleAnalytics, ProjectConfig, Util } from "@igniteui/cli-core";
import { ConfigCommandType } from "./types";

/**
 * Registries have their own command. The values of this one are printed and sent to analytics as they are,
 * and a registry can have a secret in a header or in its address.
 */
function refuseRegistries(message = "Registries are set with: ig registry add <namespace> <url>"): void {
	process.stderr.write(Util.color(message, "red") + "\n");
	process.exitCode = 1;
}

const command: ConfigCommandType = {
	command: "config",
	describe: "Gets, sets or adds a configuration property (see subcommands)",
	builder: (yargs) => {
		return yargs
			.command({
				command: "get <property>",
				describe: "Gets a configuration property",
				builder: (yargs) => {
					return yargs.positional("property", {
						describe: "Config property to get",
						type: "string"
					});
				},
				handler: command.getHandler
			})
			.command({
				command: "set <property> <value>",
				describe: "Sets a configuration property",
				builder: (yargs) => {
					return yargs.positional("property", {
						describe: "Config property to set",
						type: "string"
					})
					.positional("value", {
						describe: "New value for the property",
						type: "string"
					});
				},
				handler: command.setHandler
			})
			.command({
				command: "add <property> <value>",
				describe: "Adds a value to an existing configuration array",
				builder: (yargs) => {
					return yargs.positional("property", {
						describe: "Config property to add to",
						type: "string"
					})
					.positional("value", {
						describe: "New value to add",
						type: "string"
					});
				},
				handler: command.addHandler
			})
			.option("global", {
				alias: "g",
				type: "boolean",
				global: true,
				describe: "Use the global configuration"
			})
			// at least one command is required
			.demandCommand(1, "Please select command");
	},
	getHandler(argv) {
		GoogleAnalytics.post({
			t: "screenview",
			cd: "Config"
		});

		if (argv.property === "registries") {
			return refuseRegistries("Registries are listed, without their secrets, with: ig registry list");
		}
		if (!argv.global && !ProjectConfig.hasLocalConfig()) {
			Util.error("No configuration file found in this folder!", "red");
			return;
		}
		const config: Config & { [key: string]: any } = ProjectConfig.getConfig(argv.global);

		GoogleAnalytics.post({
			t: "event",
			ec: "$ig config",
			el: "subcommand: get",
			ea: `property to get: ${argv.property}, is global: ${argv.global}`,
			cd9: "get",
			cd11: !!config.skipGit,
			cd12: !!argv.global
		});

		if (config[argv.property!] !== undefined) {
			Util.log(config[argv.property!]);
		} else {
			Util.error(`No value found for "${argv.property}" property`, "red");
		}
	},
	setHandler(argv) {
		GoogleAnalytics.post({
			t: "screenview",
			cd: "Config"
		});

		let config: Config & { [key: string]: any };
		if (argv.global) {
			config = ProjectConfig.globalConfig();
		} else {
			if (!ProjectConfig.hasLocalConfig()) {
				Util.error("No configuration file found in this folder!", "red");
				return;
			}
			config = ProjectConfig.localConfig();
		}

		if (argv.property === "registries") {
			return refuseRegistries();
		}
		const validationResult = ProjectConfig.validateProperty(argv.property!, argv.value as string);
		if (!validationResult.valid) {
			Util.error(validationResult.message!, "red");
			return;
		}

		GoogleAnalytics.post({
			t: "event",
			ec: "$ig config",
			el: "subcommand: set",
			ea: `property to set: ${argv.property}, value to set: ${argv.value}, is global: ${argv.global}`,
			cd9: "set",
			cd11: !!config.skipGit,
			cd12: !!argv.global
		});

		config[argv.property!] = validationResult.value;
		ProjectConfig.setConfig(config, argv.global);
		Util.log(`Property "${argv.property}" set.`);
	},
	addHandler(argv) {
		if (!argv.skipAnalytics) {
			GoogleAnalytics.post({
				t: "screenview",
				cd: "Config"
			});
		}

		if (argv.property === "registries") {
			return refuseRegistries();
		}
		let config: Config & { [key: string]: any };

		if (argv.global) {
			config = ProjectConfig.globalConfig();
		} else {
			if (!ProjectConfig.hasLocalConfig()) {
				Util.error("No configuration file found in this folder!", "red");
				return;
			}
			config = ProjectConfig.localConfig();
		}

		if (!config[argv.property!]) {
			config[argv.property!] = [];
		} else if (!Array.isArray(config[argv.property!])) {
			Util.error(`Configuration property "${argv.property}" is not an array, use config set instead.`, "red");
			return;
		}

		if (config[argv.property!].indexOf(argv.value) !== -1) {
			Util.log(`Value already exists in "${argv.property}".`);
			return;
		}

		config[argv.property!].push(argv.value);
		ProjectConfig.setConfig(config, argv.global);

		if (!argv.skipAnalytics) {
			GoogleAnalytics.post({
				t: "event",
				ec: "$ig config",
				el: "subcommand: add",
				ea: `property to add: ${argv.property}, value to add: ${argv.value}, is global: ${argv.global}`,
				cd9: "add",
				cd11: !!config.skipGit,
				cd12: !!argv.global
			});
		}

		Util.log(`Property "${argv.property}" updated.`);
	},
	handler(_argv) {} // part of the CommandModule interface
};

export default command;
