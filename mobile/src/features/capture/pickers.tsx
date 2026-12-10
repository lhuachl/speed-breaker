/** Día y hora con los selectores nativos de Android. */
import { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { StyleSheet, View } from "react-native";
import { addDays, formatLongDay } from "@/lib/time";
import { Segmented, SelectRow } from "@/ui/controls";
import { Txt } from "@/ui/Txt";
import { space } from "@/ui/theme";

const pad = (n: number) => String(n).padStart(2, "0");

/** El selector trabaja en la zona del teléfono: solo se leen sus campos locales. */
function openPicker(
	mode: "date" | "time",
	value: Date,
	onPick: (picked: Date) => void,
) {
	DateTimePickerAndroid.open({
		mode,
		value,
		is24Hour: true,
		onValueChange: (_event, picked) => onPick(picked),
	});
}

export function DayField({
	today,
	value,
	onChange,
}: {
	today: string;
	value: string;
	onChange: (day: string) => void;
}) {
	const yesterday = addDays(today, -1);
	const mode =
		value === today ? "today" : value === yesterday ? "yesterday" : "other";
	const pick = () => {
		const [y = 1970, m = 1, d = 1] = value.split("-").map(Number);
		openPicker("date", new Date(y, m - 1, d, 12), (picked) =>
			onChange(
				`${picked.getFullYear()}-${pad(picked.getMonth() + 1)}-${pad(picked.getDate())}`,
			),
		);
	};
	return (
		<View style={styles.day}>
			<Txt variant="label">Día</Txt>
			<Segmented
				label="Día"
				options={[
					["today", "Hoy"],
					["yesterday", "Ayer"],
					["other", "Otro día"],
				]}
				value={mode}
				onChange={(next) => {
					if (next === "today") onChange(today);
					else if (next === "yesterday") onChange(yesterday);
					else pick();
				}}
			/>
			{mode === "other" ? (
				<SelectRow
					label="Fecha elegida"
					value={`${formatLongDay(value)} de ${value.slice(0, 4)}`}
					placeholder="Elige un día"
					onPress={pick}
				/>
			) : null}
		</View>
	);
}

export function TimeField({
	label,
	value,
	onChange,
	error,
}: {
	label: string;
	/** `"HH:MM"`. */
	value: string;
	onChange: (time: string) => void;
	error?: string;
}) {
	return (
		<View style={styles.time}>
			<SelectRow
				label={label}
				value={value}
				placeholder="--:--"
				error={error}
				onPress={() => {
					const [h = 0, m = 0] = value.split(":").map(Number);
					openPicker("time", new Date(2000, 0, 1, h, m), (picked) =>
						onChange(`${pad(picked.getHours())}:${pad(picked.getMinutes())}`),
					);
				}}
			/>
		</View>
	);
}

const styles = StyleSheet.create({
	day: { gap: space.sm },
	time: { flex: 1 },
});
