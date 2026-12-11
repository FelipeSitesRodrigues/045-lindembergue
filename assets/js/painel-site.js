/*
 * Editor do site no painel: textos, fotos, contatos e Google.
 * As mudanças ficam pendentes até "Salvar e publicar": aí grava na tabela conteudo, sobe as
 * fotos pro Storage e chama publicar(), que pede um build novo à Vercel (~1 min).
 * Só grava o que mudou; voltar ao original apaga a linha.
 */
window.PainelSite = (() => {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
  let db = null
  let def = null // conteudo.json (campos e originais)
  let mapa = {} // o que está salvo no banco
  const pend = new Map() // chave -> texto novo, ou null pra voltar ao original
  const fotosPend = new Map() // arquivo -> { blob, url }
  let abaAtual = null
  let area = null
  let carregado = false

  async function carregar() {
    const [d, c] = await Promise.all([
      fetch('/painel/conteudo.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : Promise.reject(new Error('conteudo.json')))),
      db.from('conteudo').select('chave,valor'),
    ])
    if (c.error) throw c.error
    def = d
    mapa = Object.fromEntries(c.data.map((l) => [l.chave, l.valor]))
    carregado = true
  }

  const padraoDe = (chave) => {
    const [tipo, k] = [chave.slice(0, chave.indexOf(':')), chave.slice(chave.indexOf(':') + 1)]
    if (tipo === 't') return def.textos.find((c) => c.k === k)?.padrao ?? ''
    if (tipo === 'contato') return def.contatos.find((c) => c.k === k)?.padrao ?? ''
    if (tipo === 'seo') return def.seo.find((c) => c.k === k)?.padrao ?? ''
    return ''
  }
  const salvo = (chave) => mapa[chave] ?? padraoDe(chave)
  const atual = (chave) => (pend.has(chave) ? (pend.get(chave) ?? padraoDe(chave)) : salvo(chave))

  function marcar(chave, valor) {
    const v = valor.replace(/\r/g, '')
    const limpo = v.trim()
    const padrao = padraoDe(chave)
    const alvo = !limpo || limpo === padrao ? null : v
    const jaSalvo = mapa[chave] ?? null
    if ((alvo === null && jaSalvo === null) || (alvo !== null && alvo === jaSalvo)) pend.delete(chave)
    else pend.set(chave, alvo)
    barra()
  }

  const totalPend = () => pend.size + fotosPend.size

  /* ------------------------------------------------------------------ barra de publicar */
  function barra(msg = '', tipo = '') {
    let b = document.getElementById('barra-publicar')
    if (!b) {
      b = document.createElement('div')
      b.id = 'barra-publicar'
      b.className = 'barra-pub'
      document.body.appendChild(b)
    }
    const n = totalPend()
    if (!n && !msg) { b.hidden = true; return }
    b.hidden = false
    b.innerHTML = `
      <div class="wrap barra-pub__in">
        <p class="barra-pub__txt ${tipo}" role="status">${msg ? esc(msg) : `Você tem <strong>${n}</strong> ${n > 1 ? 'alterações' : 'alteração'} ainda não ${n > 1 ? 'publicadas' : 'publicada'} no site.`}</p>
        ${n ? `<button type="button" class="botao botao--claro" id="descartar">Descartar</button>
        <button type="button" class="botao" id="publicar">Salvar e publicar</button>` : ''}
      </div>`
    b.querySelector('#publicar')?.addEventListener('click', publicar)
    b.querySelector('#descartar')?.addEventListener('click', () => {
      if (!confirm('Descartar as alterações que ainda não foram publicadas?')) return
      pend.clear(); fotosPend.forEach((f) => URL.revokeObjectURL(f.url)); fotosPend.clear()
      barra(); abrir(abaAtual, area)
    })
  }

  async function publicar() {
    const botao = document.getElementById('publicar')
    botao.disabled = true
    botao.textContent = 'Publicando...'
    try {
      // 1. fotos novas pro Storage
      for (const [arq, f] of fotosPend) {
        const nome = `fotos/${arq.split('/').pop().replace(/\.\w+$/, '')}-${Date.now()}.webp`
        const up = await db.storage.from('midia').upload(nome, f.blob, { contentType: 'image/webp', upsert: false })
        if (up.error) throw new Error(`foto: ${up.error.message}`)
        pend.set(`img:${arq}`, db.storage.from('midia').getPublicUrl(nome).data.publicUrl)
      }
      // 2. textos, contatos e fotos no banco
      const gravar = [...pend].filter(([, v]) => v !== null).map(([chave, valor]) => ({ chave, valor, atualizado_em: new Date().toISOString() }))
      const apagar = [...pend].filter(([, v]) => v === null).map(([chave]) => chave)
      if (gravar.length) { const r = await db.from('conteudo').upsert(gravar); if (r.error) throw r.error }
      if (apagar.length) { const r = await db.from('conteudo').delete().in('chave', apagar); if (r.error) throw r.error }
      // 3. pede o build novo
      const { data, error } = await db.rpc('publicar')
      if (error) throw error
      for (const [k, v] of pend) { if (v === null) delete mapa[k]; else mapa[k] = v }
      pend.clear(); fotosPend.forEach((f) => URL.revokeObjectURL(f.url)); fotosPend.clear()
      abrir(abaAtual, area)
      barra(data?.mensagem || 'Pronto! Em cerca de 1 minuto o site estará atualizado.', data?.ok ? 'is-ok' : 'is-erro')
    } catch (e) {
      console.error(e)
      botao.disabled = false
      botao.textContent = 'Salvar e publicar'
      alert('Não conseguimos publicar. Confira a internet e tente de novo.')
    }
  }

  window.addEventListener('beforeunload', (ev) => { if (totalPend()) { ev.preventDefault(); ev.returnValue = '' } })

  /* ------------------------------------------------------------------ textos */
  function campoTexto(chave, rotulo, extra = '', linhasMin = 1) {
    const v = atual(chave)
    const mudou = v.trim() !== padraoDe(chave)
    const linhas = Math.max(linhasMin, Math.min(10, Math.ceil(v.length / 70) + (v.match(/\n/g)?.length || 0)))
    const id = `f-${chave.replace(/[^a-z0-9]/gi, '-')}`
    return `
      <div class="ed ${pend.has(chave) ? 'is-pend' : ''}" data-chave="${esc(chave)}">
        <label for="${id}">${esc(rotulo)}${extra}</label>
        <textarea class="entrada ed__txt" id="${id}" rows="${linhas}">${esc(v)}</textarea>
        <div class="ed__pe">
          <span class="ed__marca">${pend.has(chave) ? 'Alterado, falta publicar' : mudou ? 'Editado' : ''}</span>
          <button type="button" class="ed__voltar" ${mudou ? '' : 'hidden'}>Voltar ao original</button>
        </div>
      </div>`
  }

  const ajustar = (t) => { if (!t.offsetParent) return; t.style.height = 'auto'; t.style.height = t.scrollHeight + 3 + 'px' }
  function ligarCampos(raiz) {
    raiz.querySelectorAll('details').forEach((d) => d.addEventListener('toggle', () => d.querySelectorAll('textarea').forEach(ajustar)))
    window.onresize = () => raiz.querySelectorAll('textarea').forEach(ajustar)
    raiz.querySelectorAll('.ed').forEach((ed) => {
      const chave = ed.dataset.chave
      const txt = ed.querySelector('textarea, input')
      requestAnimationFrame(() => ajustar(txt))
      txt.addEventListener('input', () => {
        ajustar(txt)
        marcar(chave, txt.value)
        ed.classList.toggle('is-pend', pend.has(chave))
        ed.querySelector('.ed__marca').textContent = pend.has(chave) ? 'Alterado, falta publicar' : ''
        ed.querySelector('.ed__voltar').hidden = txt.value.trim() === padraoDe(chave)
      })
      ed.querySelector('.ed__voltar').addEventListener('click', () => {
        txt.value = padraoDe(chave)
        txt.dispatchEvent(new Event('input'))
      })
    })
  }

  function abaTextos() {
    const secoes = []
    for (const c of def.textos) {
      let s = secoes.find((x) => x.nome === c.secao)
      if (!s) secoes.push((s = { nome: c.secao, campos: [] }))
      s.campos.push(c)
    }
    area.innerHTML = `
      <div class="cartao ajuda-ed">
        <p><strong>Como editar:</strong> mude o texto na caixa e clique em <strong>Salvar e publicar</strong> (na barra que aparece embaixo). Em cerca de 1 minuto o site atualiza.</p>
        <p>Para pular linha, aperte Enter. Para itálico, escreva entre asteriscos: <code>*assim*</code>. A palavra ADVISER ganha o estilo da marca sozinha.</p>
        <label class="busca"><span>Procurar um texto</span><input class="entrada" id="busca" type="search" placeholder="Digite uma palavra do texto que quer mudar"></label>
      </div>
      ${secoes.map((s, i) => `
        <details class="cartao secao-ed" ${i === 0 ? 'open' : ''}>
          <summary>${esc(s.nome)} <small>${s.campos.length} textos</small></summary>
          <div class="secao-ed__campos">${s.campos.map((c) => campoTexto(`t:${c.k}`, c.rotulo)).join('')}</div>
        </details>`).join('')}`
    ligarCampos(area)
    area.querySelector('#busca').addEventListener('input', (ev) => {
      const q = ev.target.value.trim().toLowerCase()
      area.querySelectorAll('.secao-ed').forEach((sec) => {
        let algum = false
        sec.querySelectorAll('.ed').forEach((ed) => {
          const ok = !q || ed.querySelector('textarea').value.toLowerCase().includes(q)
          ed.hidden = !ok
          algum ||= ok
        })
        sec.hidden = !algum
        if (q && algum) sec.open = true
      })
    })
  }

  /* ------------------------------------------------------------------ fotos */
  async function recortar(arquivo, w, h) {
    const bmp = await createImageBitmap(arquivo)
    const escala = Math.max(w / bmp.width, h / bmp.height)
    const sw = w / escala
    const sh = h / escala
    const sx = (bmp.width - sw) / 2
    const sy = (bmp.height - sh) / 2
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bmp, sx, sy, sw, sh, 0, 0, w, h)
    bmp.close?.()
    return new Promise((ok, falha) => canvas.toBlob((b) => (b ? ok(b) : falha(new Error('webp'))), 'image/webp', 0.84))
  }

  function abaFotos() {
    area.innerHTML = `
      <div class="cartao ajuda-ed"><p><strong>Como trocar uma foto:</strong> clique em <strong>Trocar foto</strong> e escolha a imagem no computador ou no celular. Ela é ajustada sozinha ao tamanho do espaço (as bordas que sobrarem são cortadas). Depois clique em <strong>Salvar e publicar</strong>.</p></div>
      <div class="fotos-ed">
        ${def.fotos.map((f) => {
          const nova = fotosPend.get(f.arq)?.url
          const src = nova || mapa[`img:${f.arq}`] || `/${f.arq}?v=${Date.now()}`
          const editada = Boolean(mapa[`img:${f.arq}`]) || pend.get(`img:${f.arq}`) === null
          return `
          <div class="cartao foto-ed ${nova || pend.has(`img:${f.arq}`) ? 'is-pend' : ''}" data-arq="${esc(f.arq)}">
            <img src="${esc(src)}" alt="" style="aspect-ratio:${f.w}/${f.h}">
            <p class="foto-ed__nome">${esc(f.rotulo)}</p>
            <p class="ajuda">Formato ${f.w > f.h ? 'deitado' : 'em pé'}, ${f.w} × ${f.h} px</p>
            <label class="botao botao--claro foto-ed__troca">Trocar foto<input type="file" accept="image/jpeg,image/png,image/webp" hidden></label>
            ${(editada && pend.get(`img:${f.arq}`) !== null) || nova ? '<button type="button" class="ed__voltar">Voltar à foto original</button>' : ''}
            <p class="ed__marca">${nova || pend.has(`img:${f.arq}`) ? 'Alterada, falta publicar' : ''}</p>
          </div>`
        }).join('')}
      </div>`
    area.querySelectorAll('.foto-ed').forEach((card) => {
      const f = def.fotos.find((x) => x.arq === card.dataset.arq)
      card.querySelector('input[type=file]').addEventListener('change', async (ev) => {
        const arquivo = ev.target.files?.[0]
        if (!arquivo) return
        if (arquivo.size > 25 * 1024 * 1024) { alert('Essa imagem é muito grande. Escolha uma de até 25 MB.'); return }
        try {
          const blob = await recortar(arquivo, f.w, f.h)
          const antigo = fotosPend.get(f.arq)
          if (antigo) URL.revokeObjectURL(antigo.url)
          fotosPend.set(f.arq, { blob, url: URL.createObjectURL(blob) })
          pend.delete(`img:${f.arq}`)
          barra(); abaFotos()
        } catch {
          alert('Não conseguimos abrir essa imagem. Tente uma foto em JPG ou PNG.')
        }
      })
      card.querySelector('.ed__voltar')?.addEventListener('click', () => {
        const antigo = fotosPend.get(f.arq)
        if (antigo) { URL.revokeObjectURL(antigo.url); fotosPend.delete(f.arq) }
        if (mapa[`img:${f.arq}`]) pend.set(`img:${f.arq}`, null)
        else pend.delete(`img:${f.arq}`)
        barra(); abaFotos()
      })
    })
  }

  /* ------------------------------------------------------------------ contatos e Google */
  function abaContatos() {
    area.innerHTML = `
      <div class="cartao ajuda-ed"><p>O que você mudar aqui é trocado em <strong>todas as páginas</strong> do site (botões, rodapé, contato). Depois clique em <strong>Salvar e publicar</strong>.</p></div>
      <section class="cartao"><h2 class="cartao__titulo">Contatos e redes</h2>
        <div class="contatos-ed">${def.contatos.map((c) => campoTexto(`contato:${c.k}`, c.rotulo)).join('')}</div>
      </section>
      <section class="cartao"><h2 class="cartao__titulo">Como o site aparece no Google</h2>
        ${def.seo.map((c) => campoTexto(`seo:${c.k}`, c.rotulo, c.k === 'titulo' ? ' <small>(ideal até 60 letras)</small>' : ' <small>(ideal até 155 letras)</small>', 2)).join('')}
      </section>`
    area.querySelectorAll('.contatos-ed textarea').forEach((t) => { t.rows = 1 })
    ligarCampos(area)
  }

  /* ------------------------------------------------------------------ */
  async function abrir(nome, alvo) {
    abaAtual = nome
    area = alvo
    if (!carregado) {
      area.innerHTML = '<p class="carregando">Carregando...</p>'
      try { await carregar() } catch (e) {
        console.error(e)
        area.innerHTML = '<p class="aviso-erro">Não conseguimos carregar os textos do site. Recarregue a página.</p>'
        return
      }
    }
    if (abaAtual !== nome) return
    if (nome === 'textos') abaTextos()
    else if (nome === 'fotos') abaFotos()
    else abaContatos()
    barra()
  }

  return { iniciar(cliente) { db = cliente }, abrir }
})()
