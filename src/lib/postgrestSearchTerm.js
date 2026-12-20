// Texto digitado pelo usuário que vai para um filtro `.or(...)` do PostgREST.
// Vírgula, parênteses, aspas e barra invertida são separadores da sintaxe do filtro: uma busca
// como "QA,2013" quebrava a consulta inteira (400 PGRST100). Eles viram espaço; `%` também,
// para o termo não virar curinga por acidente.
export function postgrestSearchTerm(value) {
  return String(value ?? '').replace(/[,()%"\\]/g, ' ').replace(/\s+/g, ' ').trim();
}
