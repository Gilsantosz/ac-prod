// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import ShiftMachines from "./ShiftMachines";

afterEach(cleanup);
const machine = (id, extra) => ({ machine_id: id, machine_name: id, stage_code: "corte", unit: "chapas", nominal_capacity: 75, available_capacity: 75, rate_per_hour: 9.7, rate_source: "meta_celula", coverage: 1, ...extra });

describe("ShiftMachines", () => {
  it("máquina sem ninguém fica fora da conta, com o caminho para escalar, sem ser chamada de nova", () => {
    render(<MemoryRouter><ShiftMachines date="2026-12-28" shiftCode="T1" setup={{}} machines={[machine("Serra A"),
      machine("Serra B", { rate_source: "sem_equipe", nominal_capacity: null, available_capacity: null, rate_per_hour: null, coverage: 0 })]} /></MemoryRouter>);
    const row = screen.getByRole("row", { name: /Serra B/ });
    expect(within(row).getByText("Sem equipe")).toBeTruthy();
    expect(within(row).getByText("fora da conta")).toBeTruthy();
    expect(within(row).getByRole("link", { name: /Escalar/ })).toBeTruthy();
    expect(row.textContent).not.toMatch(/novo/i);
    expect(screen.getByText("1 de 2 precisam de atenção.")).toBeTruthy();
  });
});
