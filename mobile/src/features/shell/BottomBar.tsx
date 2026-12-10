/**
 * Franja del temporizador + barra de navegación Material con indicador
 * cuadrado: la sección activa es un bloque amarillo.
 */
import type { BottomTabBarProps } from "expo-router/js-tabs";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
	CalendarCheck,
	CirclePlus,
	Ellipsis,
	FileText,
	FolderKanban,
} from "@/ui/icons";
import { color, font } from "@/ui/theme";
import { TimerBar } from "../timer/TimerBar";

export const SECTIONS = [
	{ name: "index", label: "Hoy", Icon: CalendarCheck },
	{ name: "proyectos", label: "Proyectos", Icon: FolderKanban },
	{ name: "capturar", label: "Capturar", Icon: CirclePlus },
	{ name: "paginas", label: "Páginas", Icon: FileText },
	{ name: "mas", label: "Más", Icon: Ellipsis },
] as const;

export function BottomBar({
	state,
	emitter,
	navigateToTab,
}: BottomTabBarProps) {
	const insets = useSafeAreaInsets();
	return (
		<View style={styles.root}>
			<TimerBar />
			<View
				accessibilityRole="tablist"
				style={[styles.bar, { paddingBottom: insets.bottom }]}
			>
				{state.routes.map((route, index) => {
					const section = SECTIONS.find((s) => s.name === route.name);
					if (!section) return null;
					const active = state.index === index;
					const { Icon, label } = section;
					return (
						<Pressable
							key={route.key}
							accessibilityRole="tab"
							accessibilityLabel={label}
							accessibilityState={{ selected: active }}
							android_ripple={{ color: color.well }}
							style={styles.item}
							onPress={() => {
								const event = emitter.emit({
									type: "tabPress",
									target: route.key,
									canPreventDefault: true,
								});
								if (!active && !event.defaultPrevented) {
									navigateToTab(route.key);
								}
							}}
						>
							<View style={[styles.indicator, active && styles.active]}>
								<Icon size={22} color={active ? color.ground : color.paper3} />
							</View>
							<Text
								numberOfLines={1}
								maxFontSizeMultiplier={1.3}
								style={[styles.label, active && styles.labelActive]}
							>
								{label}
							</Text>
						</Pressable>
					);
				})}
			</View>
		</View>
	);
}

const styles = StyleSheet.create({
	root: {
		backgroundColor: color.ground,
		borderTopWidth: 1,
		borderColor: color.rule,
	},
	bar: {
		flexDirection: "row",
		backgroundColor: color.rail,
		borderTopWidth: 1,
		borderColor: color.rule,
	},
	item: {
		flex: 1,
		minHeight: 64,
		alignItems: "center",
		justifyContent: "center",
		gap: 3,
	},
	indicator: {
		width: 56,
		height: 30,
		alignItems: "center",
		justifyContent: "center",
	},
	active: { backgroundColor: color.amarillo },
	label: { fontFamily: font.semibold, fontSize: 12, color: color.paper3 },
	labelActive: { fontFamily: font.bold, color: color.paper },
});
