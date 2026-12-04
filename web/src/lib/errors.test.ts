import { describe, expect, it } from "vitest";
import { ApiError } from "./api/client";
import { baseCatalog, catalog, describeError, mergeCatalogs } from "./errors";

const validation = (fields: Record<string, string>) =>
	new ApiError(
		422,
		"VALIDATION_FAILED",
		"the request is invalid",
		{ fields },
		"req_1",
	);

describe("describeError", () => {
	it("translates by code, never by the English message", () => {
		const described = describeError(
			new ApiError(403, "FORBIDDEN", "whatever text"),
		);
		expect(described.title).toBe(
			"Tu rol en este workspace no permite hacer esto.",
		);
	});

	it("prefers the scoped message", () => {
		const error = new ApiError(
			401,
			"UNAUTHENTICATED",
			"authentication is required",
		);
		expect(describeError(error, "auth.login").title).toBe(
			"El email o la contraseña no coinciden.",
		);
		expect(describeError(error).title).toBe(
			"Tu sesión terminó. Vuelve a entrar.",
		);
	});

	it("translates VALIDATION_FAILED field by field, with a generic fallback", () => {
		const described = describeError(
			validation({ email: "must be a valid email address", mystery: "nope" }),
			"auth.register",
		);
		expect(described.fields.email).toBe(
			"Escribe un email válido, como nombre@dominio.com.",
		);
		expect(described.fields.mystery).toBe("Revisa este campo.");
		expect(described.title).toBe("Revisa los campos marcados.");
	});

	it("keeps the request id and flags 5xx so the UI can offer to copy it", () => {
		const described = describeError(
			new ApiError(
				500,
				"INTERNAL_ERROR",
				"An unexpected error occurred.",
				{},
				"req_abc",
			),
		);
		expect(described.isServerError).toBe(true);
		expect(described.requestId).toBe("req_abc");
	});

	it("handles network errors and unknown codes", () => {
		expect(
			describeError(new ApiError(0, "NETWORK_ERROR", "fetch failed")).title,
		).toMatch(/conexión/);
		expect(describeError(new ApiError(418, "TEAPOT", "?")).title).toBe(
			"No se pudo completar la acción. Vuelve a intentarlo.",
		);
		expect(describeError(new Error("boom")).code).toBe("UNKNOWN");
	});
});

describe("catalog", () => {
	it("has a Spanish message for every API error code (ADR 0013)", () => {
		for (const code of [
			"RESOURCE_NOT_FOUND",
			"METHOD_NOT_ALLOWED",
			"VALIDATION_FAILED",
			"UNAUTHENTICATED",
			"FORBIDDEN",
			"CONFLICT",
			"IDEMPOTENCY_KEY_REUSED",
			"REQUEST_TIMEOUT",
			"RATE_LIMITED",
			"SERVICE_UNAVAILABLE",
			"INTERNAL_ERROR",
		]) {
			expect(catalog.codes[code], code).toBeTruthy();
		}
	});

	it("merges the feature parts from src/features/*/errors.ts", () => {
		expect(catalog.scoped["auth.login"]).toBeDefined();
		expect(catalog.scoped["time.start"]).toBeDefined();
	});

	it("merges additively: later parts add scopes and override single keys", () => {
		const merged = mergeCatalogs(
			baseCatalog,
			{
				scoped: { "x.y": { CONFLICT: "uno" } },
				fields: { "*": { email: "otro" } },
			},
			{ scoped: { "x.y": { FORBIDDEN: "dos" } } },
		);
		expect(merged.scoped["x.y"]).toEqual({ CONFLICT: "uno", FORBIDDEN: "dos" });
		expect(merged.fields["*"]?.email).toBe("otro");
		expect(merged.fields["*"]?.password).toBe(
			baseCatalog.fields?.["*"]?.password,
		);
	});
});
