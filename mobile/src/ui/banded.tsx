/**
 * Cifras y marca en franjas de corte duro (split-fountain). Se dibujan con los
 * contornos de Anton (`glyphs.ts`) para que las franjas caigan igual en
 * cualquier teléfono, sin depender del interlineado de Android.
 */
import { useId } from "react";
import { useWindowDimensions, View } from "react-native";
import Svg, { ClipPath, Defs, G, Path, Rect } from "react-native-svg";
import { CAP_HEIGHT, EM, GLYPHS } from "./glyphs";
import { color } from "./theme";

const FIGURE = [color.cian, color.verde, color.amarillo, color.naranja];
const BRAND = [color.fucsia, color.naranja, color.amarillo];

function advance(text: string): number {
	return [...text].reduce((sum, c) => sum + (GLYPHS[c]?.a ?? 0), 0);
}

function Line({
	text,
	x,
	baseline,
	size,
}: {
	text: string;
	x: number;
	baseline: number;
	size: number;
}) {
	const k = size / EM;
	let offset = x;
	return [...text].map((char, i) => {
		const glyph = GLYPHS[char];
		if (!glyph) return null;
		const at = offset;
		offset += glyph.a * k;
		return (
			<Path
				// biome-ignore lint/suspicious/noArrayIndexKey: el orden de las letras es su identidad
				key={i}
				d={glyph.d}
				transform={`translate(${at} ${baseline}) scale(${k})`}
			/>
		);
	});
}

function Banded({
	lines,
	size,
	bands,
	flat,
	label,
}: {
	lines: string[];
	size: number;
	bands: string[];
	flat?: string;
	label: string;
}) {
	const cap = (CAP_HEIGHT * size) / EM;
	const gap = cap * 0.16;
	const ink = cap * lines.length + gap * (lines.length - 1);
	// Margen para tildes arriba y comas abajo.
	const top = cap * 0.04;
	const height = Math.ceil(top + ink + cap * 0.2);
	const width = Math.ceil(
		(Math.max(...lines.map(advance)) * size) / EM + size * 0.04,
	);
	const id = `bands${useId().replace(/\W/g, "")}`;
	const band = ink / bands.length;
	const glyphs = lines.map((text, i) => (
		<Line
			// biome-ignore lint/suspicious/noArrayIndexKey: líneas fijas
			key={i}
			text={text}
			x={0}
			baseline={top + cap * (i + 1) + gap * i}
			size={size}
		/>
	));
	return (
		<View accessible accessibilityRole="text" accessibilityLabel={label}>
			<Svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
				{flat ? (
					<G fill={flat}>{glyphs}</G>
				) : (
					<>
						<Defs>
							{bands.map((ink_, i) => (
								<ClipPath key={ink_} id={`${id}-${i}`}>
									<Rect
										x={0}
										y={i === 0 ? 0 : top + band * i}
										width={width}
										height={
											i === bands.length - 1
												? height
												: i === 0
													? top + band
													: band
										}
									/>
								</ClipPath>
							))}
						</Defs>
						{bands.map((ink_, i) => (
							<G key={ink_} clipPath={`url(#${id}-${i})`}>
								<G fill={ink_}>{glyphs}</G>
							</G>
						))}
					</>
				)}
			</Svg>
		</View>
	);
}

/**
 * Cifra titular (`"5:42"`, `"1.200,50"`). Crece con la escala de fuente hasta
 * 1,3 y se reduce para caber en `maxWidth`. `ink` la imprime en una tinta
 * plana (neto negativo, cifras secundarias).
 */
export function BandedFigure({
	value,
	size = 120,
	maxWidth,
	label,
	ink,
}: {
	value: string;
	size?: number;
	maxWidth?: number;
	label?: string;
	ink?: string;
}) {
	const window = useWindowDimensions();
	const available = maxWidth ?? window.width - 32;
	const scaled = size * Math.min(window.fontScale, 1.3);
	const fit = (available * EM) / (advance(value) + EM * 0.04);
	return (
		<Banded
			lines={[value]}
			size={Math.min(scaled, fit)}
			bands={FIGURE}
			flat={ink}
			label={label ?? value}
		/>
	);
}

export function BrandMark({ size = 56 }: { size?: number }) {
	return (
		<Banded
			lines={["SPEED", "BREAKER"]}
			size={size}
			bands={BRAND}
			label="Speed-Breaker"
		/>
	);
}
