import type { APIRoute } from "astro";
import { relayAuth } from "@/lib/server/auth";

/** `POST /bff/auth/resend-verification`: `{ email }` → 202 `{ status }`. */
export const POST: APIRoute = (ctx) =>
	relayAuth(ctx, "auth/resend-verification");
