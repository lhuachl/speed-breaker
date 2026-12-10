/** Cada sección y cada enlace de «Más» tiene su fichero de ruta con pantalla. */
import { SECTIONS } from "@/features/shell/BottomBar";

jest.mock("expo-router", () => ({
	router: {},
	Stack: () => null,
	useLocalSearchParams: () => ({}),
}));
jest.mock("@react-native-community/datetimepicker", () => ({
	DateTimePickerAndroid: { open: jest.fn() },
}));

const TABS = "../src/app/(app)/(tabs)";

const ROUTES: Record<string, () => { default?: unknown }> = {
	entrar: () => require("../src/app/entrar"),
	registro: () => require("../src/app/registro"),
	index: () => require(`${TABS}/index`),
	proyectos: () => require(`${TABS}/proyectos/index`),
	"proyectos/[id]": () => require(`${TABS}/proyectos/[id]`),
	capturar: () => require(`${TABS}/capturar`),
	paginas: () => require(`${TABS}/paginas`),
	mas: () => require(`${TABS}/mas/index`),
	"mas/finanzas": () => require(`${TABS}/mas/finanzas`),
	"mas/tiempo": () => require(`${TABS}/mas/tiempo`),
	"mas/ajustes": () => require(`${TABS}/mas/ajustes`),
	"mas/perfil": () => require(`${TABS}/mas/perfil`),
};

it.each(Object.keys(ROUTES))("route %s exports a screen", (name) => {
	expect(typeof ROUTES[name]?.().default).toBe("function");
});

it("every tab has a route", () => {
	for (const section of SECTIONS) {
		expect(Object.keys(ROUTES)).toContain(section.name);
	}
});
