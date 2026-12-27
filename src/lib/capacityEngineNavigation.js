// Endereços da página Capacidade (/capacidade-turno) e o redirecionamento da antiga
// "Capacidade e cobertura" (/capacidade-pessoas). Sem dependências: o App importa
// isto direto para redirecionar sem baixar a página.
export const CAPACITY_PATH = "/capacidade-turno";
export const CAPACITY_TABS = Object.freeze(["painel", "celulas", "ausencias", "maquinas", "configurar"]);

const CIVIL_DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (value) => {
  if (!CIVIL_DATE.test(value || "")) return false;
  const parsed = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

/** Link para a página Capacidade, na aba pedida; "painel" é o padrão e não vai para o endereço. */
export function capacityUrl({ aba, sector, date, shift } = {}) {
  const params = new URLSearchParams();
  if (aba && aba !== "painel" && CAPACITY_TABS.includes(aba)) params.set("aba", aba);
  if (validDate(date)) params.set("date", date);
  if (shift) params.set("shift", shift);
  if (sector) params.set("sector", sector);
  const search = params.toString();
  return search ? `${CAPACITY_PATH}?${search}` : CAPACITY_PATH;
}

/**
 * Endereço novo para um link antigo de /capacidade-pessoas:
 * tab=machines → Máquinas; tab=models|scenarios|industrial ou editor=… → configuração;
 * o resto (cobertura ou sem aba) → painel do turno. Só o setor segue junto.
 */
export function legacyCapacityUrl(search = "") {
  const params = new URLSearchParams(search);
  const tab = params.get("tab");
  const aba = tab === "machines" ? "maquinas"
    : ["models", "scenarios", "industrial"].includes(tab) || params.get("editor") ? "configurar"
      : "painel";
  return capacityUrl({ aba, sector: params.get("sector") || "" });
}

/**
 * A antiga página "Células, máquinas e metas" (/celulas-metas) é a aba "celulas" da Capacidade.
 * O recorte do link (data, célula, turno, unidade e a subaba) segue junto.
 */
export function cellsCatalogUrl(search = "") {
  const params = new URLSearchParams(search);
  params.set("aba", "celulas");
  return `${CAPACITY_PATH}?${params}`;
}

/** Aba pedida no endereço (?aba=), ou null quando não há uma válida. */
export function capacityTabFromSearch(params) {
  const aba = params.get("aba");
  return CAPACITY_TABS.includes(aba) ? aba : null;
}

/** Dia do painel vindo de outra tela: ?date= ou um período de um dia só (?from=&to=). */
export function capacityDateFromSearch(params) {
  const date = params.get("date");
  if (validDate(date)) return date;
  const from = params.get("from");
  const to = params.get("to");
  return validDate(from) && (!to || to === from) ? from : null;
}

/** Turno do painel vindo de outra tela: aceita "T1" ou "1º Turno" (um turno só). */
export function capacityShiftFromSearch(params) {
  const shifts = params.getAll("shift");
  if (shifts.length !== 1) return null;
  const match = /^(?:T([1-3])|([1-3])\s*º?)/i.exec(String(shifts[0]).trim());
  return match ? `T${match[1] || match[2]}` : null;
}
