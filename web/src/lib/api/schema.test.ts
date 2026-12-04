// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import openapiTS, { astToString } from "openapi-typescript";
import { expect, it } from "vitest";

/**
 * Sin comentarios, espacios, comas, puntos y coma ni la barra inicial de las
 * uniones en varias líneas: compara tipos, no el formato de Biome.
 */
const normalize = (source: string) =>
	source
		.replace(/\/\*\*[\s\S]*?\*\//g, "")
		.replace(/[\s,;]/g, "")
		.replace(/([:=(<])\|/g, "$1");

/**
 * El cliente tipado se genera desde el contrato (`pnpm gen:api`). Si alguien
 * cambia `openapi.json` (con `make openapi`) y no regenera `schema.d.ts`, esta
 * prueba falla. La otra mitad, que `openapi.json` coincide con la API, la
 * comprueba la prueba de Rust `openapi_contract_committed_for_the_web_client_is_up_to_date`.
 */
it("schema.d.ts is generated from the committed openapi.json", async () => {
	const spec = JSON.parse(
		readFileSync(
			fileURLToPath(new URL("./openapi.json", import.meta.url)),
			"utf8",
		),
	);
	const ast = await openapiTS(spec);
	const generated = astToString(ast);
	const committed = readFileSync(
		fileURLToPath(new URL("./schema.d.ts", import.meta.url)),
		"utf8",
	);
	expect(normalize(committed)).toBe(normalize(generated));
}, 30_000);
