import { QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { testQueryClient } from "@/test/render";
import { AttemptKeys, fingerprint, useIdempotentMutation } from "./idempotency";

function counterKeys() {
	let n = 0;
	return () => {
		n += 1;
		return `key-${n}`;
	};
}

describe("AttemptKeys", () => {
	it("reuses the key while the same body is retried", () => {
		const keys = new AttemptKeys(counterKeys());
		expect(keys.keyFor({ amount: "10.00", account_id: "a" })).toBe("key-1");
		// Mismo cuerpo con las claves en otro orden: mismo intento.
		expect(keys.keyFor({ account_id: "a", amount: "10.00" })).toBe("key-1");
	});

	it("starts a new attempt when the body changes or after a success", () => {
		const keys = new AttemptKeys(counterKeys());
		expect(keys.keyFor({ amount: "10.00" })).toBe("key-1");
		expect(keys.keyFor({ amount: "11.00" })).toBe("key-2");
		keys.settle();
		expect(keys.keyFor({ amount: "11.00" })).toBe("key-3");
	});

	it("fingerprints nested objects independently of key order", () => {
		expect(fingerprint({ b: 1, a: { d: 2, c: [1, 2] } })).toBe(
			fingerprint({ a: { c: [1, 2], d: 2 }, b: 1 }),
		);
	});
});

function wrapper({ children }: { children: ReactNode }) {
	return (
		<QueryClientProvider client={testQueryClient()}>
			{children}
		</QueryClientProvider>
	);
}

describe("useIdempotentMutation", () => {
	it("sends a double click once", async () => {
		let release: (value: string) => void = () => {};
		const mutationFn = vi.fn(
			(_body: { amount: string }, _key: string) =>
				new Promise<string>((resolve) => {
					release = resolve;
				}),
		);
		const { result } = renderHook(() => useIdempotentMutation({ mutationFn }), {
			wrapper,
		});

		let first: Promise<string | undefined> = Promise.resolve(undefined);
		let second: Promise<string | undefined> = Promise.resolve(undefined);
		act(() => {
			first = result.current.submit({ amount: "5.00" });
			second = result.current.submit({ amount: "5.00" });
		});
		await vi.waitFor(() => expect(mutationFn).toHaveBeenCalled());
		await act(async () => {
			release("tx-1");
			await first;
		});
		expect(await second).toBeUndefined();
		expect(mutationFn).toHaveBeenCalledTimes(1);
	});

	it("retries a failed attempt with the same key and uses a new one after success", async () => {
		const keys: string[] = [];
		let fail = true;
		const mutationFn = vi.fn(async (_body: { amount: string }, key: string) => {
			keys.push(key);
			if (fail) throw new Error("network");
			return "ok";
		});
		const { result } = renderHook(() => useIdempotentMutation({ mutationFn }), {
			wrapper,
		});

		await act(async () => {
			await result.current.submit({ amount: "5.00" });
		});
		await vi.waitFor(() => expect(result.current.error).toBeTruthy());
		fail = false;
		await act(async () => {
			await result.current.submit({ amount: "5.00" });
		});
		await act(async () => {
			await result.current.submit({ amount: "5.00" });
		});

		expect(keys).toHaveLength(3);
		expect(keys[0]).toBe(keys[1]);
		expect(keys[2]).not.toBe(keys[1]);
	});
});
