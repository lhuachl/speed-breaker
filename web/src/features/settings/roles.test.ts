import { describe, expect, it } from "vitest";
import {
	atLeast,
	canAdminister,
	canLeave,
	canManageMember,
	grantableRoles,
} from "./roles";

describe("grantableRoles", () => {
	it("never offers owner, not even to an owner", () => {
		expect(grantableRoles("owner")).toEqual(["viewer", "editor", "admin"]);
	});

	it("lets an admin grant up to admin", () => {
		expect(grantableRoles("admin")).toEqual(["viewer", "editor", "admin"]);
	});

	it("gives editors and viewers nothing to grant (they are not admins)", () => {
		expect(grantableRoles("editor")).toEqual([]);
		expect(grantableRoles("viewer")).toEqual([]);
		expect(grantableRoles(undefined)).toEqual([]);
	});
});

describe("canManageMember", () => {
	it("lets admins manage editors, viewers and other admins", () => {
		expect(canManageMember("admin", "viewer")).toBe(true);
		expect(canManageMember("admin", "editor")).toBe(true);
		expect(canManageMember("admin", "admin")).toBe(true);
	});

	it("never touches an owner", () => {
		expect(canManageMember("admin", "owner")).toBe(false);
		expect(canManageMember("owner", "owner")).toBe(false);
	});

	it("does not let editors or viewers manage anyone", () => {
		expect(canManageMember("editor", "viewer")).toBe(false);
		expect(canManageMember("viewer", "viewer")).toBe(false);
	});

	it("manages oneself by leaving, not by changing one's own role", () => {
		expect(canManageMember("admin", "admin", true)).toBe(false);
	});
});

describe("canLeave and canAdminister", () => {
	it("lets everyone but the owner leave", () => {
		expect(canLeave("viewer")).toBe(true);
		expect(canLeave("editor")).toBe(true);
		expect(canLeave("admin")).toBe(true);
		expect(canLeave("owner")).toBe(false);
		expect(canLeave(null)).toBe(false);
	});

	it("follows the role hierarchy", () => {
		expect(canAdminister("owner")).toBe(true);
		expect(canAdminister("admin")).toBe(true);
		expect(canAdminister("editor")).toBe(false);
		expect(atLeast("editor", "viewer")).toBe(true);
		expect(atLeast("viewer", "editor")).toBe(false);
	});
});
