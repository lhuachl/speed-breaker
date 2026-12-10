import { type ReactNode, useState } from "react";
import {
	Pressable,
	type StyleProp,
	StyleSheet,
	Text,
	TextInput,
	type TextInputProps,
	View,
	type ViewStyle,
} from "react-native";
import { Eye, EyeOff } from "./icons";
import { Txt } from "./Txt";
import { color, font, space, TOUCH } from "./theme";

const ripple = { color: "rgba(244,241,234,0.18)" };

type ButtonVariant = "primary" | "outline" | "ghost" | "destructive" | "ink";

const BUTTON: Record<ButtonVariant, { box: ViewStyle; text: string }> = {
	primary: { box: { backgroundColor: color.amarillo }, text: color.ground },
	destructive: { box: { backgroundColor: color.fucsia }, text: color.ground },
	outline: {
		box: { borderWidth: 1, borderColor: color.field },
		text: color.paper,
	},
	ghost: { box: {}, text: color.paper2 },
	ink: { box: { backgroundColor: color.ground }, text: color.amarillo },
};

export function Button({
	label,
	onPress,
	variant = "primary",
	busy = false,
	disabled = false,
	icon,
	style,
	accessibilityLabel,
}: {
	label: string;
	onPress: () => void;
	variant?: ButtonVariant;
	busy?: boolean;
	disabled?: boolean;
	icon?: ReactNode;
	style?: StyleProp<ViewStyle>;
	accessibilityLabel?: string;
}) {
	const look = BUTTON[variant];
	const off = disabled || busy;
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={accessibilityLabel ?? label}
			accessibilityState={{ disabled: off, busy }}
			disabled={off}
			onPress={onPress}
			android_ripple={ripple}
			style={[styles.button, look.box, off && styles.off, style]}
		>
			{icon}
			<Text
				maxFontSizeMultiplier={1.6}
				style={[styles.buttonText, { color: look.text }]}
			>
				{busy ? `${label}…` : label}
			</Text>
		</Pressable>
	);
}

/** Botón cuadrado de icono, 48 dp, con nombre accesible obligatorio. */
export function IconButton({
	label,
	onPress,
	children,
	disabled,
}: {
	label: string;
	onPress: () => void;
	children: ReactNode;
	disabled?: boolean;
}) {
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={label}
			disabled={disabled}
			onPress={onPress}
			android_ripple={{ ...ripple, borderless: true }}
			style={[styles.iconButton, disabled && styles.off]}
		>
			{children}
		</Pressable>
	);
}

export function Field({
	label,
	error,
	hint,
	password = false,
	large = false,
	value,
	style,
	...input
}: TextInputProps & {
	label: string;
	error?: string;
	hint?: string;
	password?: boolean;
	/** Importe a escala de cartel. */
	large?: boolean;
}) {
	const [shown, setShown] = useState(false);
	const [focused, setFocused] = useState(false);
	return (
		<View style={styles.field}>
			<Txt variant="label">{label}</Txt>
			<View
				style={[
					styles.inputBox,
					focused && styles.focused,
					Boolean(error) && styles.invalid,
				]}
			>
				<TextInput
					accessibilityLabel={label}
					value={value}
					placeholderTextColor={color.paper4}
					selectionColor={color.amarillo}
					cursorColor={color.amarillo}
					secureTextEntry={password && !shown}
					{...input}
					onFocus={(e) => {
						setFocused(true);
						input.onFocus?.(e);
					}}
					onBlur={(e) => {
						setFocused(false);
						input.onBlur?.(e);
					}}
					style={[
						styles.input,
						// Un ejemplo va en cursiva: nunca se lee como un valor.
						{ fontFamily: value ? font.body : font.italic },
						large && styles.large,
						large && value ? { fontFamily: font.display } : null,
						style,
					]}
				/>
				{password ? (
					<IconButton
						label={shown ? "Ocultar contraseña" : "Mostrar contraseña"}
						onPress={() => setShown(!shown)}
					>
						{shown ? (
							<EyeOff size={20} color={color.paper3} />
						) : (
							<Eye size={20} color={color.paper3} />
						)}
					</IconButton>
				) : null}
			</View>
			{error ? (
				<Txt
					variant="small"
					style={styles.error}
					accessibilityLiveRegion="polite"
				>
					{error}
				</Txt>
			) : hint ? (
				<Txt variant="small">{hint}</Txt>
			) : null}
		</View>
	);
}

/** Fila de pestañas cuadradas: la activa es un bloque amarillo. */
export function Segmented<T extends string>({
	options,
	value,
	onChange,
	label,
}: {
	options: readonly (readonly [T, string])[];
	value: T;
	onChange: (value: T) => void;
	label: string;
}) {
	return (
		<View
			accessibilityRole="tablist"
			accessibilityLabel={label}
			style={styles.segmented}
		>
			{options.map(([key, text]) => {
				const active = key === value;
				return (
					<Pressable
						key={key}
						accessibilityRole="tab"
						accessibilityState={{ selected: active }}
						onPress={() => onChange(key)}
						android_ripple={ripple}
						style={[styles.segment, active && styles.segmentActive]}
					>
						<Text
							numberOfLines={1}
							adjustsFontSizeToFit
							style={[styles.segmentText, active && { color: color.ground }]}
						>
							{text}
						</Text>
					</Pressable>
				);
			})}
		</View>
	);
}

/** Fila que se toca para elegir algo (abre un selector). */
export function SelectRow({
	label,
	value,
	placeholder,
	onPress,
	error,
	leading,
}: {
	label: string;
	value?: string;
	placeholder: string;
	onPress: () => void;
	error?: string;
	leading?: ReactNode;
}) {
	return (
		<View style={styles.field}>
			<Txt variant="label">{label}</Txt>
			<Pressable
				accessibilityRole="button"
				accessibilityLabel={`${label}: ${value ?? placeholder}`}
				onPress={onPress}
				android_ripple={ripple}
				style={[
					styles.inputBox,
					styles.select,
					Boolean(error) && styles.invalid,
				]}
			>
				{leading}
				<Txt
					numberOfLines={1}
					style={[
						styles.selectText,
						!value && { color: color.paper4, fontFamily: font.italic },
					]}
				>
					{value ?? placeholder}
				</Txt>
			</Pressable>
			{error ? (
				<Txt variant="small" style={styles.error}>
					{error}
				</Txt>
			) : null}
		</View>
	);
}

export type MarkState = "pending" | "in_progress" | "done" | "struck";

export function markForTask(status: string): MarkState {
	if (status === "done") return "done";
	if (status === "in_progress") return "in_progress";
	if (status === "cancelled") return "struck";
	return "pending";
}

const MARK_LABEL: Record<MarkState, string> = {
	pending: "Pendiente",
	in_progress: "En curso",
	done: "Hecha",
	struck: "Cancelada",
};

/** Estado como marca en celda fija, nunca solo color. */
export function StateMark({ state }: { state: MarkState }) {
	return (
		<View
			accessible
			accessibilityRole="image"
			accessibilityLabel={MARK_LABEL[state]}
			style={[
				styles.mark,
				state === "in_progress" && { borderColor: color.amarillo },
				state === "done" && {
					borderColor: color.verde,
					backgroundColor: color.verde,
				},
				state === "struck" && { borderColor: color.paper4 },
			]}
		>
			{state === "in_progress" ? <View style={styles.half} /> : null}
			{state === "struck" ? <View style={styles.strike} /> : null}
		</View>
	);
}

/** La marca como casilla: un toque la marca hecha o la devuelve. */
export function StateMarkToggle({
	state,
	subject,
	onToggle,
	disabled,
}: {
	state: MarkState;
	subject: string;
	onToggle: (done: boolean) => void;
	disabled?: boolean;
}) {
	const done = state === "done";
	return (
		<Pressable
			accessibilityRole="checkbox"
			accessibilityState={{ checked: done, disabled }}
			accessibilityLabel={
				done
					? `Marcar «${subject}» como pendiente`
					: `Marcar «${subject}» como hecha`
			}
			disabled={disabled}
			onPress={() => onToggle(!done)}
			android_ripple={{ ...ripple, borderless: true }}
			style={[styles.iconButton, disabled && styles.off]}
		>
			<StateMark state={state} />
		</Pressable>
	);
}

const styles = StyleSheet.create({
	button: {
		minHeight: TOUCH,
		borderRadius: 2,
		paddingHorizontal: space.lg,
		flexDirection: "row",
		gap: space.sm,
		alignItems: "center",
		justifyContent: "center",
		overflow: "hidden",
	},
	buttonText: {
		fontFamily: font.bold,
		fontSize: 13,
		letterSpacing: 1,
		textTransform: "uppercase",
		textAlign: "center",
		flexShrink: 1,
	},
	off: { opacity: 0.5 },
	iconButton: {
		width: TOUCH,
		height: TOUCH,
		alignItems: "center",
		justifyContent: "center",
	},
	field: { gap: 6 },
	inputBox: {
		minHeight: TOUCH,
		borderWidth: 1,
		borderColor: color.field,
		borderRadius: 2,
		flexDirection: "row",
		alignItems: "center",
	},
	focused: { borderColor: color.amarillo, borderWidth: 2 },
	invalid: { borderColor: color.fucsia },
	input: {
		flex: 1,
		minHeight: TOUCH - 2,
		paddingHorizontal: space.md,
		paddingVertical: space.sm,
		fontSize: 16,
		color: color.paper,
	},
	large: { fontSize: 40, paddingVertical: space.md },
	error: { color: color.fucsia },
	select: { paddingHorizontal: space.md, gap: space.md, overflow: "hidden" },
	selectText: { flex: 1, fontSize: 16 },
	segmented: {
		flexDirection: "row",
		borderBottomWidth: 1,
		borderColor: color.rule,
	},
	segment: {
		flex: 1,
		minHeight: TOUCH,
		alignItems: "center",
		justifyContent: "center",
		paddingHorizontal: space.xs,
	},
	segmentActive: { backgroundColor: color.amarillo },
	segmentText: {
		fontFamily: font.semibold,
		fontSize: 14,
		color: color.paper3,
	},
	mark: {
		width: 16,
		height: 16,
		borderWidth: 2,
		borderColor: color.paper,
		alignItems: "flex-start",
		justifyContent: "center",
	},
	half: {
		position: "absolute",
		left: 0,
		top: 0,
		bottom: 0,
		width: "50%",
		backgroundColor: color.amarillo,
	},
	strike: {
		position: "absolute",
		left: -4,
		width: 20,
		height: 2,
		backgroundColor: color.fucsia,
		transform: [{ rotate: "-45deg" }],
	},
});
