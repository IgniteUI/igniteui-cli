// Fixture template registry for scripts/smoke-test.sh --registry.
//
//   node scripts/smoke-registry.mjs <certificate> <private key> <port file>
//
// Serves one item per framework over HTTPS on 127.0.0.1 at /r/<name>.json and writes the port it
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
	}
];

const documents = new Map(items.map(item => [`/r/${item.id}.json`, item]));
documents.set("/r/registry.json", {
	items: items.map(({ id, name, description, framework, projectType, version }) =>
		({ id, name, description, framework, projectType, version }))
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
