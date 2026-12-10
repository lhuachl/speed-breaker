// Genera, a partir de Anton:
//   - src/ui/glyphs.ts  contornos de las cifras y de la marca (para las franjas)
//   - assets/*.svg      icono adaptativo, icono, monocromo y pantalla de arranque
//   - assets/*.png      los mismos, rasterizados con ImageMagick (`magick`)
// Uso, desde mobile/: node scripts/gen-brand.mjs
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const opentype = require("opentype.js");
const font = opentype.loadSync(
	require.resolve("@expo-google-fonts/anton/400Regular/Anton_400Regular.ttf"),
);

const EM = 1000;
const scale = EM / font.unitsPerEm;
const glyph = (char) => ({
	a: Math.round(font.charToGlyph(char).advanceWidth * scale),
	d: font.getPath(char, 0, 0, EM).toPathData(0),
});
const CAP = Math.round(-font.getPath("H", 0, 0, EM).getBoundingBox().y1);

const chars = [..."0123456789:,.−-+ SPEDBRAK"];
const table = Object.fromEntries(chars.map((c) => [c, glyph(c)]));
writeFileSync(
	"src/ui/glyphs.ts",
	`// Generado por scripts/gen-brand.mjs a partir de Anton (SIL OFL). No editar.
export const EM = ${EM};
export const CAP_HEIGHT = ${CAP};
export const GLYPHS: Record<string, { a: number; d: string }> = ${JSON.stringify(table, null, "\t")};
`,
);

const GROUND = "#0b0b0f";
const BRAND = ["#ff2e93", "#ff7a00", "#ffe600"];

/** Una línea de texto como contornos, centrada en `cx`, con la línea base en `y`. */
function line(text, cx, y, size) {
	const k = size / EM;
	const width = [...text].reduce((sum, c) => sum + glyph(c).a, 0) * k;
	let x = cx - width / 2;
	let out = "";
	for (const c of text) {
		const g = glyph(c);
		out += `<path transform="translate(${x.toFixed(1)} ${y}) scale(${k})" d="${g.d}"/>`;
		x += g.a * k;
	}
	return out;
}

/** Texto en tres franjas de corte duro entre `top` y `bottom`. */
function banded(lines, top, bottom, flat) {
	const h = (bottom - top) / 3;
	if (flat) return `<g fill="${flat}">${lines}</g>`;
	const clips = BRAND.map(
		(_, i) =>
			`<clipPath id="b${i}"><rect x="0" y="${top + h * i}" width="1024" height="${i === 2 ? h * 2 : h}"/></clipPath>`,
	).join("");
	const layers = BRAND.map(
		(color, i) =>
			`<g clip-path="url(#b${i})"><g fill="${color}">${lines}</g></g>`,
	).join("");
	return `<defs>${clips}</defs>${layers}`;
}

function svg(body, background) {
	const bg = background
		? `<rect width="1024" height="1024" fill="${background}"/>`
		: "";
	return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">${bg}${body}</svg>\n`;
}

/** «SB» a `size`, centrado en el lienzo. */
function monogram(size, flat) {
	const cap = (CAP * size) / EM;
	const top = 512 - cap / 2;
	return banded(line("SB", 512, top + cap, size), top, top + cap, flat);
}

/** «SPEED / BREAKER» en dos líneas, dentro del círculo seguro del arranque. */
function wordmark(size) {
	const cap = (CAP * size) / EM;
	const gap = cap * 0.14;
	const top = 512 - cap - gap / 2;
	const bottom = top + cap * 2 + gap;
	return banded(
		line("SPEED", 512, top + cap, size) + line("BREAKER", 512, bottom, size),
		top,
		bottom,
	);
}

mkdirSync("assets", { recursive: true });
const files = {
	// Icono clásico (y de Expo Go).
	icon: svg(monogram(600), GROUND),
	// Icono adaptativo: el dibujo cabe en la zona segura (66 de 108 dp).
	"adaptive-foreground": svg(monogram(470)),
	"adaptive-monochrome": svg(monogram(470, "#ffffff")),
	splash: svg(wordmark(185)),
};
for (const [name, content] of Object.entries(files)) {
	writeFileSync(`assets/${name}.svg`, content);
	execFileSync("magick", [
		"-background",
		"none",
		`assets/${name}.svg`,
		"-strip",
		`PNG32:assets/${name}.png`,
	]);
}
console.log(`cap=${CAP}`, Object.keys(files).join(", "));
