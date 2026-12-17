// Fixture template registry for scripts/smoke-test.sh --registry.
//
//   node scripts/smoke-registry.mjs <certificate> <private key> <port file>
//
// Serves one item per framework, and a Vue project template with a view for it, over HTTPS on 127.0.0.1 at /r/<name>.json and writes the port it
// listens on to <port file>. The smoke test creates the self-signed certificate for each run.
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";

const [certificatePath, keyPath, portFile] = process.argv.slice(2);
if (!certificatePath || !keyPath || !portFile) {
	console.error("Usage: node scripts/smoke-registry.mjs <certificate> <private key> <port file>");
	process.exit(2);
}

const lines = (...text) => text.join("\n") + "\n";
// one of the dot files an item can add; the smoke test checks that it is written
const dotFile = { path: ".env.example", content: lines("SMOKE_API_URL=") };

const items = [
	{
		id: "ng-view",
		name: "Registry view",
		description: "Smoke test view for Angular",
		framework: "angular",
		projectType: "igx-ts",
		version: "1.0.0",
		requires: { "igniteui-angular": ">=19.0.0" },
		// written into the component by the CLI, with the package the project uses
		dependencies: [{ import: "IgxDividerComponent", from: "<%=igxPackage%>", standalone: true }],
		files: [
			{
				path: "src/app/__path__/__filePrefix__.ts",
				content: lines(
					"import { Component } from '@angular/core';",
					"",
					"@Component({",
					"  selector: 'app-<%=filePrefix%>',",
					"  templateUrl: './<%=filePrefix%>.html',",
					"  imports: []",
					"})",
					"export class <%=ClassName%> {",
					"}"
				)
			},
			{
				path: "src/app/__path__/__filePrefix__.html",
				content: lines("<p><%=name%></p>", "<igx-divider></igx-divider>")
			},
			dotFile
		]
	},
	{
		id: "rc-view",
		name: "Registry view",
		description: "Smoke test view for React",
		framework: "react",
		projectType: "igr-ts",
		version: "1.0.0",
		files: [
			{
				path: "src/app/__path__/__filePrefix__.tsx",
				content: lines(
					"import style from './style.module.css';",
					"",
					"export default function $(ClassName)() {",
					"  return <p className={style.text}>$(name)</p>;",
					"}"
				)
			},
			{ path: "src/app/__path__/style.module.css", content: lines(".text {", "  margin: 16px;", "}") },
			dotFile
		]
	},
	{
		id: "wc-view",
		name: "Registry view",
		description: "Smoke test view for Web Components",
		framework: "webcomponents",
		projectType: "igc-ts",
		version: "1.0.0",
		files: [
			{
				path: "src/app/__path__/__filePrefix__.ts",
				content: lines(
					"import { html, LitElement } from 'lit';",
					"import { customElement } from 'lit/decorators.js';",
					"",
					"@customElement('app-$(path)')",
					"export default class $(ClassName) extends LitElement {",
					"  render() {",
					"    return html`<p>$(name)</p>`;",
					"  }",
					"}"
				)
			},
			dotFile
		]
	},
	{
		type: "project",
		id: "vue-starter",
		name: "Vue starter",
		description: "Smoke test project for a framework the CLI has no templates for",
		framework: "custom",
		projectType: "vue-ts",
		version: "1.0.0",
		notes: "Add a view with: ig add @smoke/vue-view <name>",
		files: [
			{
				path: "package.json",
				content: JSON.stringify({
					name: "$(dash-name)",
					version: "0.0.0",
					private: true,
					type: "module",
					scripts: { dev: "vite", build: "vite build" },
					dependencies: { vue: "^3.5.0" },
					devDependencies: { "@vitejs/plugin-vue": "^5.2.0", typescript: "^5.6.0", vite: "^6.0.0" }
				}, null, 2) + "\n"
			},
			{
				path: "index.html",
				content: lines(
					"<!doctype html>",
					"<html lang=\"en\">",
					"  <head><meta charset=\"utf-8\"><title>$(name)</title></head>",
					"  <body><div id=\"app\"></div><script type=\"module\" src=\"/src/main.ts\"></script></body>",
					"</html>"
				)
			},
			{
				path: "vite.config.ts",
				content: lines(
					"import vue from '@vitejs/plugin-vue';",
					"import { defineConfig } from 'vite';",
					"",
					"export default defineConfig({ plugins: [vue()] });"
				)
			},
			{
				path: "src/main.ts",
				content: lines("import { createApp } from 'vue';", "import App from './App.vue';", "", "createApp(App).mount('#app');")
			},
			{
				// every view is part of the build, so a view added from the registry is compiled too
				path: "src/App.vue",
				content: lines(
					"<script setup lang=\"ts\">",
					"import type { Component } from 'vue';",
					"",
					"const views = Object.values(import.meta.glob<{ default: Component }>('./views/*.vue', { eager: true }));",
					"</script>",
					"",
					"<template>",
					"  <h1>$(name)</h1>",
					"  <component :is=\"view.default\" v-for=\"(view, index) in views\" :key=\"index\" />",
					"</template>"
				)
			},
			{ path: "src/views/home.vue", content: lines("<template>", "  <p>Home</p>", "</template>") },
			{ path: "src/vite-env.d.ts", content: lines("/// <reference types=\"vite/client\" />") },
			{ path: ".gitignore", content: lines("node_modules", "dist") }
		]
	},
	{
		id: "vue-view",
		name: "Registry view",
		description: "Smoke test view for the Vue starter",
		framework: "custom",
		projectType: "vue-ts",
		version: "1.0.0",
		notes: "The view is picked up by src/App.vue.",
		files: [
			{
				path: "src/views/__filePrefix__.vue",
				content: lines(
					"<script setup lang=\"ts\">",
					"defineOptions({ name: '$(ClassName)' });",
					"</script>",
					"",
					"<template>",
					"  <p>$(name)</p>",
					"</template>"
				)
			},
			dotFile
		]
	}
];

const documents = new Map(items.map(item => [`/r/${item.id}.json`, item]));
documents.set("/r/registry.json", {
	items: items.map(({ type, id, name, description, framework, projectType, version }) =>
		({ ...(type ? { type } : {}), id, name, description, framework, projectType, version }))
});

const server = createServer({ cert: readFileSync(certificatePath), key: readFileSync(keyPath) }, (request, response) => {
	const document = documents.get(new URL(request.url, "https://127.0.0.1").pathname);
	console.log(`${document ? 200 : 404} ${request.url}`);
	response.writeHead(document ? 200 : 404, { "content-type": "application/json" });
	response.end(document ? JSON.stringify(document) : "{}");
});

server.listen(0, "127.0.0.1", () => {
	writeFileSync(portFile, String(server.address().port));
	console.log(`listening on ${server.address().port}`);
});
