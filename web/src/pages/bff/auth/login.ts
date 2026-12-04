import type { APIRoute } from "astro";
import { authenticate } from "@/lib/server/auth";

/** `POST /bff/auth/login`: `{ email, password }` → cookies de sesión y `{ user }`. */
export const POST: APIRoute = (ctx) => authenticate(ctx, "auth/login");
