import { env } from './_lib/base.js'
import { assinaturaValida, consultarOrdem } from './_lib/mp.js'
import { aplicarOrdem } from './_lib/sincronizar.js'

/*
 * Webhook do Mercado Pago (evento "Order (Mercado Pago)").
 * Confere a assinatura, ignora o que não é desta loja e não confia no corpo:
 * consulta a ordem na API e grava o que ela diz. Erro nosso devolve 500 e o
 * Mercado Pago tenta de novo; a página do pedido também confere sozinha.
 */
const ID_ORDEM = /^[A-Za-z0-9_-]{1,64}$/
const resposta = (status) => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } })

export async function POST(request) {
  const url = new URL(request.url)
  const corpo = await request.json().catch(() => ({}))
  const dataId = url.searchParams.get('data.id') || corpo?.data?.id || null
  const tipo = url.searchParams.get('type') || corpo?.type || null

  if (!assinaturaValida(request.headers.get('x-signature'), request.headers.get('x-request-id'), dataId, env('MP_WEBHOOK_SECRET'))) {
    return resposta(401)
  }
  // Outros eventos e o "Simular notificação" só confirmam o recebimento
  if (tipo !== 'order' || !dataId || !ID_ORDEM.test(dataId)) return resposta(200)

  try {
    const ordem = await consultarOrdem(dataId)
    // Ordem de outra venda da conta (sem referência de pedido nosso): ignora
    if (!/^pedido-\d+$/.test(ordem.referenciaExterna)) return resposta(200)
    await aplicarOrdem(ordem)
    return resposta(200)
  } catch (e) {
    // Ordem que não existe nesta conta (404) ou id inválido (400): não adianta repetir
    if (e?.status === 404 || e?.status === 400) return resposta(200)
    console.error(`webhook ordem ${dataId}:`, e.message)
    return resposta(500)
  }
}
