export enum FrameworkId {
	angular = "angular",
	react = "react",
	jquery = "jquery",
	webComponents = "web components"
}

export interface StepFrameworkConfig {
	/** Project types to list in Step by Step */
	projTypes: string[];
}

/**
 * Schema for project config files.
 */
export interface Config {
	/** CLI version used to create the project */
	version: string;

	packagesInstalled: boolean;

	/** Project options */
	project: {
		/** default project serve port */
		defaultPort: number;

		framework: string;

		/** Stands for igx-ts, igr-ts, js, igc-ts */
		projectType: string;

		/** Stands for the project template from which it has been generated  */
		projectTemplate: string;

		/** Theme of the project */
		theme: string;

		themePath: string;

		/** An array of dependencies  */
		components: string[];

		/** Flag if the project should be using bundled file */
		isBundle?: boolean;

		/** optional. showcase flag? */
		isShowcase?: boolean,

		/** Project template version */
		version: string;

		/** Project root source directory */
		sourceRoot: string;

		/** Temp */
		igniteuiSource: string;

		/**
		 * Templates added from a registry, as `@namespace/id`, with the version that was added, the name it was
		 * added under and the folder given with that name
		 */
		registryItems?: Array<{ id: string; version: string; name: string; folder?: string }>;

		/** The project template of a registry the project was created from, as `@namespace/id`, with its version */
		registryProject?: { id: string; version: string };

		[key: string]: any;
	};
	build: {
		/**
		 * This object contains information related to the build configuration
		 * and server configuration of the project
		 */
		// "projectBuild": "tsc",
		// "serverType": "webpack"
	};
	/** Step by step mode configuration */
	stepByStep?: {
		/** Frameworks to list in Step by Step mode */
		frameworks: string[];
		[FrameworkId.angular]: StepFrameworkConfig;
		[FrameworkId.react]: StepFrameworkConfig;
		[FrameworkId.jquery]: StepFrameworkConfig;
		[FrameworkId.webComponents]: StepFrameworkConfig;
	};

	/** An array of paths to read custom templates from */
	customTemplates: string[];

	/**
	 * Template registries by namespace (e.g. `@acme`), used as `ig add @acme/<template> <name>`.
	 * A value is an HTTPS URL with a `{name}` placeholder, `github:owner/repository`,
	 * or an object with such a `url` and, for GitHub, the `ref` (branch or tag) to read.
	 * `headers` for a private registry are read from the global configuration only;
	 * `${NAME}` in a value is replaced with that environment variable.
	 */
	registries?: { [namespace: string]: string | { url: string; ref?: string; headers?: { [name: string]: string } } };

	/** Infragistics package registry Url */
	igPackageRegistry: string;

	/** Skip git initialization and commit of the new project */
	skipGit: boolean;

	/**
	 * IgniteUI CLI sends analytic information by default. The data is completely
	 * anonymous, but there are times when you might want to disable this behavior.
	 *
	 * Setting `disableAnalytics` to true will prevent any data from being sent.
	 */
	disableAnalytics: boolean;
}
