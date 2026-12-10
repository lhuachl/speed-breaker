import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import type { SecureStorage } from "@/api/session";

const memory = new Map<string, string>();

/**
 * Almacén cifrado del teléfono. En el navegador (solo para capturas de
 * desarrollo) no existe: se guarda en memoria, nunca en `localStorage`.
 */
export const secureStorage: SecureStorage =
	Platform.OS === "web"
		? {
				getItem: async (key) => memory.get(key) ?? null,
				setItem: async (key, value) => void memory.set(key, value),
				deleteItem: async (key) => void memory.delete(key),
			}
		: {
				getItem: (key) => SecureStore.getItemAsync(key),
				setItem: (key, value) => SecureStore.setItemAsync(key, value),
				deleteItem: (key) => SecureStore.deleteItemAsync(key),
			};
