import type { APIRoute } from "astro";
import { authenticate } from "@/lib/server/auth";

/**
 * `POST /bff/auth/register`: `{ display_name, email, password, timezone? }` →
 * cookies de sesión y `{ user }`. La API crea también el workspace personal.
 */
export const POST: APIRoute = (ctx) => authenticate(ctx, "auth/register");
