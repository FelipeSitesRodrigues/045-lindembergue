/*
 * Mercado Pago, API de Ordens (Checkout Transparente).
 * Base: a integração da 065 Harmonia (out/2026), que rodou em produção.
 *
 * Só o servidor fala com a API. O valor da ordem sai sempre do pedido no
 * banco, nunca do navegador. O cartão chega só como token de uso único dos
 * campos seguros do Mercado Pago.
 */
import { createHmac, timingSafeEqual } from 'node:crypto'
import { env, modoTeste } from './base.js'

const API = 'https://api.mercadopago.com'
export const PIX_VALIDADE_MINUTOS = 30
export const PARCELAS_MAXIMAS = 6

export class ErroMP extends Error {
  constructor(status, codigo, mensagem) {
    super(mensagem)
    this.status = status
    this.codigo = codigo
  }
}

const reais = (centavos) => (centavos / 100).toFixed(2)
const texto = (v, max = 100) => (typeof v === 'string' ? v.slice(0, max) : '')

async function chamar(metodo, caminho, corpo, extras = {}) {
  const resposta = await fetch(`${API}${caminho}`, {
    method: metodo,
    headers: { Authorization: `Bearer ${env('MP_ACCESS_TOKEN')}`, 'Content-Type': 'application/json', ...extras },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
    signal: AbortSignal.timeout(20000),
  })
  const dados = await resposta.json().catch(() => null)
  // Cartão recusado volta 402 com a ordem "failed" dentro de "data": é resposta, não erro
  if (resposta.status === 402) {
    const ordem = dados?.data ?? dados
    if (typeof ordem?.id === 'string') return ordem
  }
  if (!resposta.ok) {
    const e = Array.isArray(dados?.errors) ? dados.errors[0] : null
    throw new ErroMP(
      resposta.status,
      texto(e?.code ?? dados?.error ?? dados?.code, 80) || `http_${resposta.status}`,
      texto(e?.message ?? dados?.message, 300) || `HTTP ${resposta.status}`,
    )
  }
  return dados ?? {}
}

/** Status da ordem no vocabulário do pedido. */
export function traduzirStatus(status, detalhe) {
  if (detalhe === 'refunded') return 'estornado'
  switch (status) {
    case 'processed':
    case 'charged_back':
      return 'aprovado'
    case 'refunded':
      return 'estornado'
    case 'canceled':
      return 'cancelado'
    case 'expired':
      return 'expirado'
    case 'failed':
      return 'recusado'
    case 'processing':
      return 'em_analise'
    default:
      return 'pendente' // created, action_required (Pix esperando)
  }
}

export function lerOrdem(json) {
  const pagamentos = Array.isArray(json?.transactions?.payments) ? json.transactions.payments : []
  const pagamento = pagamentos[pagamentos.length - 1] ?? {}
  const metodo = pagamento.payment_method ?? {}
  const statusApi = texto(json.status, 40)
  const detalheOrdem = texto(json.status_detail, 80)
  const detalhePagamento = texto(pagamento.status_detail, 80)
  const detalhe = detalheOrdem === 'failed' && detalhePagamento ? detalhePagamento : detalheOrdem || detalhePagamento
  const forma = texto(metodo.id, 40) === 'pix' ? 'pix' : texto(metodo.type, 40).includes('card') ? 'cartao' : null
  const copiaCola = texto(metodo.qr_code, 2000)
  const qrBase64 = texto(metodo.qr_code_base64, 60000)
  return {
    id: texto(json.id),
    status: traduzirStatus(statusApi, detalhe),
    statusApi,
    detalhe,
    referenciaExterna: texto(json.external_reference),
    forma,
    pix: forma === 'pix' && copiaCola && qrBase64
      ? { copiaCola, qrBase64, expiraEm: texto(pagamento.date_of_expiration, 40) || null }
      : null,
  }
}

function pagador(pedido, forma) {
  const [primeiro, ...resto] = pedido.nome.trim().split(/\s+/)
  const identification = { type: 'CPF', number: pedido.cpf }
  // Credencial de teste só aceita e-mail @testuser.com; "APRO" aprova o Pix de teste sozinho
  if (modoTeste()) return { email: 'test@testuser.com', first_name: forma === 'pix' ? 'APRO' : primeiro, identification }
  return { email: pedido.email, first_name: primeiro, last_name: resto.join(' ') || undefined, identification }
}

export async function criarOrdemPix(pedido, idempotencia) {
  const valor = reais(pedido.total_centavos)
  return lerOrdem(await chamar('POST', '/v1/orders', {
    type: 'online',
    processing_mode: 'automatic',
    external_reference: `pedido-${pedido.numero}`,
    total_amount: valor,
    payer: pagador(pedido, 'pix'),
    transactions: {
      payments: [{
        amount: valor,
        payment_method: { id: 'pix', type: 'bank_transfer' },
        expiration_time: `PT${PIX_VALIDADE_MINUTOS}M`,
      }],
    },
  }, { 'X-Idempotency-Key': idempotencia }))
}

export async function criarOrdemCartao(pedido, cartao, idempotencia) {
  const valor = reais(pedido.total_centavos)
  return lerOrdem(await chamar('POST', '/v1/orders', {
    type: 'online',
    processing_mode: 'automatic',
    external_reference: `pedido-${pedido.numero}`,
    total_amount: valor,
    payer: pagador(pedido, 'cartao'),
    transactions: {
      payments: [{
        amount: valor,
        payment_method: {
          id: cartao.metodo,
          type: cartao.tipo,
          token: cartao.token,
          installments: cartao.tipo === 'debit_card' ? 1 : cartao.parcelas,
        },
      }],
    },
  }, { 'X-Idempotency-Key': idempotencia }))
}

export const consultarOrdem = async (id) => lerOrdem(await chamar('GET', `/v1/orders/${encodeURIComponent(id)}`))

export async function cancelarOrdem(id, idempotencia) {
  return lerOrdem(await chamar('POST', `/v1/orders/${encodeURIComponent(id)}/cancel`, undefined, { 'X-Idempotency-Key': idempotencia }))
}

/**
 * Assinatura do webhook: x-signature "ts=<n>,v1=<hmac>", HMAC-SHA256 da
 * assinatura secreta sobre "id:<data.id>;request-id:<x-request-id>;ts:<ts>;"
 * (data.id em minúsculas quando tem letras).
 */
export function assinaturaValida(cabecalho, idRequest, dataId, segredo) {
  if (!cabecalho || !segredo) return false
  const partes = Object.fromEntries(cabecalho.split(',').map((p) => {
    const [k, ...v] = p.split('=')
    return [k.trim(), v.join('=').trim()]
  }))
  const { ts, v1 } = partes
  if (!ts || !v1 || !/^\d{1,16}$/.test(ts) || !/^[0-9a-f]{64}$/i.test(v1)) return false
  let manifesto = ''
  if (dataId) manifesto += `id:${/[a-z]/i.test(dataId) ? dataId.toLowerCase() : dataId};`
  if (idRequest) manifesto += `request-id:${idRequest};`
  manifesto += `ts:${ts};`
  const esperado = createHmac('sha256', segredo).update(manifesto).digest()
  const recebido = Buffer.from(v1, 'hex')
  return recebido.length === esperado.length && timingSafeEqual(recebido, esperado)
}

export function motivoRecusa(detalhe) {
  const d = String(detalhe || '').toLowerCase()
  if (d.includes('insufficient') || d.includes('amount_limit')) return 'O cartão não tem limite suficiente. Tente outro cartão ou pague com Pix.'
  if (d.includes('bad_filled') || d.includes('invalid')) return 'Algum dado do cartão não confere. Revise número, validade, código e titular.'
  if (d.includes('high_risk')) return 'O pagamento foi recusado pela análise de segurança. Tente outro cartão ou pague com Pix.'
  if (d.includes('call_for_authorize')) return 'O banco pediu para autorizar a compra. Ligue para o banco do cartão e tente de novo, ou pague com Pix.'
  if (d.includes('rejected_by_issuer') || d.includes('rejected_by_bank')) return 'O banco do cartão recusou o pagamento. Tente outro cartão ou pague com Pix.'
  if (d.includes('disabled')) return 'Este cartão não pode ser usado. Tente outro cartão ou pague com Pix.'
  if (d.includes('max_attempts')) return 'Muitas tentativas com este cartão. Tente outro cartão ou pague com Pix.'
  return 'O pagamento não foi aprovado. Tente outro cartão ou pague com Pix.'
}
