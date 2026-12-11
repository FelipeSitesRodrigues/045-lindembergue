/* Página de compra do livro físico: dados, endereço e criação do pedido */
(() => {
  const { reais, digitos, mascara, cpfValido, idiomas, api } = window.Loja
  const $ = (id) => document.getElementById(id)
  const form = $('form-compra')
  const estado = { preco: 6799, frete: 0, qtd: 1, ativa: true }

  /* --- preço e frete atuais (o painel pode mudar) --- */
  api('/api/config').then((r) => {
    if (!r.ok) return
    estado.preco = r.precoCentavos
    estado.frete = r.freteCentavos
    estado.ativa = r.vendaAtiva
    $('preco').textContent = reais(estado.preco)
    if (!estado.ativa) {
      $('erro-geral').textContent = 'As vendas do livro físico estão pausadas no momento. Fale com o autor pelo WhatsApp.'
      $('enviar').disabled = true
    }
    resumo()
  })

  function resumo() {
    const idioma = form.idioma.value
    const sub = estado.preco * estado.qtd
    $('resumo-item').textContent = `${estado.qtd} ${estado.qtd > 1 ? 'livros' : 'livro'} (${idiomas[idioma]})`
    $('resumo-sub').textContent = reais(sub)
    $('resumo-frete').textContent = estado.frete ? reais(estado.frete) : 'Grátis'
    $('resumo-total').textContent = reais(sub + estado.frete)
    $('qtd').textContent = estado.qtd
    $('qtd-menos').disabled = estado.qtd <= 1
    $('qtd-mais').disabled = estado.qtd >= 10
  }
  $('qtd-menos').addEventListener('click', () => { estado.qtd = Math.max(1, estado.qtd - 1); resumo() })
  $('qtd-mais').addEventListener('click', () => { estado.qtd = Math.min(10, estado.qtd + 1); resumo() })
  form.querySelectorAll('input[name="idioma"]').forEach((r) => r.addEventListener('change', resumo))

  /* --- máscaras --- */
  const mascarar = (el, fn) => el.addEventListener('input', () => { el.value = fn(el.value) })
  mascarar($('cpf'), mascara.cpf)
  mascarar($('cep'), mascara.cep)
  mascarar($('telefone'), mascara.tel)

  /* --- CEP preenche o endereço (ViaCEP) --- */
  let ultimoCep = ''
  $('cep').addEventListener('input', async () => {
    const cep = digitos($('cep').value)
    if (cep.length !== 8 || cep === ultimoCep) return
    ultimoCep = cep
    const ajuda = $('cep-ajuda')
    ajuda.textContent = 'Buscando o endereço...'
    try {
      const r = await fetch(`https://viacep.com.br/ws/${cep}/json/`)
      const e = await r.json()
      if (e.erro) { ajuda.textContent = 'CEP não encontrado. Preencha o endereço à mão.'; return }
      if (e.logradouro) $('logradouro').value = e.logradouro
      if (e.bairro) $('bairro').value = e.bairro
      if (e.localidade) $('cidade').value = e.localidade
      if (e.uf) $('uf').value = e.uf
      ajuda.textContent = 'Endereço encontrado. Confira e informe o número.'
      limparErro('cep'); ['logradouro', 'bairro', 'cidade', 'uf'].forEach(limparErro)
      ;(e.logradouro ? $('numero') : $('logradouro')).focus()
    } catch {
      ajuda.textContent = 'Não conseguimos buscar o CEP. Preencha o endereço à mão.'
    }
  })

  /* --- validação --- */
  function mostrarErro(campo, msg) {
    const p = $(`erro-${campo}`)
    if (!p) return
    p.textContent = msg
    p.closest('.campo')?.classList.add('tem-erro')
    $(campo)?.setAttribute('aria-invalid', 'true')
    $(campo)?.setAttribute('aria-describedby', `erro-${campo}`)
  }
  function limparErro(campo) {
    const p = $(`erro-${campo}`)
    if (!p) return
    p.textContent = ''
    p.closest('.campo')?.classList.remove('tem-erro')
    $(campo)?.removeAttribute('aria-invalid')
  }
  form.addEventListener('input', (e) => { if (e.target.id) limparErro(e.target.id) })

  function validar(d) {
    const erros = {}
    if (d.nome.trim().length < 5 || !d.nome.trim().includes(' ')) erros.nome = 'Escreva o nome completo.'
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(d.email.trim())) erros.email = 'Confira o e-mail.'
    const tel = digitos(d.telefone)
    if (tel.length < 10 || tel.length > 11) erros.telefone = 'Telefone com DDD.'
    if (!cpfValido(d.cpf)) erros.cpf = 'Confira o CPF.'
    if (digitos(d.cep).length !== 8) erros.cep = 'CEP com 8 números.'
    if (d.logradouro.trim().length < 3) erros.logradouro = 'Informe a rua.'
    if (!d.numero.trim()) erros.numero = 'Informe o número (ou S/N).'
    if (d.bairro.trim().length < 2) erros.bairro = 'Informe o bairro.'
    if (d.cidade.trim().length < 2) erros.cidade = 'Informe a cidade.'
    if (!d.uf) erros.uf = 'Escolha o estado.'
    return erros
  }

  let enviando = false
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault()
    if (enviando) return
    $('erro-geral').textContent = ''
    const f = new FormData(form)
    const d = Object.fromEntries(f.entries())
    d.quantidade = estado.qtd

    const erros = validar(d)
    Object.keys(erros).forEach((k) => mostrarErro(k, erros[k]))
    const primeiro = Object.keys(erros)[0]
    if (primeiro) { $(primeiro)?.focus(); return }

    enviando = true
    const botao = $('enviar')
    botao.disabled = true
    botao.textContent = 'Registrando o pedido...'
    const r = await api('/api/pedido', { method: 'POST', body: JSON.stringify(d) })
    if (r.ok && r.token) {
      location.href = `/pedido/?t=${encodeURIComponent(r.token)}`
      return
    }
    enviando = false
    botao.disabled = false
    botao.textContent = 'Continuar para o pagamento'
    if (r.campos) {
      Object.entries(r.campos).forEach(([k, v]) => mostrarErro(k, v))
      $(Object.keys(r.campos)[0])?.focus()
    }
    $('erro-geral').textContent = r.erro || 'Não conseguimos registrar o pedido. Tente de novo.'
  })

  resumo()
})()
