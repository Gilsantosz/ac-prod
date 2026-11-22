import { expect, test } from 'playwright/test';
import { pcpFixture, choosePcpSector, LSM } from './pcp-fixture.js';

async function setup(page, fail = false) {
  const state = await pcpFixture(page);
  const profile = { id: '00000000-0000-4000-8000-000000000001', email: 'admin.fixture@example.test', name: 'Administrador de teste', role: 'admin', active: true, permissions: {}, report_phone: '+5511999999999' };
  state.profileEdits = [];
  state.telegramActions = [];
  await page.route('**/rest/v1/profiles?*', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify(route.request().headers().accept?.includes('object+json') ? profile : [profile]) }));
  await page.route('**/functions/v1/admin-users', async route => {
    const body = route.request().postDataJSON();
    expect(route.request().headers()['x-client-info']).toBe(`acprod-workspace/1/${LSM}`);
    expect(body.action).toBe('update_profile');
    state.profileEdits.push(body);
    if (!fail) Object.assign(profile, body.payload);
    await route.fulfill({ status: fail ? 409 : 200, contentType: 'application/json', body: JSON.stringify(fail ? { success: false, error: 'Este celular já está cadastrado.' } : { success: true, user: profile }) });
  });
  await page.route('**/functions/v1/telegram-reports', async route => {
    const body = route.request().postDataJSON();
    state.telegramActions.push(body);
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ success: true, sector: { id: LSM, name: 'LSM' }, configured: true, canConfigureBot: true, capacityConfirmed: true, recipients: [profile], contacts: [], groups: [], destinations: [], schedules: [], runs: [] }) });
  });
  await choosePcpSector(page, LSM);
  await page.goto('usuarios');
  await page.getByTitle('Editar colaborador', { exact: true }).click();
  return state;
}

test('editing a user phone persists it and makes it available in reports with the existing bot', async ({ page }) => {
  test.setTimeout(60000);
  const state = await setup(page);
  const phone = page.getByLabel('Celular de contato / Telegram (opcional)', { exact: true });
  await expect(phone).toHaveValue('+5511999999999');
  await phone.fill('(11) 96666-6666');
  await page.getByRole('button', { name: 'Salvar alterações', exact: true }).click();
  await expect(page.getByText('Colaborador atualizado com sucesso!')).toBeVisible();
  expect(state.profileEdits[0].payload.report_phone).toBe('+5511966666666');
  // Re-read the saved account after its authorization refresh, proving that
  // the phone persisted instead of reopening the form during that transition.
  await page.reload();
  await page.getByTitle('Editar colaborador', { exact: true }).click();
  await expect(phone).toHaveValue('+5511966666666');
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await page.goto('envio-relatorios?tab=recipients');
  await page.getByLabel('Destinatário para contato').selectOption('00000000-0000-4000-8000-000000000001');
  await expect(page.getByLabel('Telefone internacional')).toHaveValue('+5511966666666');
  expect(state.telegramActions.every(action => action.action === 'state')).toBe(true);
});

test('a rejected phone edit keeps the entered number and the user form open', async ({ page }) => {
  await setup(page, true);
  const phone = page.getByLabel('Celular de contato / Telegram (opcional)', { exact: true });
  await phone.fill('(11) 96666-6666');
  await page.getByRole('button', { name: 'Salvar alterações', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Este celular já está cadastrado.' })).toBeVisible();
  await expect(phone).toHaveValue('(11) 96666-6666');
  await expect(page.getByRole('button', { name: 'Salvar alterações', exact: true })).toBeEnabled();
});
