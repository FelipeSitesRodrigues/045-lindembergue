/*
 * Utilidades das funções da loja (Vercel, Node, sem dependência).
 * Pasta com "_" não vira rota na Vercel.
 */

export const json = (corpo, status = 200) =>
  new Response(JSON.stringify(corpo), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  })

export const erro = (mensagem, status = 400, extras = {}) => json({ ok: false, erro: mensagem, ...extras }, status)

export function env(nome) {
  const valor = process.env[nome]
  if (!valor) throw new Error(`Variável de ambiente ${nome} não configurada`)
  return valor
}

/** Credenciais de teste do Mercado Pago: muda o pagador (e-mail @testuser.com). */
export const modoTeste = () => process.env.MP_TESTE === '1'

export async function lerCorpo(request) {
  const tipo = request.headers.get('content-type') || ''
  if (!tipo.includes('application/json')) return null
  const texto = await request.text()
  if (texto.length > 20000) return null
  try {
    const dados = JSON.parse(texto)
    return dados && typeof dados === 'object' && !Array.isArray(dados) ? dados : null
  } catch {
    return null
  }
}

export const TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/* ------------------------------------------------------------------ */
/* Supabase pela API REST, com a chave secreta (só no servidor)         */
/* ------------------------------------------------------------------ */

export async function banco(caminho, { metodo = 'GET', corpo, preferir } = {}) {
  const chave = env('SUPABASE_SECRET_KEY')
  const resposta = await fetch(`${env('SUPABASE_URL')}/rest/v1/${caminho}`, {
    method: metodo,
    headers: {
      apikey: chave,
      'Content-Type': 'application/json',
      ...(preferir ? { Prefer: preferir } : {}),
    },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
    signal: AbortSignal.timeout(15000),
  })
  const texto = await resposta.text()
  if (!resposta.ok) throw new Error(`Supabase ${metodo} ${caminho.split('?')[0]}: ${resposta.status} ${texto.slice(0, 300)}`)
  return texto ? JSON.parse(texto) : null
}

export async function lerConfig() {
  const [config] = await banco('config?id=eq.1&select=preco_centavos,frete_centavos,venda_ativa')
  if (!config) throw new Error('Configuração da loja não encontrada')
  return config
}

export async function pedidoPorToken(token) {
  const [pedido] = await banco(`pedidos?token=eq.${token}&select=*`)
  return pedido ?? null
}

export async function atualizarPedido(numero, campos, filtroExtra = '') {
  return banco(`pedidos?numero=eq.${numero}${filtroExtra}`, {
    metodo: 'PATCH',
    corpo: campos,
    preferir: 'return=representation',
  })
}

/* ------------------------------------------------------------------ */
/* Validação                                                            */
/* ------------------------------------------------------------------ */

export const digitos = (v) => String(v ?? '').replace(/\D/g, '')
export const limpo = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

export function cpfValido(valor) {
  const cpf = digitos(valor)
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false
  for (const t of [9, 10]) {
    let soma = 0
    for (let i = 0; i < t; i++) soma += Number(cpf[i]) * (t + 1 - i)
    const dv = ((soma * 10) % 11) % 10
    if (dv !== Number(cpf[t])) return false
  }
  return true
}

export const UFS = ['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO']
// Livro físico só em português por enquanto (inglês e espanhol a partir de jan/2027)
export const IDIOMAS = { pt: 'Português' }

/** O que o navegador do comprador pode ver do pedido (quem tem o token). */
export function pedidoPublico(p) {
  const pixAberto =
    p.status === 'aguardando' && p.forma === 'pix' && p.pix_copia_cola && p.pix_expira && new Date(p.pix_expira) > new Date()
  return {
    numero: p.numero,
    status: p.status,
    envio: p.envio,
    codigoRastreio: p.codigo_rastreio,
    nome: p.nome,
    email: p.email,
    endereco: {
      logradouro: p.logradouro, numero: p.numero_end, complemento: p.complemento,
      bairro: p.bairro, cidade: p.cidade, uf: p.uf, cep: p.cep,
    },
    idioma: p.idioma,
    quantidade: p.quantidade,
    precoCentavos: p.preco_centavos,
    freteCentavos: p.frete_centavos,
    totalCentavos: p.total_centavos,
    forma: p.forma,
    pix: pixAberto ? { copiaCola: p.pix_copia_cola, qrBase64: p.pix_qr, expiraEm: p.pix_expira } : null,
  }
}
