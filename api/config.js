import { json, erro, lerConfig, env } from './_lib/base.js'

/** Preço, frete e chave pública: a página de compra lê daqui (sempre o valor atual do painel). */
export async function GET() {
  try {
    const config = await lerConfig()
    return json({
      ok: true,
      precoCentavos: config.preco_centavos,
      freteCentavos: config.frete_centavos,
      vendaAtiva: config.venda_ativa,
      chavePublica: env('MP_PUBLIC_KEY'),
    })
  } catch (e) {
    console.error('config:', e.message)
    return erro('Loja indisponível no momento. Tente de novo em instantes.', 503)
  }
}
