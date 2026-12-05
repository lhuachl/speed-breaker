import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TodayHeadline } from "./TodayHeadline";

const now = new Date("2026-12-04T15:00:00Z");

describe("TodayHeadline", () => {
	it("prints today's hours as the headline figure", () => {
		render(
			<TodayHeadline
				now={now}
				timeZone="America/La_Paz"
				totalSeconds={5 * 3600 + 42 * 60}
				ready
			/>,
		);
		expect(screen.getByTestId("today-hours")).toHaveTextContent("5:42");
	});

	it("drops the giant zero for an empty account so the first step stays in view", () => {
		render(
			<TodayHeadline
				now={now}
				timeZone="America/La_Paz"
				totalSeconds={0}
				ready
				showFigure={false}
			/>,
		);
		expect(screen.getByRole("heading", { name: "Hoy" })).toBeInTheDocument();
		expect(screen.queryByTestId("today-hours")).toBeNull();
	});
});
