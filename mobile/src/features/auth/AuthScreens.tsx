/**
 * Entrar y crear cuenta, con el servidor como opción avanzada y la
 * verificación de email (`202 verification_sent` / `403 EMAIL_NOT_VERIFIED`).
 */
import { router } from "expo-router";
import { type ReactNode, useState } from "react";
import {
	KeyboardAvoidingView,
	ScrollView,
	StyleSheet,
	View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { resendVerification } from "@/api/auth";
import { type DescribedError, describeError } from "@/api/errors";
import { normalizeServerUrl } from "@/api/server";
import { deviceTimeZone } from "@/lib/time";
import { useAuth } from "@/state/auth";
import { BrandMark } from "@/ui/banded";
import { Button, Field } from "@/ui/controls";
import { Txt } from "@/ui/Txt";
import { color, space } from "@/ui/theme";

function Poster({ children }: { children: ReactNode }) {
	const insets = useSafeAreaInsets();
	return (
		<KeyboardAvoidingView behavior="padding" style={styles.screen}>
			<ScrollView
				keyboardShouldPersistTaps="handled"
				contentContainerStyle={[
					styles.content,
					{
						paddingTop: insets.top + space.xxl,
						paddingBottom: insets.bottom + space.xxl,
					},
				]}
			>
				<BrandMark size={54} />
				{children}
			</ScrollView>
		</KeyboardAvoidingView>
	);
}

function Problem({ error }: { error: DescribedError | null }) {
	if (!error) return null;
	return (
		<View accessibilityRole="alert" style={styles.problem}>
			<Txt variant="strong">{error.title}</Txt>
			{error.isServerError && error.requestId ? (
				<Txt variant="small" selectable>
					Código de la petición: {error.requestId}
				</Txt>
			) : null}
		</View>
	);
}

const local = (title: string): DescribedError => ({
	title,
	fields: {},
	requestId: null,
	isServerError: false,
	code: "LOCAL",
	status: 0,
});

/** Dirección del servidor: plegada salvo que se quiera cambiar. */
function useServerField() {
	const { server } = useAuth();
	const [shown, setShown] = useState(false);
	const [typed, setTyped] = useState<string | null>(null);
	const [error, setError] = useState<string>();
	const value = typed ?? server;
	return {
		/** URL validada, o `null` (y muestra el problema). */
		resolve(): string | null {
			const result = normalizeServerUrl(value, __DEV__);
			if (result.ok) {
				setError(undefined);
				return result.url;
			}
			setShown(true);
			setError(result.message);
			return null;
		},
		element: shown ? (
			<Field
				label="Servidor"
				value={value}
				onChangeText={setTyped}
				placeholder="https://api.ejemplo.com"
				autoCapitalize="none"
				autoCorrect={false}
				keyboardType="url"
				error={error}
				hint="Avanzado: solo si usas tu propia instalación."
			/>
		) : (
			<View>
				<Button
					label="Servidor (avanzado)"
					variant="ghost"
					onPress={() => setShown(true)}
				/>
				<Txt variant="small" style={styles.centered}>
					{value}
				</Txt>
			</View>
		),
	};
}

function Resend({ server, email }: { server: string; email: string }) {
	const [state, setState] = useState<"idle" | "busy" | "sent">("idle");
	const [error, setError] = useState<DescribedError | null>(null);
	return (
		<View style={styles.stack}>
			<Button
				label="Reenviar correo"
				variant="outline"
				busy={state === "busy"}
				onPress={() => {
					setState("busy");
					setError(null);
					resendVerification(server, email).then(
						() => setState("sent"),
						(cause) => {
							setError(describeError(cause, "auth.resend"));
							setState("idle");
						},
					);
				}}
			/>
			{state === "sent" ? (
				<Txt accessibilityLiveRegion="polite" style={{ color: color.verde }}>
					Si la cuenta está pendiente, te llegará un correo nuevo.
				</Txt>
			) : null}
			<Problem error={error} />
		</View>
	);
}

export function LoginScreen() {
	const { signIn } = useAuth();
	const servers = useServerField();
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<DescribedError | null>(null);
	const [unverified, setUnverified] = useState<{
		server: string;
		email: string;
	} | null>(null);

	const submit = async () => {
		if (busy) return;
		const address = email.trim();
		if (!address || !password) {
			setError(local("Escribe tu email y tu contraseña."));
			return;
		}
		const server = servers.resolve();
		if (!server) return;
		setBusy(true);
		setError(null);
		setUnverified(null);
		try {
			await signIn(server, { email: address, password });
		} catch (cause) {
			const described = describeError(cause, "auth.login");
			setError(described);
			if (described.code === "EMAIL_NOT_VERIFIED") {
				setUnverified({ server, email: address });
			}
			setBusy(false);
		}
	};

	return (
		<Poster>
			<View>
				<Txt variant="headline">Entrar</Txt>
				<Txt style={{ color: color.paper3 }}>
					Vuelve a tu día: tareas, temporizador y horas.
				</Txt>
			</View>
			<Field
				label="Email"
				value={email}
				onChangeText={setEmail}
				autoCapitalize="none"
				autoComplete="email"
				keyboardType="email-address"
				placeholder="nombre@dominio.com"
				error={error?.fields.email}
			/>
			<Field
				label="Contraseña"
				password
				value={password}
				onChangeText={setPassword}
				autoCapitalize="none"
				autoComplete="current-password"
				error={error?.fields.password}
				onSubmitEditing={submit}
			/>
			<Problem error={error} />
			{unverified ? <Resend {...unverified} /> : null}
			<Button label="Entrar" busy={busy} onPress={submit} />
			<Button
				label="Crear cuenta"
				variant="outline"
				onPress={() => router.push("/registro")}
			/>
			{servers.element}
		</Poster>
	);
}

export function RegisterScreen() {
	const { signUp } = useAuth();
	const servers = useServerField();
	const [name, setName] = useState("");
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<DescribedError | null>(null);
	const [sent, setSent] = useState<{ server: string; email: string } | null>(
		null,
	);
	const back = () =>
		router.canGoBack() ? router.back() : router.replace("/entrar");

	const submit = async () => {
		if (busy) return;
		if (!name.trim() || !email.trim() || !password) {
			setError(local("Escribe tu nombre, tu email y una contraseña."));
			return;
		}
		const server = servers.resolve();
		if (!server) return;
		setBusy(true);
		setError(null);
		try {
			const result = await signUp(server, {
				display_name: name.trim(),
				email: email.trim(),
				password,
				timezone: deviceTimeZone(),
			});
			if (result === "verification_sent") {
				setSent({ server, email: email.trim() });
				setBusy(false);
			}
		} catch (cause) {
			setError(describeError(cause, "auth.register"));
			setBusy(false);
		}
	};

	if (sent) {
		return (
			<Poster>
				<Txt variant="headline">Revisa tu correo</Txt>
				<Txt>
					Enviamos un enlace a {sent.email}. Ábrelo para verificar la cuenta y
					vuelve aquí para entrar.
				</Txt>
				<Button label="Ya la verifiqué: entrar" onPress={back} />
				<Resend {...sent} />
			</Poster>
		);
	}

	return (
		<Poster>
			<View>
				<Txt variant="headline">Crear cuenta</Txt>
				<Txt style={{ color: color.paper3 }}>
					Proyectos, horas y dinero en el mismo sitio.
				</Txt>
			</View>
			<Field
				label="Nombre"
				value={name}
				onChangeText={setName}
				autoComplete="name"
				placeholder="Como quieres que te llamemos"
				error={error?.fields.display_name}
			/>
			<Field
				label="Email"
				value={email}
				onChangeText={setEmail}
				autoCapitalize="none"
				autoComplete="email"
				keyboardType="email-address"
				placeholder="nombre@dominio.com"
				error={error?.fields.email}
			/>
			<Field
				label="Contraseña"
				password
				value={password}
				onChangeText={setPassword}
				autoCapitalize="none"
				autoComplete="new-password"
				hint="Entre 12 y 128 caracteres."
				error={error?.fields.password}
				onSubmitEditing={submit}
			/>
			<Problem error={error} />
			<Button label="Crear cuenta" busy={busy} onPress={submit} />
			<Button label="Ya tengo cuenta" variant="ghost" onPress={back} />
			{servers.element}
		</Poster>
	);
}

const styles = StyleSheet.create({
	screen: { flex: 1, backgroundColor: color.ground },
	content: { paddingHorizontal: space.lg, gap: space.lg },
	stack: { gap: space.sm },
	problem: {
		borderWidth: 1,
		borderColor: color.fucsia,
		padding: space.md,
		gap: space.xs,
	},
	centered: { textAlign: "center" },
});
