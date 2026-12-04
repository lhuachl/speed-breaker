/// <reference types="astro/client" />

declare namespace App {
	interface Locals {
		/** `true` si la petición trae una cookie de sesión (no garantiza que siga viva). */
		hasSession: boolean;
	}
}
