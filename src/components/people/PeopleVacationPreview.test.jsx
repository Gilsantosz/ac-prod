import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import PeopleVacationPreview, {
  VacationPeriodProposal,
} from "./PeopleVacationPreview";
import { addCivilDays } from "@/lib/peopleCapacityDomain";

vi.mock("@/lib/sectorWorkspaceRuntime.mjs", () => ({
  getWorkspaceContext: () => ({ id: "LSM", name: "LSM" }),
}));

describe("vacation draft actions", () => {
  it("fills a legal alternative only through a draft callback and explains missing operational coverage", async () => {
    const user = userEvent.setup();
    const onUseDates = vi.fn();
    const data = {
      employments: [
        {
          id: "contract",
          calendar_id: "calendar",
          regime: "CLT",
          validation_status: "validated",
        },
      ],
      vacation_periods: [
        {
          id: "period",
          employment_id: "contract",
          acquisition_start: "2025-01-01",
          acquisition_end: "2025-12-31",
          concession_end: "2026-12-31",
          entitlement_days: 30,
          available_days: 30,
          reserved_days: 0,
          validation_status: "validated",
        },
      ],
      calendars: [
        {
          id: "calendar",
          revision: 1,
          validation_status: "validated",
          days: Array.from({ length: 31 }, (_, offset) => ({
            date: addCivilDays("2026-10-01", offset),
            is_workday: true,
            holiday: false,
            weekly_rest: false,
            compensatory_rest: false,
          })),
        },
      ],
      vacations: [],
      capacity: { incomplete: true },
    };
    render(
      <PeopleVacationPreview
        data={data}
        form={{
          employment_id: "contract",
          period_id: "period",
          start_date: "2026-10-01",
          end_date: "2026-10-05",
          notice_date: "2026-09-01",
        }}
        filters={{ from: "2026-10-01", to: "2026-10-31" }}
        onUseDates={onUseDates}
      />,
    );
    expect(
      screen.getByText(
        /A escala ou os modelos de capacidade ainda estão incompletos/,
      ),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Sugerir datas" }));
    expect(
      screen.getAllByRole("button", { name: "Usar no rascunho" }),
    ).toHaveLength(5);
    await user.click(
      screen.getAllByRole("button", { name: "Usar no rascunho" })[1],
    );
    expect(onUseDates).toHaveBeenCalledWith(
      expect.objectContaining({
        startDate: "2026-10-02",
        endDate: "2026-10-06",
      }),
    );
  });
  it("requires an explicit February anniversary policy and never invents vacation days", async () => {
    const user = userEvent.setup();
    const onApply = vi.fn();
    render(
      <VacationPeriodProposal
        employment={{ admission_date: "2024-02-29" }}
        onApply={onApply}
      />,
    );
    const action = screen.getByRole("button", {
      name: "Preencher proposta do primeiro período",
    });
    expect(action).toBeDisabled();
    await user.selectOptions(
      screen.getByLabelText("Política de aniversário de 29/02"),
      "march1",
    );
    await user.click(action);
    expect(onApply).toHaveBeenCalledWith(
      expect.objectContaining({
        acquisition_start: "2024-02-29",
        acquisition_end: "2025-02-28",
        concession_end: "2026-02-28",
        validation_status: "pending",
      }),
    );
    expect(onApply.mock.calls[0][0]).not.toHaveProperty("entitlement_days");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Confira a história laboral",
    );
  });
});
