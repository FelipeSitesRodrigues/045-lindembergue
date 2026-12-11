/* Página do pedido: pagamento (Pix ou cartão) e acompanhamento */
(() => {
  const { reais, digitos, mascara, cpfValido, idiomas, api } = window.Loja
  const raiz = document.getElementById('conteudo')
  const token = new URLSearchParams(location.search).get('t') || ''
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
  const ico = (id, cls = 'ico') => `<svg class="${cls}" aria-hidden="true"><use href="#${id}"/></svg>`

  let pedido = null
  let chavePublica = ''
  let aba = 'pix'
  let conferencia = null
  let relogio = null

  /* ------------------------------------------------------------------ */
  async function carregar() {
    const r = await api(`/api/pedido?t=${encodeURIComponent(token)}`)
    if (!r.ok) {
      raiz.innerHTML = `<div class="cartao pedido__estado"><h1>Pedido não encontrado</h1><p>${esc(r.erro || 'Confira o link do pedido.')}</p><a class="botao" href="/livro-fisico/" style="max-width:320px">Fazer um pedido</a></div>`
      return
    }
    pedido = r.pedido
    desenhar()
  }

  function resumoHtml(p) {
    const e = p.endereco
    return `
      <div class="cartao">
        <h2 class="cartao__titulo">Pedido nº ${p.numero}</h2>
        <dl class="resumo">
          <div><dt>${p.quantidade} ${p.quantidade > 1 ? 'livros' : 'livro'} Gestão de Excelência (${esc(idiomas[p.idioma])})</dt><dd>${reais(p.precoCentavos * p.quantidade)}</dd></div>
          <div><dt>Frete</dt><dd>${p.freteCentavos ? reais(p.freteCentavos) : 'Grátis'}</dd></div>
          <div class="resumo__total"><dt>Total</dt><dd>${reais(p.totalCentavos)}</dd></div>
        </dl>
        <address class="endereco"><strong>Entrega para ${esc(p.nome)}</strong>
          ${esc(e.logradouro)}, ${esc(e.numero)}${e.complemento ? ` (${esc(e.complemento)})` : ''}<br>
          ${esc(e.bairro)}, ${esc(e.cidade)}/${esc(e.uf)}<br>CEP ${esc(mascara.cep(e.cep))}
        </address>
      </div>`
  }

  function pararTudo() {
    clearTimeout(conferencia); conferencia = null
    clearInterval(relogio); relogio = null
  }

  function desenhar() {
    pararTudo()
    const p = pedido
    let principal = ''

    if (p.status === 'pago') {
      const enviado = p.envio === 'enviado'
      principal = `
        <div class="cartao pedido__estado">
          <div class="pedido__icone">${ico('ico-check')}</div>
          <h1>${enviado ? 'Seu livro foi enviado' : 'Pagamento aprovado'}</h1>
          <p>${enviado
            ? `O livro já está a caminho.${p.codigoRastreio ? ` Código de rastreio: <strong>${esc(p.codigoRastreio)}</strong>.` : ''}`
            : `Obrigado pela compra, ${esc(p.nome.split(' ')[0])}! O autor já recebeu o pedido e vai enviar o livro para o endereço informado.`}</p>
          ${p.codigoRastreio ? `<a class="botao botao--claro" style="max-width:340px;margin-inline:auto" href="https://rastreamento.correios.com.br/app/index.php" target="_blank" rel="noopener">Rastrear nos Correios</a>` : ''}
        </div>`
    } else if (p.status === 'em_analise') {
      principal = `
        <div class="cartao pedido__estado">
          <div class="pedido__icone pedido__icone--espera">${ico('ico-relogio')}</div>
          <h1>Pagamento em análise</h1>
          <p>O Mercado Pago está conferindo o pagamento. Costuma levar poucos minutos e esta página atualiza sozinha.</p>
          <p class="espera">Aguardando a confirmação</p>
        </div>`
      agendarConferencia()
    } else if (p.status === 'estornado' || p.status === 'cancelado') {
      principal = `
        <div class="cartao pedido__estado">
          <h1>Pedido ${p.status === 'estornado' ? 'estornado' : 'cancelado'}</h1>
          <p>${p.status === 'estornado' ? 'O valor foi devolvido pelo Mercado Pago.' : 'Este pedido foi cancelado.'} Em caso de dúvida, fale com o autor pelo WhatsApp.</p>
        </div>`
    } else {
      principal = pagamentoHtml()
    }

    raiz.innerHTML = `<div class="pedido__grid"><div>${principal}</div><aside>${resumoHtml(p)}</aside></div>`
    if (p.status === 'aguardando') ligarPagamento()
  }

  /* ------------------------------------------------------------------ */
  /* Pagamento                                                            */
  /* ------------------------------------------------------------------ */

  function pagamentoHtml() {
    if (pedido.pix) aba = 'pix'
    return `
      <div class="cartao">
        <h1 class="cartao__titulo" style="font-size:1.35rem">Como você quer pagar?</h1>
        <div class="abas" role="tablist" aria-label="Forma de pagamento">
          <button type="button" class="aba" role="tab" id="aba-pix" aria-controls="painel-pagamento" aria-selected="${aba === 'pix'}">${ico('ico-pix')} Pix</button>
          <button type="button" class="aba" role="tab" id="aba-cartao" aria-controls="painel-pagamento" aria-selected="${aba === 'cartao'}">${ico('ico-cartao')} Cartão</button>
        </div>
        <div id="painel-pagamento" role="tabpanel"></div>
        <p class="aviso-erro" id="erro-pagamento" role="alert"></p>
      </div>`
  }

  function ligarPagamento() {
    document.getElementById('aba-pix').addEventListener('click', () => trocarAba('pix'))
    document.getElementById('aba-cartao').addEventListener('click', () => trocarAba('cartao'))
    trocarAba(aba)
  }

  function trocarAba(nova) {
    aba = nova
    pararTudo()
    document.getElementById('aba-pix').setAttribute('aria-selected', String(aba === 'pix'))
    document.getElementById('aba-cartao').setAttribute('aria-selected', String(aba === 'cartao'))
    erroPagamento('')
    desmontarCartao()
    if (aba === 'pix') painelPix()
    else painelCartao()
  }

  const erroPagamento = (msg) => { const el = document.getElementById('erro-pagamento'); if (el) el.textContent = msg }

  /* --- Pix --- */
  function painelPix() {
    const painel = document.getElementById('painel-pagamento')
    const pix = pedido.pix
    if (!pix) {
      painel.innerHTML = `
        <p class="ajuda" style="font-size:.95rem">O Pix cai na hora e o pedido é confirmado na mesma tela. O código vale 30 minutos.</p>
        <button type="button" class="botao" id="gerar-pix">${ico('ico-pix')} Gerar Pix de ${reais(pedido.totalCentavos)}</button>`
      document.getElementById('gerar-pix').addEventListener('click', gerarPix)
      return
    }
    painel.innerHTML = `
      <div class="pix">
        <div>
          <ol class="pix__passos">
            <li>Abra o app do seu banco e escolha <strong>Pix copia e cola</strong>.</li>
            <li>Cole o código abaixo e confirme ${reais(pedido.totalCentavos)}.</li>
          </ol>
          <label class="rotulo" for="pix-codigo">Código Pix</label>
          <textarea id="pix-codigo" class="pix__codigo" rows="4" readonly>${esc(pix.copiaCola)}</textarea>
          <button type="button" class="botao" id="copiar-pix" style="margin-top:.7rem">Copiar código Pix</button>
        </div>
        <div class="pix__qr"><img src="data:image/png;base64,${esc(pix.qrBase64)}" width="190" height="190" alt="QR Code do Pix"></div>
      </div>
      <p class="espera">Esperando o pagamento</p>
      <p class="prazo" id="prazo-pix"></p>`
    document.getElementById('copiar-pix').addEventListener('click', async (ev) => {
      const area = document.getElementById('pix-codigo')
      try { await navigator.clipboard.writeText(pix.copiaCola) } catch { area.select(); document.execCommand?.('copy') }
      ev.currentTarget.textContent = 'Código copiado'
      setTimeout(() => { const b = document.getElementById('copiar-pix'); if (b) b.textContent = 'Copiar código Pix' }, 2500)
    })
    const fim = new Date(pix.expiraEm).getTime()
    const tique = () => {
      const resta = fim - Date.now()
      const el = document.getElementById('prazo-pix')
      if (!el) return
      if (resta <= 0) {
        pedido.pix = null
        pararTudo()
        painelPix()
        erroPagamento('Este Pix venceu. Gere outro para pagar.')
        return
      }
      const m = Math.floor(resta / 60000)
      const s = Math.floor((resta % 60000) / 1000)
      el.textContent = `Vence em ${m}:${String(s).padStart(2, '0')}. Assim que o Pix cair, esta página mostra a confirmação.`
    }
    tique()
    relogio = setInterval(tique, 1000)
    agendarConferencia()
  }

  async function gerarPix(ev) {
    const botao = ev.currentTarget
    botao.disabled = true
    botao.textContent = 'Gerando o Pix...'
    erroPagamento('')
    const r = await api('/api/pagar', { method: 'POST', body: JSON.stringify({ t: token, forma: 'pix' }) })
    if (r.pedido) pedido = r.pedido
    if (r.ok && pedido.status !== 'aguardando') return desenhar()
    if (r.ok && pedido.pix) return painelPix()
    botao.disabled = false
    botao.innerHTML = `${ico('ico-pix')} Gerar Pix de ${reais(pedido.totalCentavos)}`
    erroPagamento(r.erro || 'Não conseguimos gerar o Pix. Tente de novo.')
  }

  /* --- conferência enquanto espera --- */
  const inicioEspera = Date.now()
  function agendarConferencia() {
    clearTimeout(conferencia)
    const intervalo = Date.now() - inicioEspera < 10 * 60000 ? 5000 : 15000
    conferencia = setTimeout(async () => {
      if (document.visibilityState === 'visible') {
        const r = await api(`/api/pedido?t=${encodeURIComponent(token)}`)
        if (r.ok && r.pedido.status !== pedido.status) {
          pedido = r.pedido
          desenhar()
          return
        }
      }
      agendarConferencia()
    }, intervalo)
  }

  /* --- Cartão (campos seguros do Mercado Pago) --- */
  let sdk = null
  let campos = []
  let metodo = null

  function carregarSdk() {
    if (window.MercadoPago) return Promise.resolve()
    return new Promise((ok, falha) => {
      const s = document.createElement('script')
      s.src = 'https://sdk.mercadopago.com/js/v2'
      s.onload = () => ok()
      s.onerror = () => { s.remove(); falha(new Error('sdk')) }
      document.head.appendChild(s)
    })
  }

  function desmontarCartao() {
    campos.forEach((c) => { try { c.unmount() } catch { /* já saiu */ } })
    campos = []
    metodo = null
  }

  async function painelCartao() {
    const painel = document.getElementById('painel-pagamento')
    painel.innerHTML = `
      <form id="form-cartao" novalidate>
        <div class="campos">
          <div class="campo"><span class="rotulo" id="rot-numero">Número do cartão</span><div class="mp-caixa" id="mp-numero" aria-labelledby="rot-numero"></div></div>
          <div class="campo campo--3 campo--meio"><span class="rotulo">Validade</span><div class="mp-caixa" id="mp-validade"></div></div>
          <div class="campo campo--3 campo--meio"><span class="rotulo">Código de segurança</span><div class="mp-caixa" id="mp-cvv"></div></div>
          <div class="campo"><label for="titular">Nome impresso no cartão</label><input class="entrada" id="titular" autocomplete="cc-name" maxlength="80"><p class="campo__erro" id="erro-titular"></p></div>
          <div class="campo campo--3"><label for="cpf-titular">CPF do titular</label><input class="entrada" id="cpf-titular" inputmode="numeric" placeholder="000.000.000-00"><p class="campo__erro" id="erro-cpf-titular"></p></div>
          <div class="campo campo--3"><label for="parcelas">Parcelas</label><select class="entrada" id="parcelas"><option value="1">Digite o número do cartão</option></select></div>
        </div>
        <button type="submit" class="botao" id="pagar-cartao" disabled>Carregando...</button>
      </form>`
    const cpfTit = document.getElementById('cpf-titular')
    cpfTit.addEventListener('input', () => { cpfTit.value = mascara.cpf(cpfTit.value) })
    document.getElementById('form-cartao').addEventListener('submit', pagarCartao)

    try {
      if (!chavePublica) {
        const c = await api('/api/config')
        if (!c.ok) throw new Error('config')
        chavePublica = c.chavePublica
      }
      await carregarSdk()
    } catch {
      erroPagamento('Não conseguimos carregar o pagamento com cartão. Recarregue a página ou pague com Pix.')
      return
    }
    if (aba !== 'cartao' || !document.getElementById('mp-numero')) return

    sdk = sdk || new window.MercadoPago(chavePublica, { locale: 'pt-BR' })
    const estilo = { fontSize: '16px', color: '#0A1226' }
    const criar = (tipo, alvo, placeholder) => {
      const caixa = document.getElementById(alvo)
      const campo = sdk.fields.create(tipo, { placeholder, style: estilo }).mount(alvo)
      campo.on('focus', () => caixa.classList.add('is-foco'))
      campo.on('blur', () => caixa.classList.remove('is-foco'))
      campos.push(campo)
      return campo
    }
    const numero = criar('cardNumber', 'mp-numero', '0000 0000 0000 0000')
    criar('expirationDate', 'mp-validade', 'MM/AA')
    const cvv = criar('securityCode', 'mp-cvv', '123')
    const valor = (pedido.totalCentavos / 100).toFixed(2)
    let ultimoBin = null

    numero.on('binChange', async (dados) => {
      const bin = dados?.bin || null
      const sel = document.getElementById('parcelas')
      if (!bin) { ultimoBin = null; metodo = null; sel.innerHTML = '<option value="1">Digite o número do cartão</option>'; return }
      if (bin === ultimoBin) return
      ultimoBin = bin
      try {
        const { results } = await sdk.getPaymentMethods({ bin })
        const m = results?.[0]
        if (!m || (m.payment_type_id !== 'credit_card' && m.payment_type_id !== 'debit_card')) {
          metodo = null
          erroPagamento('Este cartão não é aceito. Use cartão de crédito ou débito, ou pague com Pix.')
          return
        }
        erroPagamento('')
        numero.update({ settings: m.settings?.[0]?.card_number })
        cvv.update({ settings: m.settings?.[0]?.security_code })
        metodo = { id: m.id, tipo: m.payment_type_id }
        if (m.payment_type_id === 'credit_card') {
          const [resp] = await sdk.getInstallments({ amount: valor, bin, paymentTypeId: 'credit_card' })
          const opcoes = (resp?.payer_costs || []).filter((c) => c.installments <= 6)
          sel.innerHTML = opcoes.length
            ? opcoes.map((c) => `<option value="${c.installments}">${esc(c.recommended_message)}</option>`).join('')
            : `<option value="1">1x de ${reais(pedido.totalCentavos)}</option>`
        } else {
          sel.innerHTML = `<option value="1">Débito à vista, ${reais(pedido.totalCentavos)}</option>`
        }
      } catch {
        metodo = null
      }
    })

    const botao = document.getElementById('pagar-cartao')
    botao.disabled = false
    botao.innerHTML = `${ico('ico-cadeado')} Pagar ${reais(pedido.totalCentavos)}`
  }

  let pagando = false
  async function pagarCartao(ev) {
    ev.preventDefault()
    if (pagando || !sdk) return
    erroPagamento('')
    const nome = document.getElementById('titular').value.trim()
    const cpf = digitos(document.getElementById('cpf-titular').value)
    let invalido = false
    const marcar = (id, msg) => {
      const p = document.getElementById(`erro-${id}`)
      p.textContent = msg
      p.closest('.campo').classList.toggle('tem-erro', Boolean(msg))
      if (msg) invalido = true
    }
    marcar('titular', nome.length < 3 ? 'Escreva o nome como está no cartão.' : '')
    marcar('cpf-titular', cpfValido(cpf) ? '' : 'Confira o CPF do titular.')
    if (invalido) return
    if (!metodo) { erroPagamento('Confira o número do cartão.'); return }

    pagando = true
    const botao = document.getElementById('pagar-cartao')
    botao.disabled = true
    botao.textContent = 'Processando o pagamento...'
    const voltar = () => { pagando = false; botao.disabled = false; botao.innerHTML = `${ico('ico-cadeado')} Pagar ${reais(pedido.totalCentavos)}` }

    let cartao
    try {
      cartao = await sdk.fields.createCardToken({ cardholderName: nome, identificationType: 'CPF', identificationNumber: cpf })
    } catch {
      erroPagamento('Confira número, validade e código de segurança do cartão.')
      return voltar()
    }

    const r = await api('/api/pagar', {
      method: 'POST',
      body: JSON.stringify({
        t: token, forma: 'cartao', token: cartao.id, metodo: metodo.id, tipo: metodo.tipo,
        parcelas: Number(document.getElementById('parcelas').value) || 1,
      }),
    })
    if (r.pedido) pedido = r.pedido
    if (r.ok && pedido.status !== 'aguardando') { pagando = false; return desenhar() }
    erroPagamento(r.erro || 'O pagamento não foi aprovado. Tente outro cartão ou pague com Pix.')
    voltar()
  }

  if (!/^[0-9a-f-]{36}$/i.test(token)) {
    raiz.innerHTML = '<div class="cartao pedido__estado"><h1>Pedido não encontrado</h1><p>Confira o link do pedido.</p></div>'
  } else carregar()
})()
