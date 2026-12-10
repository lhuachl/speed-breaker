import { Anton_400Regular } from "@expo-google-fonts/anton/400Regular";
import { Archivo_400Regular } from "@expo-google-fonts/archivo/400Regular";
import { Archivo_400Regular_Italic } from "@expo-google-fonts/archivo/400Regular_Italic";
import { Archivo_600SemiBold } from "@expo-google-fonts/archivo/600SemiBold";
import { Archivo_800ExtraBold } from "@expo-google-fonts/archivo/800ExtraBold";
import { QueryClientProvider } from "@tanstack/react-query";
import { useFonts } from "expo-font";
import { DarkTheme, Stack, ThemeProvider } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthProvider, useAuth } from "@/state/auth";
import { createQueryClient, watchAppFocus } from "@/state/query";
import { SnackbarProvider } from "@/ui/overlays";
import { color } from "@/ui/theme";

void SplashScreen.preventAutoHideAsync().catch(() => {});

const theme = {
	...DarkTheme,
	colors: {
		...DarkTheme.colors,
		background: color.ground,
		card: color.ground,
		text: color.paper,
		border: color.rule,
		primary: color.amarillo,
	},
};

function Routes({ fontsReady }: { fontsReady: boolean }) {
	const { status } = useAuth();
	const ready = fontsReady && status !== "loading";
	useEffect(() => {
		if (ready) void SplashScreen.hideAsync().catch(() => {});
	}, [ready]);
	if (!ready) return null;
	return (
		<Stack
			screenOptions={{
				headerShown: false,
				// Movimiento horizontal, como el resto del mundo visual.
				animation: "slide_from_right",
				contentStyle: { backgroundColor: color.ground },
			}}
		>
			<Stack.Protected guard={status === "in"}>
				<Stack.Screen name="(app)" />
			</Stack.Protected>
			<Stack.Protected guard={status === "out"}>
				<Stack.Screen name="entrar" />
				<Stack.Screen name="registro" />
			</Stack.Protected>
		</Stack>
	);
}

export default function RootLayout() {
	const [queryClient] = useState(createQueryClient);
	const [loaded, fontError] = useFonts({
		Anton_400Regular,
		Archivo_400Regular,
		Archivo_400Regular_Italic,
		Archivo_600SemiBold,
		Archivo_800ExtraBold,
	});
	useEffect(watchAppFocus, []);
	return (
		<SafeAreaProvider>
			<ThemeProvider value={theme}>
				<QueryClientProvider client={queryClient}>
					<AuthProvider>
						<SnackbarProvider>
							<StatusBar style="light" />
							<Routes fontsReady={loaded || Boolean(fontError)} />
						</SnackbarProvider>
					</AuthProvider>
				</QueryClientProvider>
			</ThemeProvider>
		</SafeAreaProvider>
	);
}
