import { json, erro, lerCorpo, pedidoPorToken, pedidoPublico, atualizarPedido, TOKEN } from './_lib/base.js'
import {
  criarOrdemPix, criarOrdemCartao, cancelarOrdem, consultarOrdem, motivoRecusa, ErroMP, PARCELAS_MAXIMAS,
} from './_lib/mp.js'
import { aplicarOrdem } from './_lib/sincronizar.js'

const MAX_TENTATIVAS = 15

/**
 * POST { t, forma: 'pix' } ou { t, forma: 'cartao', token, metodo, tipo, parcelas }
 * Gera o pagamento do pedido no Mercado Pago.
 */
export async function POST(request) {
  const d = await lerCorpo(request)
  if (!d || !TOKEN.test(String(d.t || ''))) return erro('Pedido não encontrado.', 404)
  if (d.forma !== 'pix' && d.forma !== 'cartao') return erro('Forma de pagamento inválida.')

  let cartao = null
  if (d.forma === 'cartao') {
    const tipo = d.tipo === 'debit_card' ? 'debit_card' : d.tipo === 'credit_card' ? 'credit_card' : null
    const parcelas = Number(d.parcelas)
    if (!tipo || typeof d.token !== 'string' || !/^[A-Za-z0-9]{10,64}$/.test(d.token) ||
        typeof d.metodo !== 'string' || !/^[a-z_]{2,30}$/.test(d.metodo) ||
        !Number.isInteger(parcelas) || parcelas < 1 || parcelas > PARCELAS_MAXIMAS) {
      return erro('Confira os dados do cartão.')
    }
    cartao = { token: d.token, metodo: d.metodo, tipo, parcelas }
  }

  try {
    let pedido = await pedidoPorToken(d.t)
    if (!pedido) return erro('Pedido não encontrado.', 404)

    // Antes de gerar outro pagamento, confere o que já existe
    if (pedido.mp_ordem_id && pedido.status !== 'pago') {
      try {
        const anterior = await consultarOrdem(pedido.mp_ordem_id)
        pedido = await aplicarOrdem(anterior, pedido)
        // Pix ainda aberto e pedido de Pix de novo: devolve o mesmo código
        if (d.forma === 'pix' && pedido.status === 'aguardando' && anterior.status === 'pendente' && pedido.pix_copia_cola &&
            pedido.pix_expira && new Date(pedido.pix_expira) > new Date(Date.now() + 60000)) {
          return json({ ok: true, pedido: pedidoPublico(pedido) })
        }
        // Troca de forma (ou Pix vencendo): cancela o anterior pra não haver dois pagamentos
        if (pedido.status === 'aguardando' && anterior.status === 'pendente') {
          await cancelarOrdem(anterior.id, `cancelar-${anterior.id}`).catch((e) =>
            console.error(`pedido ${pedido.numero}: cancelar ordem ${anterior.id}:`, e.message))
        }
      } catch (e) {
        console.error(`pedido ${pedido.numero}: conferir ordem anterior:`, e.message)
        return erro('Não conseguimos falar com o Mercado Pago agora. Tente de novo em instantes.', 503)
      }
    }

    if (pedido.status === 'pago') return json({ ok: true, pedido: pedidoPublico(pedido) })
    if (pedido.status === 'em_analise') return json({ ok: true, pedido: pedidoPublico(pedido) })
    if (pedido.status !== 'aguardando') return erro('Este pedido foi encerrado. Faça um pedido novo.', 409)
    if (pedido.tentativas >= MAX_TENTATIVAS) {
      return erro('Muitas tentativas neste pedido. Fale com o autor pelo WhatsApp.', 429)
    }

    const tentativa = pedido.tentativas + 1
    const idempotencia = `${pedido.token}-${tentativa}`
    // Marca a tentativa antes de chamar a API: duas abas ao mesmo tempo não geram dois pagamentos com a mesma chave
    const marcado = await atualizarPedido(pedido.numero, { tentativas: tentativa }, `&tentativas=eq.${pedido.tentativas}`)
    if (!marcado.length) return erro('Já estamos processando um pagamento deste pedido. Aguarde alguns segundos.', 409)

    let ordem
    try {
      ordem = d.forma === 'pix' ? await criarOrdemPix(pedido, idempotencia) : await criarOrdemCartao(pedido, cartao, idempotencia)
    } catch (e) {
      if (e instanceof ErroMP) {
        console.error(`pedido ${pedido.numero}: Mercado Pago ${e.status} ${e.codigo}: ${e.message}`)
        if (e.status >= 400 && e.status < 500) {
          return erro(d.forma === 'pix'
            ? 'Não conseguimos gerar o Pix. Tente de novo ou pague com cartão.'
            : 'Não conseguimos processar o cartão. Confira os dados ou pague com Pix.', 422)
        }
      } else console.error(`pedido ${pedido.numero}: pagamento:`, e.message)
      return erro('O Mercado Pago não respondeu. Tente de novo em instantes.', 503)
    }

    const campos = {
      forma: d.forma,
      mp_ordem_id: ordem.id,
      mp_status: ordem.statusApi,
      mp_detalhe: ordem.detalhe || null,
      pix_copia_cola: ordem.pix?.copiaCola ?? null,
      pix_qr: ordem.pix?.qrBase64 ?? null,
      pix_expira: ordem.pix?.expiraEm ?? (ordem.pix ? new Date(Date.now() + 30 * 60000).toISOString() : null),
    }
    ;[pedido] = await atualizarPedido(pedido.numero, campos)
    pedido = await aplicarOrdem(ordem, pedido)

    if (d.forma === 'cartao' && ordem.status === 'recusado') {
      return json({ ok: false, erro: motivoRecusa(ordem.detalhe), pedido: pedidoPublico(pedido) }, 402)
    }
    if (d.forma === 'pix' && !ordem.pix) {
      console.error(`pedido ${pedido.numero}: ordem Pix ${ordem.id} sem QR (${ordem.statusApi} ${ordem.detalhe})`)
      return erro('Não conseguimos gerar o Pix. Tente de novo ou pague com cartão.', 422)
    }
    return json({ ok: true, pedido: pedidoPublico(pedido) })
  } catch (e) {
    console.error('pagar:', e.message)
    return erro('Algo deu errado do nosso lado. Tente de novo em instantes.', 503)
  }
}
