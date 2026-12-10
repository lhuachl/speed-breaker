import type { APIRoute } from "astro";
import { relayAuth } from "@/lib/server/auth";

/**
 * `POST /bff/auth/register`: `{ display_name, email, password, timezone?, next? }`
 * → 202 `{ status }`. No abre sesión: hay que confirmar el correo (ADR 0015).
 */
export const POST: APIRoute = (ctx) => relayAuth(ctx, "auth/register");
