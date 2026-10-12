import { describe, expect, it } from "vitest";
import {
  addCivilDays,
  addCivilYears,
  assessVacationInterruption,
  buildVacationPeriod,
  civilDate,
  civilVacationInterval,
  computeEmployeeAvailability,
  computePeopleCapacity,
  daysInclusive,
  instantMs,
  latestVacationStart,
  nextScheduledWorkInstant,
  subtractIntervals,
  suggestVacationDates,
  unionIntervals,
  vacationEntitlement,
  vacationOperationalInterval,
  vacationRuleVersion,
  validateVacationRequest,
  zonedCivilMidnight,
  zonedDateTimeToInstant,
} from "./peopleCapacityDomain";

const period = { ...buildVacationPeriod("2024-12-16"), projected: false };
const dateRange = (start, days) =>
  Array.from({ length: days }, (_, index) => ({
    date: addCivilDays(start, index),
    isWorkday: true,
    holiday: false,
    weeklyRest: false,
  }));
const request = (
  segments = [{ startDate: "2026-10-05", days: 30 }],
  overrides = {},
) => ({
  period,
  entitlementDays: 30,
  availableDays: 30,
  segments,
  calendar: {
    complete: true,
    revision: "calendar/7",
    days: dateRange("2026-01-01", 365),
  },
  noticeDate: "2026-09-01",
  paymentDate: "2026-10-02",
  consent: true,
  rulesValidated: true,
  mode: "approval",
  ...overrides,
});
const codes = (result) => result.blockers.map((blocker) => blocker.code);
const shift = (
  key = "lsm/corte/1/pieces",
  start = "2026-10-05T06:00:00-03:00",
  end = "2026-10-05T14:00:00-03:00",
) => ({ key, start, end });
const absence = (
  kind = "vacation",
  start = shift().start,
  end = shift().end,
) => ({ kind, start, end, status: "confirmed" });

describe("datas civis e vigência legal explícitas", () => {
  it("calcula aquisitivo/concessivo inclusivos e último início correto", () => {
    expect(buildVacationPeriod("2024-12-16")).toMatchObject({
      acquisitionStart: "2024-12-16",
      acquisitionEnd: "2025-12-15",
      concessionStart: "2025-12-16",
      concessionEnd: "2026-12-15",
    });
    expect(latestVacationStart("2026-12-15", 30)).toBe("2026-11-16");
    expect(daysInclusive("2026-11-16", "2026-12-15")).toBe(30);
  });
  it("não normaliza datas inexistentes e atravessa mês/ano/bissexto", () => {
    expect(() => civilDate("2026-02-29")).toThrow();
    expect(() => civilDate("2026-04-31")).toThrow();
    expect(() => civilDate("12/10/2026")).toThrow();
    expect(addCivilDays("2024-02-28", 1)).toBe("2024-02-29");
    expect(addCivilDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addCivilDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(() => daysInclusive("2026-10-10", "2026-10-09")).toThrow();
  });
  it("exige política explícita para aniversário em 29/02", () => {
    expect(() => buildVacationPeriod("2024-02-29")).toThrow(/política/);
    expect(
      buildVacationPeriod("2024-02-29", { anniversaryPolicy: "march1" })
        .acquisitionEnd,
    ).toBe("2025-02-28");
    expect(
      buildVacationPeriod("2024-02-29", { anniversaryPolicy: "feb28" })
        .acquisitionEnd,
    ).toBe("2025-02-27");
    expect(addCivilYears("2024-02-29", 4)).toBe("2028-02-29");
  });
  it("mantém Lei15.371 sem efeitos antecipados em 2026", () => {
    expect(vacationRuleVersion("2026-12-31")).toBe("clt-general/2026-10-12");
    expect(vacationRuleVersion("2027-01-01")).toBe("clt-general/2027-01-01");
    expect(
      validateVacationRequest(
        request(undefined, { paternityContinuousVacation: true }),
      ).warnings,
    ).toContainEqual(
      expect.objectContaining({ code: "PATERNITY_NOT_EFFECTIVE" }),
    );
  });
  it("converte início/fim civis inclusivos no fuso para intervalo exclusivo", () => {
    const interval = vacationOperationalInterval("2026-10-05", "2026-10-09");
    expect(new Date(interval.startMs).toISOString()).toBe(
      "2026-10-05T03:00:00.000Z",
    );
    expect(new Date(interval.endMs).toISOString()).toBe(
      "2026-10-10T03:00:00.000Z",
    );
    expect((interval.endMs - interval.startMs) / 3_600_000).toBe(120);
    expect(() => zonedCivilMidnight("2018-11-04")).toThrow(/inexistente/);
  });
  it("conversão local respeita DST histórico e obriga resolver instante ambíguo", () => {
    expect(zonedDateTimeToInstant({ date: "2018-12-01", time: "06:30" })).toBe(
      "2018-12-01T08:30:00.000Z",
    );
    expect(zonedDateTimeToInstant({ date: "2026-10-05", time: "06:30" })).toBe(
      "2026-10-05T09:30:00.000Z",
    );
    expect(() =>
      zonedDateTimeToInstant({ date: "2019-02-16", time: "23:30" }),
    ).toThrow(/ambíguo/);
    expect(
      zonedDateTimeToInstant({
        date: "2019-02-16",
        time: "23:30",
        disambiguation: "earlier",
      }),
    ).toBe("2019-02-17T01:30:00.000Z");
    expect(
      zonedDateTimeToInstant({
        date: "2019-02-16",
        time: "23:30",
        disambiguation: "later",
      }),
    ).toBe("2019-02-17T02:30:00.000Z");
    expect(civilVacationInterval("2018-12-01", "2018-12-01")).toEqual({
      start: "2018-12-01T02:00:00.000Z",
      end: "2018-12-02T02:00:00.000Z",
    });
  });
});

describe("direito validado, faltas computáveis e interrupções", () => {
  it.each([
    [5, 30],
    [6, 24],
    [14, 24],
    [15, 18],
    [23, 18],
    [24, 12],
    [32, 12],
    [33, 0],
  ])("limiar de %i faltas gera %i dias", (count, days) => {
    expect(
      vacationEntitlement({
        validatedCountableAbsences: count,
        validated: true,
      }).days,
    ).toBe(days);
  });
  it("não presume direito nem converte ausência parcial ou não validada em falta legal", () => {
    expect(vacationEntitlement().days).toBeNull();
    expect(
      vacationEntitlement({ validatedCountableAbsences: 0 }).days,
    ).toBeNull();
    expect(
      vacationEntitlement({ validatedCountableAbsences: 0.5, validated: true })
        .days,
    ).toBeNull();
    expect(
      vacationEntitlement({ validatedCountableAbsences: 33, validated: true }),
    ).toMatchObject({ days: 0, needsReview: true });
  });
  it("mais de seis meses classificados interrompe; exatamente seis não", () => {
    const benefit = {
      type: "temporary_incapacity_benefit",
      validated: true,
      withinAcquisition: true,
      countableMonths: 6,
      returnDate: "2026-10-05",
    };
    expect(assessVacationInterruption({ events: [benefit] }).lossApplies).toBe(
      false,
    );
    expect(
      assessVacationInterruption({
        events: [{ ...benefit, countableMonths: 6.01 }],
      }),
    ).toMatchObject({
      lossApplies: true,
      restartDate: "2026-10-05",
      preserveAcquiredPeriods: true,
    });
  });
  it("episódios descontínuos precisam de duração computável e classificação validadas", () => {
    const event = {
      type: "work_accident_benefit",
      validated: true,
      withinAcquisition: true,
      countableMonths: 3.5,
      returnDate: "2026-10-05",
    };
    expect(
      assessVacationInterruption({
        events: [event, { ...event, returnDate: "2026-11-05" }],
      }).restartDate,
    ).toBe("2026-11-05");
    expect(
      assessVacationInterruption({
        events: [{ ...event, countableMonths: null }],
      }),
    ).toMatchObject({ lossApplies: false, needsReview: true });
    expect(
      assessVacationInterruption({
        events: [{ ...event, validated: false, countableMonths: 7 }],
      }).lossApplies,
    ).toBe(false);
  });
  it("maternidade e afastamento genérico não disparam art133 automaticamente", () => {
    expect(
      assessVacationInterruption({
        events: [
          {
            type: "maternity",
            validated: true,
            withinAcquisition: true,
            countableMonths: 7,
          },
        ],
      }).lossApplies,
    ).toBe(false);
    expect(
      assessVacationInterruption({
        events: [
          {
            type: "leave",
            days: 240,
            validated: true,
            withinAcquisition: true,
          },
        ],
      }).lossApplies,
    ).toBe(false);
    expect(
      assessVacationInterruption({
        events: [
          {
            type: "paid_leave",
            days: 31,
            validated: true,
            withinAcquisition: true,
          },
        ],
      }),
    ).toMatchObject({
      lossApplies: true,
      restartDate: null,
      needsReview: true,
    });
  });
});

describe("validação das concessões individuais", () => {
  it.each([
    [20, 5, 5],
    [14, 8, 8],
  ])("aceita parcelas %j com consentimento", (...parts) => {
    const lengths = parts.flat();
    const starts = ["2026-02-02", "2026-06-01", "2026-10-05"];
    const result = validateVacationRequest(
      request(
        lengths.map((days, index) => ({
          days,
          startDate: starts[index],
          noticeDate: addCivilDays(starts[index], -30),
          paymentDate: addCivilDays(starts[index], -2),
        })),
      ),
    );
    expect(result.blockers).toEqual([]);
    expect(result.officialApproval).toBe(false);
  });
  it("rejeita 10+10+10 e falta de consentimento", () => {
    const segments = [10, 10, 10].map((days, index) => ({
      days,
      startDate: ["2026-02-02", "2026-06-01", "2026-10-05"][index],
    }));
    expect(codes(validateVacationRequest(request(segments)))).toContain(
      "SEGMENT_MINIMUM",
    );
    expect(
      codes(
        validateVacationRequest(
          request(
            [
              { startDate: "2026-02-02", days: 20 },
              { startDate: "2026-06-01", days: 10 },
            ],
            { consent: false },
          ),
        ),
      ),
    ).toContain("CONSENT_MISSING");
  });
  it("aceita direito12 integral, rejeita direito18 em14+4, considera parcelas canceladas", () => {
    expect(
      validateVacationRequest(
        request([{ startDate: "2026-10-05", days: 12 }], {
          entitlementDays: 12,
          availableDays: 12,
        }),
      ).valid,
    ).toBe(true);
    expect(
      codes(
        validateVacationRequest(
          request(
            [
              { startDate: "2026-02-02", days: 14 },
              { startDate: "2026-06-01", days: 4 },
            ],
            { entitlementDays: 18, availableDays: 18 },
          ),
        ),
      ),
    ).toContain("SEGMENT_MINIMUM");
    expect(
      validateVacationRequest(
        request([
          { startDate: "2026-10-05", days: 30 },
          { startDate: "2026-11-05", days: 7, status: "cancelled" },
        ]),
      ).totalDays,
    ).toBe(30);
  });
  it("saldo zero e desconhecido nunca viram30", () => {
    expect(
      codes(
        validateVacationRequest(
          request(undefined, { entitlementDays: 0, availableDays: 0 }),
        ),
      ),
    ).toContain("ENTITLEMENT_EXCEEDED");
    expect(
      codes(
        validateVacationRequest(
          request(undefined, { entitlementDays: null, availableDays: null }),
        ),
      ),
    ).toContain("ENTITLEMENT_UNKNOWN");
  });
  it("último dia fora concessivo e aquisição projetada bloqueiam aprovação", () => {
    expect(
      validateVacationRequest(request([{ startDate: "2026-11-16", days: 30 }]))
        .valid,
    ).toBe(true);
    expect(
      codes(
        validateVacationRequest(
          request([{ startDate: "2026-11-17", days: 30 }]),
        ),
      ),
    ).toContain("AFTER_CONCESSION");
    expect(
      codes(
        validateVacationRequest(
          request(undefined, { period: { ...period, projected: true } }),
        ),
      ),
    ).toContain("PROJECTED_PERIOD");
  });
  it.each([0, 1, 2])(
    "feriado no início ou %i dias depois bloqueia",
    (offset) => {
      const base = request();
      base.calendar.days.find(
        (day) => day.date === addCivilDays("2026-10-05", offset),
      ).holiday = true;
      expect(codes(validateVacationRequest(base))).toContain(
        offset === 0 ? "START_ON_REST" : "START_BEFORE_REST",
      );
    },
  );
  it("DSR fora de domingo e folga compensatória usam calendário individual", () => {
    const base = request();
    base.calendar.days.find((day) => day.date === "2026-10-07").weeklyRest =
      true;
    expect(codes(validateVacationRequest(base))).toContain("START_BEFORE_REST");
    const compensatory = request();
    compensatory.calendar.days.find(
      (day) => day.date === "2026-10-05",
    ).compensatoryRest = true;
    expect(codes(validateVacationRequest(compensatory))).toContain(
      "START_ON_REST",
    );
  });
  it("sem calendário íntegro ou sem DSR da janela não autoriza", () => {
    expect(
      codes(
        validateVacationRequest(
          request(undefined, {
            calendar: { complete: false, revision: "x", days: [] },
          }),
        ),
      ),
    ).toContain("CALENDAR_INCOMPLETE");
    const base = request();
    base.calendar.days = base.calendar.days.filter(
      (day) => day.date !== "2026-10-07",
    );
    expect(codes(validateVacationRequest(base))).toContain(
      "REST_WINDOW_UNKNOWN",
    );
  });
  it("aviso30passa, aviso29não; pagamento tardio permanece separado da concessão", () => {
    expect(
      validateVacationRequest(request(undefined, { noticeDate: "2026-09-05" }))
        .valid,
    ).toBe(true);
    expect(
      codes(
        validateVacationRequest(
          request(undefined, { noticeDate: "2026-09-06" }),
        ),
      ),
    ).toContain("NOTICE_SHORT");
    expect(
      validateVacationRequest(request(undefined, { paymentDate: "2026-10-03" }))
        .warnings,
    ).not.toContainEqual(expect.objectContaining({ code: "PAYMENT_LATE" }));
    expect(
      validateVacationRequest(request(undefined, { paymentDate: "2026-10-04" }))
        .warnings,
    ).toContainEqual(expect.objectContaining({ code: "PAYMENT_LATE" }));
  });
  it("abono30/10com14+6 válido; direito24não admite abono10; prazo15exato", () => {
    const segments = [
      { startDate: "2026-02-02", days: 14, noticeDate: "2026-01-01" },
      { startDate: "2026-10-05", days: 6 },
    ];
    expect(
      validateVacationRequest(
        request(segments, {
          cashOutDays: 10,
          cashOutRequestDate: "2025-11-30",
        }),
      ).valid,
    ).toBe(true);
    expect(
      codes(
        validateVacationRequest(
          request(segments, {
            entitlementDays: 24,
            cashOutDays: 10,
            cashOutRequestDate: "2025-11-30",
          }),
        ),
      ),
    ).toContain("CASH_OUT_LIMIT");
    expect(
      codes(
        validateVacationRequest(
          request(segments, {
            cashOutDays: 10,
            cashOutRequestDate: "2025-12-01",
          }),
        ),
      ),
    ).toContain("CASH_OUT_REQUEST_LATE");
  });
  it("sobreposição e regime excepcional não são concessão válida", () => {
    expect(
      codes(
        validateVacationRequest(
          request([
            { startDate: "2026-10-05", days: 14 },
            { startDate: "2026-10-10", days: 16 },
          ]),
        ),
      ),
    ).toContain("SEGMENT_OVERLAP");
    expect(
      codes(
        validateVacationRequest(request(undefined, { regime: "collective" })),
      ),
    ).toContain("SPECIAL_REGIME");
    expect(
      codes(
        validateVacationRequest(request(undefined, { rulesValidated: false })),
      ),
    ).toContain("RULES_UNVALIDATED");
  });
  it("entradas incompletas ou contraditórias resultam em bloqueio legível", () => {
    expect(
      codes(
        validateVacationRequest(
          request(undefined, { period: { concessionEnd: "bad" } }),
        ),
      ),
    ).toContain("PERIOD_INVALID");
    expect(
      codes(validateVacationRequest(request(undefined, { segments: 10 }))),
    ).toContain("SEGMENTS_MISSING");
    expect(
      codes(
        validateVacationRequest(
          request([{ startDate: "2026-10-05", days: 30, status: "cancelled" }]),
        ),
      ),
    ).toContain("NO_ACTIVE_SEGMENTS");
    const base = request();
    base.calendar.days.push({ date: "2026-10-05", isWorkday: false });
    expect(codes(validateVacationRequest(base))).toContain(
      "CALENDAR_DUPLICATE",
    );
  });
  it("sugestões ordenadas são simulações explicáveis e não presumem impacto", () => {
    const result = suggestVacationDates({
      request: request(undefined, { mode: "planning" }),
      from: "2026-10-05",
      to: "2026-10-07",
      days: 12,
      scoreDate: ({ startDate }) => (startDate === "2026-10-06" ? 0 : 10),
    });
    expect(result[0].startDate).toBe("2026-10-06");
    expect(result[0].validation.officialApproval).toBe(false);
    expect(result[0].reasons).toHaveLength(2);
    expect(
      suggestVacationDates({
        request: request(),
        from: "2026-10-05",
        to: "2026-10-05",
        days: 12,
      })[0].score,
    ).toBeNull();
  });
});

describe("intervalos de disponibilidade e absenteísmo", () => {
  it("exige fuso explícito e une sobreposições/intervalos adjacentes", () => {
    expect(() => instantMs("2026-10-05T06:00:00")).toThrow(/fuso/);
    expect(() => instantMs("2026-10-05T24:00:00Z")).toThrow(/Horário/);
    expect(
      unionIntervals([
        { startMs: 1, endMs: 5 },
        { startMs: 3, endMs: 7 },
        { startMs: 7, endMs: 9 },
      ]),
    ).toEqual([{ startMs: 1, endMs: 9 }]);
    expect(
      subtractIntervals(
        [{ startMs: 1, endMs: 10 }],
        [{ startMs: 3, endMs: 7 }],
      ),
    ).toEqual([
      { startMs: 1, endMs: 3 },
      { startMs: 7, endMs: 10 },
    ]);
  });
  it.each(["1", "12", "123", "1234", "12345", "123456"])(
    "aceita fração PostgreSQL de1a6 dígitos: %s",
    (fraction) => {
      const timestamp = "2026-10-05T06:00:00." + fraction + "-03:00";
      const normalized =
        "2026-10-05T09:00:00." + fraction.slice(0, 3).padEnd(3, "0") + "Z";
      expect(instantMs(timestamp)).toBe(Date.parse(normalized));
    },
  );
  it("pausas não produtivas e ausências sobrepostas retiram cada hora uma vez", () => {
    const result = computeEmployeeAvailability({
      employeeId: "p1",
      schedule: [
        {
          ...shift(),
          breaks: [
            {
              start: "2026-10-05T10:00:00-03:00",
              end: "2026-10-05T11:00:00-03:00",
            },
          ],
        },
      ],
      absences: [
        absence(
          "partial",
          "2026-10-05T09:00:00-03:00",
          "2026-10-05T12:00:00-03:00",
        ),
        absence(
          "partial",
          "2026-10-05T11:00:00-03:00",
          "2026-10-05T13:00:00-03:00",
        ),
      ],
    });
    expect(result).toMatchObject({
      baseHours: 7,
      availableHours: 4,
      absenceHours: 3,
      complete: true,
    });
  });
  it("férias não entram no numerador de faltas nem duplicam ausência", () => {
    const result = computeEmployeeAvailability({
      employeeId: "p1",
      schedule: [shift()],
      absences: [absence(), absence("partial")],
    });
    expect(result).toMatchObject({
      vacationHours: 8,
      absenceHours: 0,
      availableHours: 0,
      expectedHours: 0,
      absenteeismPct: null,
    });
  });
  it("turno noturno e retorno após fim civil preservam horas", () => {
    const night = shift(
      "k",
      "2026-10-09T22:00:00-03:00",
      "2026-10-10T06:00:00-03:00",
    );
    const vacation = vacationOperationalInterval("2026-10-05", "2026-10-09");
    const result = computeEmployeeAvailability({
      employeeId: "p1",
      schedule: [night],
      absences: [{ ...vacation, kind: "vacation", status: "approved" }],
    });
    expect(result).toMatchObject({
      baseHours: 8,
      vacationHours: 2,
      availableHours: 6,
    });
    expect(nextScheduledWorkInstant([night], vacation.endMs)).toBe(
      vacation.endMs,
    );
  });
  it("retorno não ocorre durante pausa não produtiva da escala", () => {
    const schedule = [
      {
        ...shift(),
        breaks: [
          {
            start: "2026-10-05T10:00:00-03:00",
            end: "2026-10-05T11:00:00-03:00",
          },
        ],
      },
    ];
    expect(
      nextScheduledWorkInstant(schedule, "2026-10-05T10:30:00-03:00"),
    ).toBe(instantMs("2026-10-05T11:00:00-03:00"));
  });
  it("cinco dias de férias só intersectam cinco jornadas e não retiram mês inteiro", () => {
    const schedule = Array.from({ length: 20 }, (_, index) =>
      shift(
        "k",
        `${addCivilDays("2026-10-01", index)}T06:00:00-03:00`,
        `${addCivilDays("2026-10-01", index)}T14:00:00-03:00`,
      ),
    );
    const result = computeEmployeeAvailability({
      employeeId: "p1",
      schedule,
      absences: [
        {
          ...vacationOperationalInterval("2026-10-05", "2026-10-09"),
          kind: "vacation",
          status: "approved",
        },
      ],
    });
    expect(result).toMatchObject({
      baseHours: 160,
      vacationHours: 40,
      availableHours: 120,
    });
  });
  it("afastamento aberto usa hipótese explícita e encerramento recalcula", () => {
    const open = {
      kind: "leave",
      status: "confirmed",
      start: shift().start,
      end: null,
    };
    expect(
      computeEmployeeAvailability({ schedule: [shift()], absences: [open] })
        .complete,
    ).toBe(false);
    expect(
      computeEmployeeAvailability({
        schedule: [shift()],
        absences: [open],
        horizon: shift(),
      }),
    ).toMatchObject({
      projected: true,
      leaveHours: 8,
      availableHours: 0,
      absenceHours: 0,
    });
    expect(
      computeEmployeeAvailability({
        schedule: [shift()],
        absences: [{ ...open, end: "2026-10-05T10:00:00-03:00" }],
        includeLeaveInAbsenteeism: true,
      }),
    ).toMatchObject({ projected: false, availableHours: 4, absenceHours: 4 });
    expect(
      computeEmployeeAvailability({
        schedule: [shift()],
        absences: [{ ...open, start: "2026-11-05T06:00:00-03:00" }],
        horizon: shift(),
      }),
    ).toMatchObject({ availableHours: 8, projected: false });
  });
  it("rascunho/solicitação não consome capacidade; escala desconhecida não ézero", () => {
    expect(
      computeEmployeeAvailability({
        schedule: [shift()],
        absences: [{ ...absence(), status: "requested" }],
      }).availableHours,
    ).toBe(8);
    expect(computeEmployeeAvailability({}).baseHours).toBeNull();
    expect(computeEmployeeAvailability({ schedule: [] }).baseHours).toBe(0);
  });
  it("pessoa escalada simultaneamente em dois postos deixa base incompleta", () => {
    const result = computeEmployeeAvailability({
      schedule: [shift("a"), shift("b")],
    });
    expect(result.complete).toBe(false);
    expect(result.baseHours).toBe(8);
    expect(result.issues).toContainEqual(
      expect.objectContaining({ code: "ALLOCATION_OVERLAP" }),
    );
  });
});

describe("capacidade separada de meta, unidades e OEE", () => {
  const model = {
    key: shift().key,
    unit: "pieces",
    kind: "linear",
    ratePerLaborHour: 10,
    validated: true,
    nominalCapacity: 1000,
  };
  const people = () =>
    Array.from({ length: 10 }, (_, index) => ({
      id: `p${index}`,
      schedule: [shift()],
      absences:
        index < 2
          ? [absence()]
          : index === 2
            ? [absence("partial", shift().start, "2026-10-05T10:00:00-03:00")]
            : [],
    }));
  it("exemplo80h/60h, 800/600peças, risco150, 6.25% absenteísmo", () => {
    const result = computePeopleCapacity({
      employees: people(),
      models: [model],
      demand: [{ key: model.key, unit: "pieces", target: 750 }],
    });
    expect(result).toMatchObject({
      complete: true,
      baseHours: 80,
      availableHours: 60,
      vacationHours: 16,
      absenceHours: 4,
      expectedHours: 64,
      absenteeismPct: 6.25,
    });
    expect(result.rows[0]).toMatchObject({
      nominalCapacity: 1000,
      baseCapacity: 800,
      predictedCapacity: 600,
      target: 750,
      targetRisk: 150,
      estimatedImpact: 200,
    });
    expect(result).not.toHaveProperty("oee");
  });
  it("gargalo de máquina/material é aplicado uma vez e nominal/meta preservadas", () => {
    const result = computePeopleCapacity({
      employees: people(),
      models: [{ ...model, resourceCapacity: 500, materialCapacity: 450 }],
      demand: [{ key: model.key, unit: "pieces", target: 750 }],
    });
    expect(result.rows[0]).toMatchObject({
      nominalCapacity: 1000,
      baseCapacity: 450,
      predictedCapacity: 450,
      target: 750,
      targetRisk: 300,
    });
  });
  it("zero capacidade com demanda positiva é déficit; modelo ausente énull", () => {
    expect(
      computePeopleCapacity({
        employees: people(),
        models: [{ ...model, resourceCapacity: 0 }],
        demand: [{ key: model.key, unit: "pieces", target: 750 }],
      }).rows[0],
    ).toMatchObject({ predictedCapacity: 0, targetRisk: 750 });
    expect(
      computePeopleCapacity({
        employees: people(),
        models: [{ ...model, ratePerLaborHour: null }],
      }).rows[0],
    ).toMatchObject({ predictedCapacity: null, complete: false });
  });
  it("não presume uma pessoa capaz de operar equipeobrigatória2 nem competência de acesso", () => {
    const employees = [
      { id: "p", schedule: [shift()], skills: [], absences: [] },
    ];
    expect(
      computePeopleCapacity({ employees, models: [{ ...model, minTeam: 2 }] })
        .rows[0].predictedCapacity,
    ).toBe(0);
    expect(
      computePeopleCapacity({
        employees,
        models: [{ ...model, requiredSkills: ["cnc"] }],
      }).rows[0],
    ).toMatchObject({ predictedCapacity: 0, missingSkills: ["cnc"] });
    expect(
      computePeopleCapacity({
        employees: [{ id: "p", schedule: [shift()] }],
        models: [{ ...model, requiredSkills: ["cnc"] }],
      }).rows[0].predictedCapacity,
    ).toBeNull();
  });
  it("equipe inteira indisponível mantém janela descoberta e competência faltante", () => {
    const employees = [
      {
        id: "p",
        schedule: [shift()],
        skills: [{ code: "cnc", validated: true }],
        absences: [absence()],
      },
    ];
    expect(
      computePeopleCapacity({
        employees,
        models: [{ ...model, requiredSkills: ["cnc"] }],
      }).rows[0],
    ).toMatchObject({
      predictedCapacity: 0,
      constrainedHours: 8,
      missingSkills: ["cnc"],
    });
    expect(
      computePeopleCapacity({
        employees,
        models: [{ ...model, requiredSkills: "cnc" }],
      }).rows[0],
    ).toMatchObject({ predictedCapacity: null, complete: false });
  });
  it("competência perde validade dentro do turno e curva não é linear", () => {
    const employees = [
      {
        id: "p1",
        schedule: [shift()],
        skills: [
          { code: "cnc", validated: true, end: "2026-10-05T10:00:00-03:00" },
        ],
      },
      { id: "p2", schedule: [shift()], skills: [] },
    ];
    const result = computePeopleCapacity({
      employees,
      models: [
        {
          ...model,
          kind: "team_curve",
          curve: [
            { teamSize: 1, unitsPerResourceHour: 0 },
            { teamSize: 2, unitsPerResourceHour: 100 },
          ],
          requiredSkills: ["cnc"],
          minTeam: 2,
        },
      ],
    });
    expect(result.rows[0]).toMatchObject({
      predictedCapacity: 400,
      constrainedHours: 4,
    });
  });
  it("cada célula/unidade tem linha própria; meta incompatível não éconvertida", () => {
    const result = computePeopleCapacity({
      employees: people(),
      models: [model, { ...model, key: "lsm/bordo/1/meters", unit: "meters" }],
      demand: [{ key: model.key, unit: "sheets", target: 12 }],
    });
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({
      target: null,
      predictedCapacity: null,
      complete: false,
    });
    expect(result.rows[1]).toMatchObject({
      unit: "meters",
      predictedCapacity: 0,
    });
    expect(result).not.toHaveProperty("totalProduced");
  });
  it("identidade duplicada e realocação simultânea não geram capacidade válida", () => {
    const duplicate = [
      { id: "p", schedule: [shift()] },
      { id: "p", schedule: [shift()] },
    ];
    expect(
      computePeopleCapacity({ employees: duplicate, models: [model] }).rows[0]
        .predictedCapacity,
    ).toBeNull();
    expect(
      computePeopleCapacity({
        employees: [{ id: "p", schedule: [shift(), shift("other")] }],
        models: [model],
      }).rows[0].predictedCapacity,
    ).toBeNull();
  });
});
