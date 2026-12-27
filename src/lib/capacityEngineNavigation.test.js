import { describe, expect, it } from "vitest";
import {
  capacityDateFromSearch,
  capacityShiftFromSearch,
  capacityTabFromSearch,
  capacityUrl,
  legacyCapacityUrl,
} from "./capacityEngineNavigation";

const params = (search) => new URLSearchParams(search);

describe("endereços da página Capacidade", () => {
  it.each([
    ["", "/capacidade-turno"],
    ["?tab=coverage&from=2026-11-01&to=2026-11-30", "/capacidade-turno"],
    ["?tab=machines", "/capacidade-turno?aba=maquinas"],
    ["?tab=models", "/capacidade-turno?aba=configurar"],
    ["?tab=scenarios", "/capacidade-turno?aba=configurar"],
    ["?tab=industrial&from=2026-11-01", "/capacidade-turno?aba=configurar"],
    ["?tab=coverage&editor=allocation", "/capacidade-turno?aba=configurar"],
    ["?editor=schedule&sector=lsm", "/capacidade-turno?aba=configurar&sector=lsm"],
    ["?tab=machines&sector=lsm&cell=Corte&token=x", "/capacidade-turno?aba=maquinas&sector=lsm"],
    ["?sector=lsm", "/capacidade-turno?sector=lsm"],
  ])("redireciona o link antigo %s para %s", (search, expected) => {
    expect(legacyCapacityUrl(search)).toBe(expected);
  });

  it("monta o link da aba sem levar valores inválidos", () => {
    expect(capacityUrl({ aba: "configurar", sector: "lsm" })).toBe("/capacidade-turno?aba=configurar&sector=lsm");
    expect(capacityUrl({ aba: "painel", date: "2026-12-14", shift: "T2" })).toBe("/capacidade-turno?date=2026-12-14&shift=T2");
    expect(capacityUrl({ aba: "outra", date: "2026-02-30" })).toBe("/capacidade-turno");
  });

  it("lê a aba, o dia e o turno que outras telas mandam", () => {
    expect(capacityTabFromSearch(params("aba=maquinas"))).toBe("maquinas");
    expect(capacityTabFromSearch(params("aba=coverage"))).toBeNull();
    expect(capacityDateFromSearch(params("date=2026-12-14&from=2026-12-01&to=2026-12-31"))).toBe("2026-12-14");
    expect(capacityDateFromSearch(params("from=2026-12-14&to=2026-12-14"))).toBe("2026-12-14");
    expect(capacityDateFromSearch(params("from=2026-12-01&to=2026-12-31"))).toBeNull();
    expect(capacityDateFromSearch(params("date=2026-13-01"))).toBeNull();
    expect(capacityShiftFromSearch(params("shift=1%C2%BA+Turno"))).toBe("T1");
    expect(capacityShiftFromSearch(params("shift=T3"))).toBe("T3");
    expect(capacityShiftFromSearch(params("shift=1%C2%BA+Turno&shift=2%C2%BA+Turno"))).toBeNull();
    expect(capacityShiftFromSearch(params("shift=Comercial"))).toBeNull();
  });
});
