import { describe, expect, it } from "vitest";
import {
	isActivated,
	isDone,
	nextStep,
	progress,
	type StepFacts,
} from "./steps";
import { EMPTY_STATE, parseState } from "./storage";

const fresh: StepFacts = {
	zoneConfirmed: false,
	currencyCount: 0,
	projectCount: 0,
	hasTime: false,
	accountCount: 0,
	accountSkipped: false,
};

describe("onboarding steps", () => {
	it("starts with the time zone for a brand-new user", () => {
		expect(nextStep(fresh)).toBe("zona");
		expect(progress(fresh)).toEqual({ done: 0, total: 5 });
		expect(isActivated(fresh)).toBe(false);
	});

	it("follows the order and lets data, not clicks, mark project and timer", () => {
		const ready = { ...fresh, zoneConfirmed: true, currencyCount: 1 };
		expect(nextStep(ready)).toBe("proyecto");
		const withProject = { ...ready, projectCount: 1 };
		expect(nextStep(withProject)).toBe("temporizador");
		const measuring = { ...withProject, hasTime: true };
		expect(isActivated(measuring)).toBe(true);
		expect(nextStep(measuring)).toBe("cuenta");
	});

	it("treats the account as optional: skipping it finishes the guide", () => {
		const measuring: StepFacts = {
			...fresh,
			zoneConfirmed: true,
			currencyCount: 1,
			projectCount: 1,
			hasTime: true,
		};
		expect(isDone("cuenta", { ...measuring, accountSkipped: true })).toBe(true);
		expect(nextStep({ ...measuring, accountCount: 1 })).toBeNull();
		expect(progress({ ...measuring, accountCount: 1 })).toEqual({
			done: 5,
			total: 5,
		});
	});
});

describe("onboarding storage", () => {
	it("falls back to an empty state for missing or corrupt data", () => {
		expect(parseState(null)).toEqual(EMPTY_STATE);
		expect(parseState("{not json")).toEqual(EMPTY_STATE);
		expect(parseState("[1,2]")).toEqual(EMPTY_STATE);
	});

	it("keeps only well-formed fields", () => {
		const state = parseState(
			JSON.stringify({
				dismissed: true,
				zones: { a: true, b: "yes" },
				currencies: { a: ["USD", 3, "BOB"], b: "EUR" },
				accountSkipped: { a: true },
			}),
		);
		expect(state).toEqual({
			dismissed: true,
			zones: { a: true },
			currencies: { a: ["USD", "BOB"] },
			accountSkipped: { a: true },
		});
	});
});
