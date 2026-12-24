import { test, expect } from 'playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { LSM } from './pcp-fixture';
import { block3AdminFixture, captureAdminReference } from './block3-admin-reference-fixture';
test.use({
  serviceWorkers: 'block',
  video: 'off'
});
const phase = process.env.BLOCK3_ADMIN_PHASE || 'after';
const output = process.env.BLOCK3_ADMIN_OUTPUT || `docs/design-block3/admin-references/${phase}`;
for (const [width, height, theme] of [[1440, 1000, 'light'], [1440, 1000, 'dark'], [1024, 1000, 'light'], [390, 844, 'light'], [390, 844, 'dark']]) {
  test(`referências administrativas ${width} ${theme}`, async ({
    page,
    baseURL
  }) => {
    test.setTimeout(120000);
    await page.setViewportSize({
      width,
      height
    });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const state = await block3AdminFixture(page, baseURL, theme);
    const captures = [];
    await mkdir(output, {
      recursive: true
    });
    for (const [reference, route, heading] of [[2, 'usuarios', phase === 'before' ? 'Controle Operacional & Acessos' : 'Usuários'], [4, 'setores', 'Setores'], [5, 'celulas-metas?date=2026-11-02', phase === 'before' ? 'Células, Máquinas e Metas' : 'Capacidade'], [9, 'pessoas-capacidade?from=2026-11-01&to=2026-12-31&tab=references', 'Referências de pessoas']]) {
      await page.goto(route);
      await expect(page.getByRole('heading', {
        name: heading,
        exact: true
      }).first()).toBeVisible();
      if (reference === 2) await expect(page.getByRole('button', {
        name: /Ana Sintética qa1@example.test/
      })).toBeVisible();
      if (reference === 5) await expect(page.locator('.cells-kpi-card').first().locator('strong')).toHaveText('3');
      if (reference === 9) await expect(page.getByText('Empregador sintético 1', {
        exact: true
      }).filter({
        visible: true
      }).first()).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `ref${reference} page overflow`).toBe(true);
      captures.push(await captureAdminReference(page, {
        output,
        reference,
        width,
        theme
      }));
    }
    if (phase === 'after') {
      state.expandProfiles();
      await page.goto('usuarios');
      await page.getByLabel('Filtrar contas por papel').selectOption('viewer');
      await expect(page.getByRole('region', {
        name: 'Contas cadastradas'
      })).toContainText('9 usuários');
      await page.getByLabel('Filtrar contas por papel').selectOption('all');
      await page.getByRole('button', {
        name: 'Próxima página de usuários',
        exact: true
      }).click();
      await expect(page.getByRole('button', {
        name: 'Página 2 de usuários',
        exact: true
      })).toHaveAttribute('aria-current', 'page');
      await page.getByLabel('Buscar contas', {
        exact: true
      }).fill('Ana Sintética');
      await page.getByRole('button', {
        name: /Ana Sintética qa1@example.test/
      }).click();
      const detail = page.getByRole('region', {
        name: 'Detalhes e permissões do usuário selecionado'
      });
      await detail.getByRole('tab', {
        name: 'Escopo pessoas',
        exact: true
      }).click();
      await expect(detail.getByRole('heading', {
        name: 'Equipe de Pessoas e Capacidade'
      })).toBeVisible();
      await detail.getByTitle('Editar colaborador', {
        exact: true
      }).click();
      await expect(page.getByLabel('Buscar contas', {
        exact: true
      })).toBeDisabled();
      await page.getByRole('button', {
        name: 'Cancelar',
        exact: true
      }).click();
      await expect(page.getByLabel('Buscar contas', {
        exact: true
      })).toBeEnabled();
      await page.goto('setores');
      await page.getByRole('button', {
        name: 'Lista',
        exact: true
      }).click();
      await expect(page.getByRole('region', {
        name: 'Lista de setores'
      })).toContainText('CS');
      await page.getByRole('button', {
        name: 'Editar setor LSM',
        exact: true
      }).click();
      await expect(page.getByRole('dialog')).toContainText('Pessoas autorizadas');
      await page.getByRole('button', {
        name: 'Cancelar',
        exact: true
      }).click();
      await page.goto('celulas-metas');
      await page.getByLabel('Filtrar por máquina', {
        exact: true
      }).selectOption('Serra sintética 01');
      await expect(page.locator('.b3-cell-parent-row')).toHaveCount(1);
      await expect(page.locator('.b3-unavailable-goal')).toHaveText('—');
      await page.getByLabel('Ações da máquina Serra sintética 01', {
        exact: true
      }).click();
      await page.getByRole('button', {
        name: 'Editar máquina Serra sintética 01 em Corte LSM',
        exact: true
      }).click();
      await expect(page.getByLabel('Máquina/Posto', {
        exact: true
      })).toHaveValue('Serra sintética 01');
      await page.getByRole('button', {
        name: 'Cancelar',
        exact: true
      }).click();
      await page.goto('pessoas-capacidade?from=2026-11-01&to=2026-12-31&tab=references');
      await page.getByRole('tab', {
        name: 'Calendários aplicáveis',
        exact: true
      }).click();
      await expect(page.getByRole('region', {
        name: 'Calendários aplicáveis',
        exact: true
      }).first()).toContainText('Calendário sintético 1');
      await page.getByLabel('Buscar referências', {
        exact: true
      }).fill('Calendário sintético 2');
      await expect(page.getByRole('button', {
        name: 'Calendário sintético 1',
        exact: true
      })).toHaveCount(0);
      await expect(page.getByRole('button', {
        name: 'Calendário sintético 2',
        exact: true
      })).toBeVisible();
      await page.getByLabel('Buscar referências', {
        exact: true
      }).fill('');
      await page.getByText('Mais configurações de pessoas', {
        exact: true
      }).click();
      // Alocação, jornada, modelo e cenário viraram um só atalho: a configuração da página Capacidade.
      await page.getByRole('link', {
        name: 'Configurar capacidade: turnos, máquinas e escala',
        exact: true
      }).click();
      await expect(page).toHaveURL(/\/capacidade-turno\?.*aba=configurar/);
      await expect(page.getByRole('heading', {
        level: 1,
        name: 'Capacidade',
        exact: true
      })).toBeVisible();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      if (width === 1440 && theme === 'light') {
        await page.goto('usuarios');
        await page.getByLabel('Buscar contas', {
          exact: true
        }).fill('Ana Sintética');
        await page.getByTitle('Editar colaborador', {
          exact: true
        }).click();
        await page.getByLabel('Nome completo', {
          exact: true
        }).fill('Ana Sintética revisada');
        await page.getByRole('button', {
          name: 'Salvar alterações',
          exact: true
        }).click();
        await expect(page.getByRole('heading', {
          name: 'Ana Sintética revisada',
          exact: true
        })).toBeVisible();
        await page.goto('setores');
        await page.getByRole('button', {
          name: 'Editar setor LSM',
          exact: true
        }).click();
        await page.getByLabel('Descrição', {
          exact: true
        }).fill('Descrição revisada por fixture local.');
        await page.getByRole('button', {
          name: 'Salvar setor',
          exact: true
        }).click();
        await expect(page.getByText('Descrição revisada por fixture local.', {
          exact: true
        })).toBeVisible();
        await page.goto('celulas-metas');
        await page.getByRole('switch', {
          name: 'Máquina Serra sintética 01 ativa em Corte LSM',
          exact: true
        }).click();
        await expect(page.getByRole('switch', {
          name: 'Máquina Serra sintética 01 ativa em Corte LSM',
          exact: true
        })).toHaveAttribute('aria-checked', 'false');
        await page.goto('pessoas-capacidade?from=2026-11-01&to=2026-12-31&tab=references');
        await page.getByRole('button', {
          name: 'Novo empregador',
          exact: true
        }).click();
        await page.getByLabel('Empregador *', {
          exact: true
        }).fill('Empregador criado por fixture local');
        await page.getByRole('button', {
          name: 'Salvar cadastro',
          exact: true
        }).click();
        await expect(page.getByRole('button', {
          name: 'Empregador criado por fixture local',
          exact: true
        })).toBeVisible();
        expect(state.writes.map(row => row.name)).toEqual(['admin-users', 'save_sector_v1', 'production_machines', 'hr_command_v1']);
        expect(state.writes.filter(row => row.name !== 'save_sector_v1').every(row => row.sector === `acprod-workspace/1/${LSM}`)).toBe(true);
        const sectorWrite = state.writes.find(row => row.name === 'save_sector_v1');
        expect(sectorWrite.sector).not.toMatch(/^acprod-workspace\//);
        expect(sectorWrite.args).toMatchObject({
          p_payload: {
            id: LSM,
            expected_updated_at: '2026-11-01T12:00:00Z',
            description: 'Descrição revisada por fixture local.',
            active: true
          }
        });
        expect(sectorWrite.args.p_payload.cell_ids).toHaveLength(3);
        expect(sectorWrite.args.p_payload.operator_ids).toHaveLength(6);
        expect(state.writes.find(row => row.name === 'hr_command_v1').args.p_request_id).toMatch(/^[0-9a-f-]{36}$/);
      } else expect(state.writes).toEqual([]);
    } else expect(state.writes).toEqual([]);
    expect(state.unknownWrites).toEqual([]);
    expect(errors).toEqual([]);
    await writeFile(`${output}/receipt-${width}-${theme}.json`, JSON.stringify({
      phase,
      width,
      height,
      theme,
      captures,
      writes: state.writes,
      unknownWrites: state.unknownWrites,
      blocked: state.fence.blocked,
      errors,
      remoteBusinessNetworkRequestsAllowed: 0
    }, null, 2));
  });
}
