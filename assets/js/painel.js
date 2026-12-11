/* Painel de pedidos do livro físico (Supabase Auth + RLS: só admin lê e muda) */
(() => {
  const SUPABASE_URL = 'https://muxbipeethzkxemkwgmo.supabase.co'
  const SUPABASE_CHAVE = 'sb_publishable_0YueLpzWvfEEgjFLOSHUdg_MMpC4jgC'
  const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_CHAVE)
  const { reais, mascara, idiomas } = window.Loja
  const app = document.getElementById('app')
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
  const data = (iso) => iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : ''

  let pedidos = []
  let aba = 'pedidos'
  let configAtual = null
  const area = () => document.getElementById('aba')
  let filtro = 'enviar'

  /* ------------------------------------------------------------------ */
  function telaLogin(msg = '') {
    document.getElementById('sair').hidden = true
    app.innerHTML = `
      <div class="cartao" style="max-width:440px;margin:2rem auto">
        <h1 class="cartao__titulo" style="font-size:1.4rem">Entrar no painel</h1>
        <form id="login" class="campos" novalidate>
          <div class="campo"><label for="email">E-mail</label><input class="entrada" id="email" type="email" autocomplete="username" required></div>
          <div class="campo"><label for="senha">Senha</label><input class="entrada" id="senha" type="password" autocomplete="current-password" required></div>
          <div class="campo"><button class="botao" type="submit" id="entrar">Entrar</button><p class="aviso-erro" id="erro-login" role="alert">${esc(msg)}</p></div>
        </form>
      </div>`
    document.getElementById('login').addEventListener('submit', async (ev) => {
      ev.preventDefault()
      const botao = document.getElementById('entrar')
      botao.disabled = true
      botao.textContent = 'Entrando...'
      const { error } = await db.auth.signInWithPassword({
        email: document.getElementById('email').value.trim(),
        password: document.getElementById('senha').value,
      })
      if (error) {
        botao.disabled = false
        botao.textContent = 'Entrar'
        document.getElementById('erro-login').textContent = 'E-mail ou senha incorretos.'
        return
      }
      iniciar()
    })
  }

  /* ------------------------------------------------------------------ */
  async function iniciar() {
    const { data: { session } } = await db.auth.getSession()
    if (!session) return telaLogin()
    document.getElementById('sair').hidden = false

    const [p, c] = await Promise.all([
      db.from('pedidos').select('*').order('numero', { ascending: false }).limit(500),
      db.from('config').select('preco_centavos,frete_centavos,venda_ativa').eq('id', 1).maybeSingle(),
    ])
    if (p.error || c.error) {
      app.innerHTML = '<p class="aviso-erro">Não conseguimos carregar os pedidos. Recarregue a página.</p>'
      return
    }
    if (!c.data) {
      // Logado, mas sem permissão de administrador
      await db.auth.signOut()
      return telaLogin('Este usuário não tem acesso ao painel.')
    }
    pedidos = p.data
    configAtual = c.data
    window.PainelSite.iniciar(db)
    casca()

    // Rede de segurança do webhook: confere no Mercado Pago os pedidos ainda sem pagamento (últimos 3 dias)
    const recentes = pedidos.filter((x) => (x.status === 'aguardando' || x.status === 'em_analise') && x.mp_ordem_id &&
      Date.now() - new Date(x.criado_em).getTime() < 3 * 86400000).slice(0, 15)
    if (!recentes.length) return
    const mudou = (await Promise.all(recentes.map((x) =>
      fetch(`/api/pedido?t=${x.token}`, { cache: 'no-store' }).then((r) => r.json()).then((j) => j.ok && j.pedido.status !== x.status).catch(() => false),
    ))).some(Boolean)
    if (mudou) {
      const { data } = await db.from('pedidos').select('*').order('numero', { ascending: false }).limit(500)
      if (data) { pedidos = data; if (aba === 'pedidos') desenhar(configAtual) }
    }
  }

  const ABAS = { pedidos: 'Pedidos do livro', textos: 'Textos do site', fotos: 'Fotos', contatos: 'Contatos e Google' }
  function casca() {
    app.innerHTML = `
      <nav class="abas-painel" aria-label="Seções do painel">
        ${Object.entries(ABAS).map(([k, n]) => `<button type="button" data-aba="${k}" aria-pressed="${k === aba}">${n}</button>`).join('')}
      </nav>
      <div id="aba"></div>`
    app.querySelectorAll('[data-aba]').forEach((b) => b.addEventListener('click', () => {
      aba = b.dataset.aba
      app.querySelectorAll('[data-aba]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.aba === aba)))
      abrirAba()
    }))
    abrirAba()
  }
  function abrirAba() {
    if (aba === 'pedidos') desenhar(configAtual)
    else window.PainelSite.abrir(aba, area())
  }

  const grupos = {
    enviar: { nome: 'A enviar', teste: (p) => p.status === 'pago' && p.envio === 'a_enviar' },
    enviados: { nome: 'Enviados', teste: (p) => p.status === 'pago' && p.envio === 'enviado' },
    espera: { nome: 'Aguardando pagamento', teste: (p) => p.status === 'aguardando' || p.status === 'em_analise' },
    todos: { nome: 'Todos', teste: () => true },
  }

  function etiqueta(p) {
    if (p.status === 'pago') return p.envio === 'enviado' ? '<span class="etq etq--enviado">Enviado</span>' : '<span class="etq etq--pago">Pago, a enviar</span>'
    if (p.status === 'aguardando') return '<span class="etq etq--espera">Aguardando pagamento</span>'
    if (p.status === 'em_analise') return '<span class="etq etq--espera">Pagamento em análise</span>'
    return `<span class="etq etq--outro">${esc(p.status)}</span>`
  }

  function enderecoTexto(p) {
    return `${p.nome}\n${p.logradouro}, ${p.numero_end}${p.complemento ? ` - ${p.complemento}` : ''}\n${p.bairro} - ${p.cidade}/${p.uf}\nCEP ${mascara.cep(p.cep)}`
  }

  function cartaoPedido(p) {
    const wa = `https://wa.me/55${p.telefone}`
    const pago = p.status === 'pago'
    return `
      <article class="cartao ped" data-numero="${p.numero}">
        <div>
          <h2>Pedido nº ${p.numero} ${etiqueta(p)}</h2>
          <p class="ped__meta">Feito em ${data(p.criado_em)}${p.pago_em ? ` · pago em ${data(p.pago_em)}` : ''}${p.forma ? ` · ${p.forma === 'pix' ? 'Pix' : 'Cartão'}` : ''}</p>
          <p class="ped__linha"><strong>${p.quantidade} ${p.quantidade > 1 ? 'livros' : 'livro'} em ${esc(idiomas[p.idioma])}</strong> · total ${reais(p.total_centavos)}${p.frete_centavos ? ` (frete ${reais(p.frete_centavos)})` : ''}</p>
          <p class="ped__linha">${esc(p.nome)} · CPF ${esc(mascara.cpf(p.cpf))}</p>
          <p class="ped__linha"><a href="${wa}" target="_blank" rel="noopener">WhatsApp ${esc(mascara.tel(p.telefone))}</a> · <a href="mailto:${esc(p.email)}">${esc(p.email)}</a></p>
          <p class="ped__end">${esc(enderecoTexto(p))}</p>
        </div>
        <div class="ped__acoes">
          ${pago ? `
            <button type="button" class="botao botao--claro" data-acao="copiar">Copiar endereço</button>
            ${p.envio === 'a_enviar' ? `
              <div class="campo"><label for="rastreio-${p.numero}">Código de rastreio <small>(opcional)</small></label>
              <input class="entrada" id="rastreio-${p.numero}" maxlength="40" placeholder="Ex.: AB123456789BR"></div>
              <button type="button" class="botao" data-acao="enviar">Marcar como enviado</button>`
            : `
              <p class="ped__linha">Enviado em ${data(p.enviado_em)}${p.codigo_rastreio ? `<br>Rastreio: <strong>${esc(p.codigo_rastreio)}</strong>` : ''}</p>
              <button type="button" class="botao botao--claro" data-acao="desfazer">Voltar para "a enviar"</button>`}
          ` : '<p class="ped__linha" style="color:var(--on-light-soft)">Ainda sem pagamento. Não enviar.</p>'}
        </div>
      </article>`
  }

  function desenhar(config) {
    const contagem = Object.fromEntries(Object.entries(grupos).map(([k, g]) => [k, pedidos.filter(g.teste).length]))
    const lista = pedidos.filter(grupos[filtro].teste)
    area().innerHTML = `
      <div class="painel__topo"><h1>Pedidos do livro físico</h1></div>
      <div class="filtros" role="group" aria-label="Filtrar pedidos">
        ${Object.entries(grupos).map(([k, g]) => `<button type="button" class="filtro" data-filtro="${k}" aria-pressed="${k === filtro}">${g.nome} (${contagem[k]})</button>`).join('')}
      </div>
      <div class="lista">${lista.length ? lista.map(cartaoPedido).join('') : '<div class="cartao vazio">Nenhum pedido aqui.</div>'}</div>

      <section class="cartao config" style="margin-top:2.4rem">
        <h2 class="cartao__titulo">Preço e frete</h2>
        <form id="form-config" class="campos" novalidate>
          <div class="campo campo--2"><label for="cfg-preco">Preço do livro (R$)</label><input class="entrada" id="cfg-preco" inputmode="decimal" value="${(config.preco_centavos / 100).toFixed(2).replace('.', ',')}"></div>
          <div class="campo campo--2"><label for="cfg-frete">Frete por pedido (R$)</label><input class="entrada" id="cfg-frete" inputmode="decimal" value="${(config.frete_centavos / 100).toFixed(2).replace('.', ',')}"></div>
          <div class="campo campo--2"><label class="chave"><input type="checkbox" id="cfg-ativa" ${config.venda_ativa ? 'checked' : ''}> Vendas abertas</label></div>
          <div class="campo"><button class="botao" type="submit" style="max-width:260px">Salvar</button><p class="ok" id="cfg-ok" role="status"></p><p class="aviso-erro" id="cfg-erro" role="alert"></p></div>
        </form>
      </section>`

    area().querySelectorAll('[data-filtro]').forEach((b) => b.addEventListener('click', () => { filtro = b.dataset.filtro; desenhar(config) }))
    area().querySelectorAll('.ped').forEach((el) => {
      const p = pedidos.find((x) => x.numero === Number(el.dataset.numero))
      el.querySelectorAll('[data-acao]').forEach((b) => b.addEventListener('click', () => acao(b.dataset.acao, p, b, config)))
    })
    document.getElementById('form-config').addEventListener('submit', (ev) => salvarConfig(ev, config))
  }

  async function acao(tipo, p, botao, config) {
    if (tipo === 'copiar') {
      try { await navigator.clipboard.writeText(enderecoTexto(p)) } catch { /* sem permissão */ }
      botao.textContent = 'Endereço copiado'
      setTimeout(() => { botao.textContent = 'Copiar endereço' }, 2000)
      return
    }
    const campos = tipo === 'enviar'
      ? { envio: 'enviado', enviado_em: new Date().toISOString(), codigo_rastreio: document.getElementById(`rastreio-${p.numero}`).value.trim().toUpperCase() || null }
      : { envio: 'a_enviar', enviado_em: null }
    if (tipo === 'desfazer' && !confirm(`Voltar o pedido nº ${p.numero} para "a enviar"?`)) return
    botao.disabled = true
    const { data: novo, error } = await db.from('pedidos').update(campos).eq('numero', p.numero).select('*').single()
    if (error) { botao.disabled = false; alert('Não conseguimos salvar. Tente de novo.'); return }
    pedidos = pedidos.map((x) => (x.numero === p.numero ? novo : x))
    desenhar(config)
  }

  const paraCentavos = (texto) => {
    const limpo = String(texto).trim().replace(/[R$\s]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')
    if (!/^\d+(\.\d{1,2})?$/.test(limpo)) return null
    return Math.round(Number(limpo) * 100)
  }

  async function salvarConfig(ev, config) {
    ev.preventDefault()
    const ok = document.getElementById('cfg-ok')
    const erro = document.getElementById('cfg-erro')
    ok.textContent = ''; erro.textContent = ''
    const preco = paraCentavos(document.getElementById('cfg-preco').value)
    const frete = paraCentavos(document.getElementById('cfg-frete').value)
    if (preco === null || preco < 100) { erro.textContent = 'Confira o preço (ex.: 67,99).'; return }
    if (frete === null) { erro.textContent = 'Confira o frete (ex.: 25,00 ou 0).'; return }
    const campos = { preco_centavos: preco, frete_centavos: frete, venda_ativa: document.getElementById('cfg-ativa').checked, atualizado_em: new Date().toISOString() }
    const { data: novo, error } = await db.from('config').update(campos).eq('id', 1).select('preco_centavos,frete_centavos,venda_ativa').single()
    if (error) { erro.textContent = 'Não conseguimos salvar. Tente de novo.'; return }
    Object.assign(config, novo)
    desenhar(config)
    document.getElementById('cfg-ok').textContent = 'Salvo. A página de compra já mostra os valores novos.'
  }

  document.getElementById('sair').addEventListener('click', async () => { await db.auth.signOut(); telaLogin() })
  iniciar()
})()
