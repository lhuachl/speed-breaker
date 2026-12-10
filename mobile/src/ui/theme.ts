/** Tokens de «Afiche chicha» (DESIGN.md), con los mismos nombres que en la web. */
export const color = {
	ground: "#0b0b0f",
	rail: "#000000",
	raised: "#15151b",
	well: "#24242c",
	hoverWash: "#1c1c24",
	paper: "#f4f1ea",
	paper2: "#d8d4cc",
	paper3: "#b9b5ae",
	paper4: "#8e8a84",
	rule: "#2a2a33",
	ruleSoft: "#1e1e25",
	field: "#6e6a73",
	amarillo: "#ffe600",
	fucsia: "#ff2e93",
	verde: "#00e676",
	naranja: "#ff7a00",
	cian: "#00c2ff",
	scrim: "rgba(0,0,0,0.75)",
} as const;

export const font = {
	display: "Anton_400Regular",
	body: "Archivo_400Regular",
	italic: "Archivo_400Regular_Italic",
	semibold: "Archivo_600SemiBold",
	bold: "Archivo_800ExtraBold",
} as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 22, xxl: 28 } as const;

/** Objetivo táctil mínimo de Android. */
export const TOUCH = 48;
