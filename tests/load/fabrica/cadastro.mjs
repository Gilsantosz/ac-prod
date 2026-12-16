// Cadastra a fábrica do ensaio com o login do administrador e as mesmas chamadas das telas
// Células/Máquinas, Operadores e Usuários. Pode repetir: só cria o que faltar.
import { POSTOS, CONSULTAS, TURNO, HORARIO, acessos, salvarAcessos, novaSenha, adminDoAlvo, permissoesPadrao, entrar, cliente, alvo } from './config.mjs';

const admin = adminDoAlvo(), sessao = await entrar(admin.email, admin.senha);
const setor = (await cliente(sessao.access_token).get('sectors?select=id,name&name=eq.LSM'))[0].id;
const c = cliente(sessao.access_token, setor), dados = acessos(), igual = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
const conta = { celulas: 0, maquinas: 0, operadores: 0, usuarios: 0 };

let celulas = await c.get('cells?select=id,name,active');
for (const nome of new Set(POSTOS.map(p => p.celula))) if (!celulas.some(x => igual(x.name, nome))) {
  await c.gravar('cells', [{ id: crypto.randomUUID(), name: nome, description: 'Ensaio de carga', notes: '', active: true, shift_hours: { shift1: 8, shift2: 7.3, shift3: 6 } }]); conta.celulas += 1;
}
celulas = await c.get('cells?select=id,name,active');
const celulaDe = nome => celulas.find(x => igual(x.name, nome));
let maquinas = await c.get('production_machines?select=id,name,cell_name,active');
const maquinaDe = p => maquinas.find(m => m.active && igual(m.name, p.maquina) && igual(m.cell_name, p.celula));
for (const p of POSTOS) if (!maquinaDe(p)) {
  await c.criar('production_machines', [{ name: p.maquina, cell_name: celulaDe(p.celula).name, station_name: null, metric_unit: 'peças', active: true }]); conta.maquinas += 1;
}
maquinas = await c.get('production_machines?select=id,name,cell_name,active,allows_replacement,allows_normal_production');

const operadores = await c.get('operators?select=id,login_name');
for (const [i, p] of POSTOS.entries()) for (const [j, letra] of ['a', 'b'].entries()) {
  const login = `${p.id}.${letra}`, matricula = dados.operadores[login] || String(970000 + i * 10 + j);
  if (!operadores.some(o => o.login_name === login)) {
    const cel = celulaDe(p.celula).id, maq = maquinaDe(p).id;
    const r = await c.rpc('admin_upsert_operator_v2', { p_operator_id: null, p_data: { name: `Colaborador ${p.id} ${letra.toUpperCase()}`, login_name: login, registration: matricula, shift: TURNO, ...HORARIO, active: true, cell_ids: [cel], machine_ids: [maq], primary_cell_id: cel, primary_machine_id: maq } });
    if (!r?.success) throw new Error(`Operador ${login}: ${r?.error}`); conta.operadores += 1;
  }
  dados.operadores[login] = matricula; salvarAcessos(dados);
}

// --liberar posto1,posto2: solta equipe presa (posto que caiu sem encerrar), como o administrador faz na tela Operadores: desativa e reativa.
const presos = (process.argv[process.argv.indexOf('--liberar') + 1] || '').split(',');
if (process.argv.includes('--liberar')) {
  const atuais = await c.get('operators?select=id,name,login_name');
  for (const p of POSTOS.filter(x => presos.includes(x.id))) for (const letra of ['a', 'b']) {
    const o = atuais.find(x => x.login_name === `${p.id}.${letra}`), cel = celulaDe(p.celula).id, maq = maquinaDe(p).id;
    for (const active of [false, true]) {
      const r = await c.rpc('admin_upsert_operator_v2', { p_operator_id: o.id, p_data: { name: o.name, login_name: o.login_name, registration: dados.operadores[o.login_name], shift: TURNO, ...HORARIO, active, cell_ids: [cel], machine_ids: [maq], primary_cell_id: cel, primary_machine_id: maq } });
      if (!r?.success) throw new Error(`${o.login_name}: ${r?.error}`);
    }
  }
}

const perfis = await c.get('profiles?select=id,email');
const usuarios = [...POSTOS.map(p => ({ id: p.id, papel: 'operator', nome: `Posto ${p.maquina}`, celulas: [celulaDe(p.celula).name.trim()] })), ...CONSULTAS.map((u, i) => ({ ...u, nome: `Consulta ${u.id.slice(-2)}`, celulas: u.papel === 'operator' ? [celulaDe(POSTOS[i % POSTOS.length].celula).name.trim()] : [] }))];
for (const u of usuarios) {
  const email = `${u.id}@carga.example.com`, senha = dados.contas[u.id]?.senha || novaSenha();
  dados.contas[u.id] = { email, senha, papel: u.papel }; salvarAcessos(dados);
  let perfil = perfis.find(x => x.email === email);
  if (!perfil) {
    const r = await c.fn('admin-users', { action: 'create', report_settings: {}, email, password: senha, name: u.nome, role: u.papel, permissions: permissoesPadrao(u.papel), cell: u.celulas[0] || '', managed_cells: u.celulas, access_scope: { cells: u.celulas, machines: [] } });
    perfil = r.user; conta.usuarios += 1;
  }
  const acesso = await c.rpc('get_profile_sector_access_v1', { p_profile_id: perfil.id });
  if (!acesso.sector_ids.includes(setor)) await c.rpc('set_profile_sector_access_v1', { p_profile_id: perfil.id, p_sector_ids: [setor], p_expected_revision: acesso.revision });
}
console.log(JSON.stringify({ alvo, criados: conta, postos: POSTOS.map(p => ({ posto: p.id, maquina: maquinaDe(p).name, etapa: p.etapa })).length, usuarios: usuarios.length, maquinas_sem_coleta: POSTOS.map(maquinaDe).filter(m => !m.allows_replacement || !m.allows_normal_production).map(m => m.name) }));
