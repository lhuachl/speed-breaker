/**
 * Hojas inferiores, diálogos y avisos. Se cierran con el gesto Atrás de Android
 * (`onRequestClose`) y entran con un fundido: nada sube ni rebota.
 */
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useState,
} from "react";
import {
	KeyboardAvoidingView,
	Modal,
	Pressable,
	ScrollView,
	StyleSheet,
	View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Txt } from "./Txt";
import { color, space, TOUCH } from "./theme";

export function Sheet({
	open,
	onClose,
	title,
	children,
}: {
	open: boolean;
	onClose: () => void;
	title: string;
	children: ReactNode;
}) {
	const insets = useSafeAreaInsets();
	return (
		<Modal
			visible={open}
			transparent
			animationType="fade"
			statusBarTranslucent
			navigationBarTranslucent
			onRequestClose={onClose}
		>
			<KeyboardAvoidingView behavior="padding" style={styles.end}>
				<Pressable
					accessibilityLabel="Cerrar"
					style={styles.scrim}
					onPress={onClose}
				/>
				<View style={styles.sheet}>
					<Txt variant="title" style={styles.sheetTitle}>
						{title}
					</Txt>
					<ScrollView
						keyboardShouldPersistTaps="handled"
						contentContainerStyle={{
							padding: space.lg,
							paddingBottom: space.lg + insets.bottom,
							gap: space.md,
						}}
					>
						{children}
					</ScrollView>
				</View>
			</KeyboardAvoidingView>
		</Modal>
	);
}

/** Fila elegible dentro de una hoja. */
export function SheetOption({
	label,
	detail,
	leading,
	selected,
	onPress,
}: {
	label: string;
	detail?: string;
	leading?: ReactNode;
	selected?: boolean;
	onPress: () => void;
}) {
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityState={{ selected }}
			onPress={onPress}
			android_ripple={{ color: color.well }}
			style={[styles.option, selected && styles.optionSelected]}
		>
			{leading}
			<View style={styles.optionText}>
				<Txt variant="strong" numberOfLines={2}>
					{label}
				</Txt>
				{detail ? <Txt variant="small">{detail}</Txt> : null}
			</View>
			{selected ? <View style={styles.selectedMark} /> : null}
		</Pressable>
	);
}

export function Dialog({
	open,
	onClose,
	title,
	children,
}: {
	open: boolean;
	onClose: () => void;
	title: string;
	children: ReactNode;
}) {
	return (
		<Modal
			visible={open}
			transparent
			animationType="fade"
			statusBarTranslucent
			navigationBarTranslucent
			onRequestClose={onClose}
		>
			<View style={styles.center}>
				<Pressable
					accessibilityLabel="Cerrar"
					style={styles.scrim}
					onPress={onClose}
				/>
				<View accessibilityViewIsModal style={styles.dialog}>
					<Txt variant="title">{title}</Txt>
					{children}
				</View>
			</View>
		</Modal>
	);
}

const SnackContext = createContext<(message: string) => void>(() => {});

/** Aviso breve, estilo snackbar, para lo que pasa fuera de un formulario. */
export function useSnackbar() {
	return useContext(SnackContext);
}

export function SnackbarProvider({ children }: { children: ReactNode }) {
	const [message, setMessage] = useState<string | null>(null);
	const insets = useSafeAreaInsets();
	const show = useCallback((text: string) => setMessage(text), []);
	useEffect(() => {
		if (!message) return;
		const id = setTimeout(() => setMessage(null), 5000);
		return () => clearTimeout(id);
	}, [message]);
	return (
		<SnackContext.Provider value={show}>
			{children}
			{message ? (
				<Pressable
					accessibilityRole="alert"
					accessibilityLiveRegion="polite"
					onPress={() => setMessage(null)}
					style={[styles.snack, { bottom: insets.bottom + 152 }]}
				>
					<Txt style={styles.snackText}>{message}</Txt>
				</Pressable>
			) : null}
		</SnackContext.Provider>
	);
}

const styles = StyleSheet.create({
	end: { flex: 1, justifyContent: "flex-end" },
	scrim: { ...StyleSheet.absoluteFill, backgroundColor: color.scrim },
	sheet: {
		maxHeight: "80%",
		backgroundColor: color.rail,
		borderTopWidth: 1,
		borderColor: color.field,
	},
	sheetTitle: {
		paddingHorizontal: space.lg,
		paddingTop: space.md,
		borderBottomWidth: 1,
		borderColor: color.rule,
		paddingBottom: space.sm,
	},
	option: {
		minHeight: TOUCH + 8,
		flexDirection: "row",
		alignItems: "center",
		gap: space.md,
		paddingHorizontal: space.sm,
		borderBottomWidth: 1,
		borderColor: color.ruleSoft,
	},
	optionSelected: { backgroundColor: color.hoverWash },
	optionText: { flex: 1, paddingVertical: space.sm },
	selectedMark: { width: 10, height: 10, backgroundColor: color.amarillo },
	center: { flex: 1, justifyContent: "center", padding: space.xl },
	dialog: {
		backgroundColor: color.raised,
		borderWidth: 1,
		borderColor: color.field,
		borderRadius: 2,
		padding: space.xl,
		gap: space.md,
	},
	snack: {
		position: "absolute",
		left: space.lg,
		right: space.lg,
		backgroundColor: color.paper,
		borderRadius: 2,
		padding: space.lg,
		minHeight: TOUCH,
	},
	snackText: { color: color.ground },
});
