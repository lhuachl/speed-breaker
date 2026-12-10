/**
 * «Más», perfil y los marcadores de las áreas que llegan después. Cada
 * marcador dice qué vivirá ahí; quien la construya sustituye el suyo.
 */
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useAuth } from "@/state/auth";
import { useWorkspace } from "@/state/workspace";
import { Button, StateMark } from "@/ui/controls";
import { ChevronRight } from "@/ui/icons";
import { Panel, Screen } from "@/ui/layout";
import { ErrorNotice, Loading } from "@/ui/states";
import { Txt } from "@/ui/Txt";
import { color, space, TOUCH } from "@/ui/theme";
import { useMe } from "../data";

function Upcoming({
	title,
	back,
	intro,
	items,
}: {
	title: string;
	back?: string;
	intro: string;
	items: string[];
}) {
	return (
		<Screen back={back}>
			<Txt variant="headline">{title}</Txt>
			<Txt style={{ color: color.paper2 }}>{intro}</Txt>
			<Panel title="Aquí vivirá">
				{items.map((item) => (
					<View key={item} style={styles.item}>
						<StateMark state="pending" />
						<Txt style={styles.itemText}>{item}</Txt>
					</View>
				))}
			</Panel>
			<Txt variant="small">Mientras tanto, usa la web para estas tareas.</Txt>
		</Screen>
	);
}

export function PagesScreen() {
	return (
		<Upcoming
			title="Páginas"
			intro="Las notas de tus proyectos todavía no están en el teléfono."
			items={[
				"El árbol de páginas del workspace",
				"Editor de bloques: texto, listas, checklist y código",
				"Menciones a proyectos, tareas y movimientos, con sus enlaces de vuelta",
				"Búsqueda sin tildes y por prefijo",
			]}
		/>
	);
}

export function FinanceScreen() {
	return (
		<Upcoming
			back="Más"
			title="Finanzas"
			intro="Registrar gastos, ingresos y transferencias ya funciona en Capturar. La vista de conjunto llega después."
			items={[
				"Saldos por cuenta y patrimonio neto",
				"Flujo de caja por periodo",
				"Libro de movimientos y reversos",
				"Presupuestos, categorías y divisas",
			]}
		/>
	);
}

export function TimeScreen() {
	return (
		<Upcoming
			back="Más"
			title="Tiempo"
			intro="El temporizador y las entradas manuales ya funcionan. El historial llega después."
			items={[
				"Entradas por día, editables",
				"Horas de la semana por proyecto",
				"Resumen de un rango de fechas",
			]}
		/>
	);
}

export function SettingsScreen() {
	return (
		<Upcoming
			back="Más"
			title="Ajustes"
			intro="La configuración del workspace se hace por ahora en la web."
			items={[
				"Nombre y zona horaria del workspace",
				"Miembros, roles e invitaciones",
				"API keys",
				"Capacidad del día",
			]}
		/>
	);
}

const LINKS = [
	{
		href: "/mas/finanzas",
		label: "Finanzas",
		detail: "Cuentas y presupuestos",
	},
	{ href: "/mas/tiempo", label: "Tiempo", detail: "Entradas y resúmenes" },
	{ href: "/mas/ajustes", label: "Ajustes", detail: "Workspace y miembros" },
	{ href: "/mas/perfil", label: "Perfil", detail: "Tu cuenta y cerrar sesión" },
] as const;

export function MoreScreen() {
	return (
		<Screen>
			<Txt variant="headline">Más</Txt>
			<View>
				{LINKS.map((link) => (
					<Pressable
						key={link.href}
						accessibilityRole="button"
						accessibilityLabel={`${link.label}: ${link.detail}`}
						android_ripple={{ color: color.well }}
						onPress={() => router.push(link.href)}
						style={styles.link}
					>
						<View style={styles.itemText}>
							<Txt variant="title">{link.label}</Txt>
							<Txt variant="small">{link.detail}</Txt>
						</View>
						<ChevronRight size={20} color={color.paper4} />
					</Pressable>
				))}
			</View>
		</Screen>
	);
}

export function ProfileScreen() {
	const { signOut, server } = useAuth();
	const { workspace } = useWorkspace();
	const me = useMe();
	const [leaving, setLeaving] = useState(false);
	const rows: [string, string | undefined][] = [
		["Nombre", me.data?.display_name],
		["Email", me.data?.email],
		["Tu zona horaria", me.data?.timezone],
		["Workspace", `${workspace.name} (${workspace.timezone})`],
		["Servidor", server],
	];
	return (
		<Screen back="Más">
			<Txt variant="headline">Perfil</Txt>
			{me.error ? (
				<ErrorNotice error={me.error} onRetry={() => me.refetch()} />
			) : !me.data ? (
				<Loading label="Cargando tu perfil" />
			) : (
				<View>
					{rows.map(([label, value]) => (
						<View key={label} style={styles.fact}>
							<Txt variant="label">{label}</Txt>
							<Txt selectable>{value}</Txt>
						</View>
					))}
				</View>
			)}
			<Button
				label="Cerrar sesión"
				variant="destructive"
				busy={leaving}
				onPress={() => {
					setLeaving(true);
					void signOut();
				}}
			/>
			<Txt variant="small">
				Se revoca la sesión en el servidor y se borran los tokens del teléfono.
			</Txt>
		</Screen>
	);
}

const styles = StyleSheet.create({
	item: { flexDirection: "row", gap: space.md, alignItems: "center" },
	itemText: { flex: 1 },
	link: {
		minHeight: TOUCH + 24,
		flexDirection: "row",
		alignItems: "center",
		gap: space.md,
		borderBottomWidth: 1,
		borderColor: color.ruleSoft,
		paddingVertical: space.sm,
	},
	fact: {
		borderBottomWidth: 1,
		borderColor: color.ruleSoft,
		paddingVertical: space.md,
		gap: 2,
	},
});
