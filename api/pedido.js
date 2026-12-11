import {
  json, erro, lerCorpo, banco, lerConfig, pedidoPorToken, pedidoPublico,
  digitos, limpo, cpfValido, UFS, IDIOMAS, TOKEN,
} from './_lib/base.js'
import { sincronizarPedido } from './_lib/sincronizar.js'

/**
 * POST: cria o pedido com os dados e o endereço do comprador. O preço e o
 * frete saem da config no banco, nunca do navegador.
 */
export async function POST(request) {
  const d = await lerCorpo(request)
  if (!d) return erro('Dados inválidos.')
  // Campo escondido: só robô preenche
  if (d.site) return erro('Dados inválidos.')

  const p = {
    nome: limpo(d.nome, 120),
    email: limpo(d.email, 160).toLowerCase(),
    cpf: digitos(d.cpf),
    telefone: digitos(d.telefone),
    cep: digitos(d.cep),
    logradouro: limpo(d.logradouro, 160),
    numero_end: limpo(d.numero, 20),
    complemento: limpo(d.complemento, 80) || null,
    bairro: limpo(d.bairro, 80),
    cidade: limpo(d.cidade, 80),
    uf: limpo(d.uf, 2).toUpperCase(),
    idioma: String(d.idioma || ''),
    quantidade: Number(d.quantidade),
  }

  const erros = {}
  if (p.nome.length < 5 || !p.nome.includes(' ')) erros.nome = 'Escreva o nome completo.'
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(p.email)) erros.email = 'Confira o e-mail.'
  if (!cpfValido(p.cpf)) erros.cpf = 'Confira o CPF.'
  if (p.telefone.length < 10 || p.telefone.length > 11) erros.telefone = 'Telefone com DDD.'
  if (p.cep.length !== 8) erros.cep = 'CEP com 8 números.'
  if (p.logradouro.length < 3) erros.logradouro = 'Informe a rua.'
  if (!p.numero_end) erros.numero = 'Informe o número (ou S/N).'
  if (p.bairro.length < 2) erros.bairro = 'Informe o bairro.'
  if (p.cidade.length < 2) erros.cidade = 'Informe a cidade.'
  if (!UFS.includes(p.uf)) erros.uf = 'Escolha o estado.'
  if (!IDIOMAS[p.idioma]) erros.idioma = 'Escolha o idioma do livro.'
  if (!Number.isInteger(p.quantidade) || p.quantidade < 1 || p.quantidade > 10) erros.quantidade = 'Quantidade de 1 a 10.'
  if (Object.keys(erros).length) return erro('Confira os campos destacados.', 400, { campos: erros })

  try {
    const config = await lerConfig()
    if (!config.venda_ativa) return erro('As vendas do livro físico estão pausadas no momento. Fale com o autor pelo WhatsApp.', 409)

    const preco = config.preco_centavos
    const frete = config.frete_centavos
    const [pedido] = await banco('pedidos?select=token', {
      metodo: 'POST',
      corpo: { ...p, preco_centavos: preco, frete_centavos: frete, total_centavos: preco * p.quantidade + frete },
      preferir: 'return=representation',
    })
    return json({ ok: true, token: pedido.token }, 201)
  } catch (e) {
    console.error('pedido POST:', e.message)
    return erro('Não conseguimos registrar o pedido. Tente de novo em instantes.', 503)
  }
}

/**
 * GET ?t=<token>: situação do pedido. Enquanto espera pagamento, confere
 * direto no Mercado Pago (um webhook perdido não trava a venda).
 */
export async function GET(request) {
  const token = new URL(request.url).searchParams.get('t') || ''
  if (!TOKEN.test(token)) return erro('Pedido não encontrado.', 404)
  try {
    let pedido = await pedidoPorToken(token)
    if (!pedido) return erro('Pedido não encontrado.', 404)
    if ((pedido.status === 'aguardando' || pedido.status === 'em_analise') && pedido.mp_ordem_id) {
      try {
        pedido = await sincronizarPedido(pedido)
      } catch (e) {
        console.error(`pedido ${pedido.numero}: conferência no Mercado Pago falhou:`, e.message)
      }
    }
    return json({ ok: true, pedido: pedidoPublico(pedido) })
  } catch (e) {
    console.error('pedido GET:', e.message)
    return erro('Não conseguimos abrir o pedido. Tente de novo em instantes.', 503)
  }
}
