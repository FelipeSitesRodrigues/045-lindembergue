/*
 * Grava no pedido o que a API do Mercado Pago diz de uma ordem. Único
 * caminho que muda um pedido por causa de pagamento, venha do webhook ou da
 * conferência da página do pedido. Idempotente.
 */
import { banco, atualizarPedido } from './base.js'
import { consultarOrdem } from './mp.js'

function statusDoPedido(atual, ordem, ehAtual) {
  if (ordem.status === 'aprovado') return 'pago'
  if (ordem.status === 'estornado') return atual === 'pago' || ehAtual ? 'estornado' : atual
  // Pedido pago só sai de "pago" por estorno
  if (atual === 'pago' || atual === 'estornado') return atual
  if (!ehAtual) return atual
  if (ordem.status === 'em_analise') return 'em_analise'
  return 'aguardando' // pendente, recusado, cancelado, expirado: pode pagar de novo
}

export async function aplicarOrdem(ordem, pedido = null) {
  if (!pedido) {
    const numero = Number(/^pedido-(\d+)$/.exec(ordem.referenciaExterna)?.[1])
    if (!numero) return null
    ;[pedido] = await banco(`pedidos?numero=eq.${numero}&select=*`)
    if (!pedido) return null
  }

  const ehAtual = pedido.mp_ordem_id === ordem.id
  // Ordem antiga (trocou de Pix pra cartão, por exemplo) só importa se foi paga
  if (!ehAtual && ordem.status !== 'aprovado' && ordem.status !== 'estornado') return pedido

  const status = statusDoPedido(pedido.status, ordem, ehAtual)
  const campos = { status }
  if (ehAtual || ordem.status === 'aprovado') {
    campos.mp_ordem_id = ordem.id
    campos.mp_status = ordem.statusApi
    campos.mp_detalhe = ordem.detalhe || null
    if (ordem.forma) campos.forma = ordem.forma
  }
  if (status === 'pago' && !pedido.pago_em) campos.pago_em = new Date().toISOString()

  const mudou = Object.entries(campos).some(([k, v]) => pedido[k] !== v)
  if (!mudou) return pedido
  const [novo] = await atualizarPedido(pedido.numero, campos)
  return novo ?? pedido
}

export async function sincronizarPedido(pedido) {
  if (!pedido.mp_ordem_id) return pedido
  return aplicarOrdem(await consultarOrdem(pedido.mp_ordem_id), pedido)
}
