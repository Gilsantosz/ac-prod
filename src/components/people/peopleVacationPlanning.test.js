import { describe, expect, it } from "vitest";
import { addCivilDays } from "@/lib/peopleCapacityDomain";
import {
  buildVacationPreview,
  findVacationSuggestions,
} from "./peopleVacationPlanning";

export const vacationFixture = () => ({
  data: {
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
        days: Array.from({ length: 365 }, (_, offset) => ({
          date: addCivilDays("2026-01-01", offset),
          is_workday: true,
          holiday: false,
          weekly_rest: false,
          compensatory_rest: false,
        })),
      },
    ],
    vacations: [],
    config: { rules_homologated: true },
  },
  form: {
    employment_id: "contract",
    period_id: "period",
    start_date: "2026-10-01",
    end_date: "2026-10-05",
    consent_split: true,
    abono_days: 0,
    notice_date: "2026-09-01",
  },
});

describe("vacation UI uses actual rights, calendars and existing parcel sets", () => {
  it("blocks a compatible preview and suggestions when other-sector legal history is unavailable", () => {
    const input = vacationFixture();
    input.data.vacation_periods[0].legal_context_complete = false;
    const context = buildVacationPreview(input);
    expect(context.validation.valid).toBe(false);
    expect(context.validation.blockers.map((item) => item.code)).toContain(
      "LEGAL_CONTEXT_INCOMPLETE",
    );
    expect(context.canSuggest).toBe(false);
    expect(
      findVacationSuggestions(context, {
        from: "2026-10-01",
        to: "2026-10-31",
      }),
    ).toHaveLength(0);
  });
  it("keeps unknown rights and unconfirmed rest flags unavailable for suggestions", () => {
    const input = vacationFixture();
    input.data.vacation_periods[0].validation_status = "pending";
    let preview = buildVacationPreview(input);
    expect(preview.request.entitlementDays).toBeNull();
    expect(preview.canSuggest).toBe(false);
    expect(preview.validation.blockers.map((item) => item.code)).toContain(
      "ENTITLEMENT_UNKNOWN",
    );
    input.data.vacation_periods[0].validation_status = "validated";
    delete input.data.calendars[0].days[0].weekly_rest;
    preview = buildVacationPreview(input);
    expect(preview.canSuggest).toBe(false);
    expect(preview.validation.blockers.map((item) => item.code)).toContain(
      "CALENDAR_INCOMPLETE",
    );
  });
  it("checks registered parcels without double charging their reserved days", () => {
    const input = vacationFixture();
    input.data.vacations = [
      {
        id: "existing",
        employment_id: "contract",
        period_id: "period",
        status: "approved",
        start_date: "2026-04-01",
        end_date: "2026-04-14",
        notice_date: "2026-03-01",
        abono_days: 0,
      },
    ];
    input.data.vacation_periods[0].available_days = 16;
    input.data.vacation_periods[0].reserved_days = 14;
    const preview = buildVacationPreview(input);
    expect(preview.validation.valid).toBe(true);
    expect(preview.validation.totalDays).toBe(19);
    expect(preview.request.availableDays).toBe(30);
    expect(preview.request.period.concessionStart).toBe("2026-01-01");
    input.data.vacation_periods[0].available_days = 0;
    expect(
      buildVacationPreview(input).validation.blockers.map((item) => item.code),
    ).toContain("BALANCE_EXCEEDED");
  });
  it("reconciles a counted record being edited and rejects invalid parceling", () => {
    const input = vacationFixture();
    input.record = {
      id: "current",
      employment_id: "contract",
      period_id: "period",
      status: "approved",
      start_date: "2026-10-01",
      end_date: "2026-10-14",
      abono_days: 0,
    };
    input.form.end_date = "2026-10-14";
    input.data.vacations = [
      input.record,
      {
        id: "existing",
        employment_id: "contract",
        period_id: "period",
        status: "completed",
        start_date: "2026-04-01",
        end_date: "2026-04-16",
        notice_date: "2026-03-01",
        abono_days: 0,
      },
    ];
    input.data.vacation_periods[0].available_days = 0;
    expect(buildVacationPreview(input).validation.valid).toBe(true);
    input.form.consent_split = false;
    expect(
      buildVacationPreview(input).validation.blockers.map((item) => item.code),
    ).toContain("CONSENT_MISSING");
  });
  it("suggests at most five in-range dates, preserving prior parcels and explicit rest windows", () => {
    const input = vacationFixture();
    input.data.vacations = [
      {
        id: "existing",
        employment_id: "contract",
        period_id: "period",
        status: "approved",
        start_date: "2026-10-01",
        end_date: "2026-10-14",
        notice_date: "2026-09-01",
        abono_days: 0,
      },
    ];
    input.data.vacation_periods[0].available_days = 16;
    const rest = input.data.calendars[0].days.find(
      (day) => day.date === "2026-10-17",
    );
    rest.weekly_rest = true;
    rest.is_workday = false;
    const context = buildVacationPreview(input);
    const dates = findVacationSuggestions(context, {
      from: "2026-10-01",
      to: "2026-10-31",
      limit: 20,
    });
    expect(dates).toHaveLength(5);
    expect(dates[0].startDate).toBe("2026-10-18");
    expect(dates.every((item) => item.endDate <= "2026-10-31")).toBe(true);
    expect(context.validation.blockers.map((item) => item.code)).toContain(
      "SEGMENT_OVERLAP",
    );
    expect(
      findVacationSuggestions(context, {
        from: "2026-10-15",
        to: "2026-10-19",
      }),
    ).toHaveLength(0);
  });
});
