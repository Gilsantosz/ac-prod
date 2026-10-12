import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { webcrypto } from "node:crypto";
import PeopleImportDialog from "./PeopleImportDialog";
const state = vi.hoisted(() => ({ command: vi.fn(), refetch: vi.fn() }));
vi.mock("@/lib/sectorWorkspaceRuntime.mjs", () => ({
  getWorkspaceContext: () => ({ id: "lsm", name: "LSM", cells: [] }),
}));
const source = {
  source: "LSM-Ferias",
  file_hash: "a".repeat(64),
  sheets: [
    {
      name: "colaboradores",
      headers: ["matriculaRh", "Nome"],
      rows: [["0001", "Ana Silva"]],
      formulaCells: [],
    },
  ],
};
const workspace = () => ({
  data: {
    employees: [],
    employments: [],
    employers: [{ id: "employer", name: "Empregador conferido" }],
    permissions: { manage_hr_records: true },
  },
  command: state.command,
  refetch: state.refetch,
});
beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  state.command.mockReset();
  state.refetch.mockReset();
  state.refetch.mockResolvedValue({});
});
async function confirmMapping(user) {
  await user.selectOptions(
    screen.getByLabelText("Empregador / estabelecimento *"),
    "employer",
  );
  await user.click(screen.getByLabelText(/Conferi o setor de destino/));
  await user.click(
    screen.getByLabelText(/Confirmo que a coluna de identificação/),
  );
  await user.click(screen.getByLabelText(/Conferi a prévia e autorizo gravar/));
}
describe("people import confirmation", () => {
  it("does not write before explicit preview confirmation and submits only normalized selected rows", async () => {
    const user = userEvent.setup();
    state.command.mockResolvedValue({
      rows: [
        {
          source_key: '["colaboradores","employee",2]',
          status: "imported",
          record_id: "record",
          revision: 1,
        },
      ],
    });
    render(
      <PeopleImportDialog
        initialSource={source}
        workspace={workspace()}
        onClose={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Importar selecionados" }),
    ).toBeDisabled();
    expect(state.command).not.toHaveBeenCalled();
    await confirmMapping(user);
    await user.click(
      screen.getByRole("button", { name: "Importar selecionados" }),
    );
    await screen.findByText("Resultado confirmado pelo servidor");
    const request = state.command.mock.calls[0][0];
    expect(request).toMatchObject({
      entity: "import_batch",
      operation: "apply",
      payload: {
        file_hash: source.file_hash,
        importer_version: "leoflow-hr-v1",
        mapping: { employer_id: "employer" },
        rows: [
          {
            source_key: '["colaboradores","employee",2]',
            entity: "employee",
            expected_revision: 0,
            payload: {
              name: "Ana Silva",
              corporate_id: "0001",
              employer_id: "employer",
              active: true,
            },
          },
        ],
      },
    });
    expect(request.payload.sector_id).toBeUndefined();
    expect(
      screen.getByRole("button", { name: "Importar selecionados" }),
    ).toBeDisabled();
  });
  it("keeps the preview and does not claim an imported result when the server rejects the batch", async () => {
    const user = userEvent.setup();
    state.command.mockRejectedValue(
      new Error("O setor mudou durante a conferência."),
    );
    render(
      <PeopleImportDialog
        initialSource={source}
        workspace={workspace()}
        onClose={vi.fn()}
      />,
    );
    await confirmMapping(user);
    await user.click(
      screen.getByRole("button", { name: "Importar selecionados" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("O setor mudou");
    expect(
      screen.queryByText("Resultado confirmado pelo servidor"),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getAllByText("0001").length).toBeGreaterThan(0);
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Importar selecionados" }),
      ).not.toBeDisabled(),
    );
  });
});
