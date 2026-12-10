import type { APIRoute } from "astro";
import { authenticate } from "@/lib/server/auth";

/**
 * `POST /bff/auth/verify-email`: `{ token }` → cookies de sesión y `{ user }`,
 * como el login.
 */
export const POST: APIRoute = (ctx) => authenticate(ctx, "auth/verify-email");
