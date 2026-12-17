import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { Config } from "../types/Config";
import { FS_TOKEN, IFileSystem } from "../types/FileSystem";
import { App } from "./App";
import { Util } from "./Util";

export class ProjectConfig {

	public static configFile: string = "ignite-ui-cli.json";
	public static readonly defaults: Config = require("../config/defaults.json");

	private static schemaPath = "../config/Config.schema.json";

	/** Returns true if there's a CLI config file in the current working directory */
	public static hasLocalConfig(): boolean {
		if (os.homedir() === process.cwd()) {
			return false;
		}
		return App.container.get<IFileSystem>(FS_TOKEN).fileExists(this.configFile);
	}

	/**
	 * Get effective CLI configuration (merged defaults, global and local)
	 * @param global return only global values
	 */
	public static getConfig(global: boolean = false): Config {
		const config = {};

		Util.merge(config, this.defaults);
		Util.merge(config, this.globalConfig());

		if (!global) {
			Util.merge(config, this.localConfig());
		}
		return config as Config;
	}

	/**
	 * Write a configuration file (either local or global) with given `Config` object.
	 * Will create or overwrite.
	 * @param config Config object to set
	 * @param global Set global values instead
	 */
	public static setConfig(config: Config, global: boolean = false) {
		if (global) {
			const filePath = path.join(os.homedir(), this.configFile);
			// a header, or the query of an address, which can be a key or a signature
			const hasCredentials = Object.values(config.registries ?? {}).some(entry =>
				(!!entry && typeof entry === "object" && !!entry.headers) || /[?#]/.test(String(typeof entry === "string" ? entry : entry?.url)));
			if (hasCredentials && fs.existsSync(filePath)) {
				// before the secret is in it: the mode below is for a new file only, one that was there keeps its own
				fs.chmodSync(filePath, 0o600);
			}
			fs.writeFileSync(filePath, JSON.stringify(config, null, 4) + "\n", { mode: 0o600 });
		} else {
			App.container.get<IFileSystem>(FS_TOKEN).writeFile(this.configFile, JSON.stringify(config, null, 4) + "\n");
		}
	}

	/*** Get local configuration only */
	public static localConfig(): Config {
		let localConfig = {};
		const fileSystem = App.container.get<IFileSystem>(FS_TOKEN);

		if (fileSystem.fileExists(this.configFile)) {
			try {
				localConfig = JSON.parse(fileSystem.readFile(this.configFile, "utf8"));
			} catch (error) {
				throw new Error(`The ${this.configFile} file is not parsed correctly. ` +
					`The following error has occurred: ${(error as Error).message}`);
			}
		}
		return localConfig as Config;
	}

	/*** Get global configuration only */
	public static globalConfig(): Config {
		const globalConfigPath = path.join(os.homedir(), this.configFile);
		let globalConfig = {};

		if (Util.fileExists(globalConfigPath)) {
			try {
				globalConfig = require(globalConfigPath);
			} catch {
				Util.error("Invalid global config found!");
			}
		}
		return globalConfig as Config;
	}
	/*** Validates if provided value could be set to provided property against provided schema */
	public static validateProperty(property: string, value: string): {message?: string, valid: boolean, value?: any} {
		const schema = this.getSchema();
		if (typeof schema !== "object" && schema.properties) {
			throw new Error("Incorrect schema provided. Schema should be object");
		}

		const result: {message?: string, valid: boolean, value?: any} = { message: undefined, valid: false, value: undefined };
		if (!schema.properties.hasOwnProperty(property)) {
			result.message = `Property "${property}" is not allowed in the Ignite UI CLI configuration!`;
			return  result;
		}

		const propertyType = schema.properties[property]["type"];
		if (propertyType !== "string") {
			let parsedValue: any;
			try {
				parsedValue = JSON.parse(value);
			} catch (error) {
				result.message = `Invalid value provided for ${property} property`;
				return result;
			}

			if (propertyType === "array") {
				if (Array.isArray(parsedValue) && parsedValue.length === 0) {
					result.valid = true;
					result.value = parsedValue;
					return  result;
				} else {
					result.message = `Provided value should be an empty array for ${property} property`;
					return result;
				}
			}

			if (typeof parsedValue !== propertyType) {
				result.message = `Invalid value type provided for ${property} property`;
				result.message += `\nValue should be of type ${propertyType}`;
				return result;
			}
		}
		result.valid = true;
		result.value = value;
		return result;
	}
	public static getSchema() {
		const absolutePath = path.join(__dirname, this.schemaPath);
		return  require(absolutePath);
	}
}
