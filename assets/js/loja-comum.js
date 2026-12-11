/* Utilidades da loja do livro (compra e pedido) */
window.Loja = {
  reais(centavos) {
    return (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\s/, ' ')
  },
  digitos(v) { return String(v || '').replace(/\D/g, '') },
  idiomas: { pt: 'Português', en: 'Inglês', es: 'Espanhol' },
  cpfValido(valor) {
    const cpf = String(valor || '').replace(/\D/g, '')
    if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false
    for (const t of [9, 10]) {
      let soma = 0
      for (let i = 0; i < t; i++) soma += Number(cpf[i]) * (t + 1 - i)
      if (((soma * 10) % 11) % 10 !== Number(cpf[t])) return false
    }
    return true
  },
  mascara: {
    cpf(v) { return v.replace(/\D/g, '').slice(0, 11).replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2') },
    cep(v) { return v.replace(/\D/g, '').slice(0, 8).replace(/(\d{5})(\d)/, '$1-$2') },
    tel(v) {
      const d = v.replace(/\D/g, '').slice(0, 11)
      if (d.length <= 2) return d.length ? `(${d}` : ''
      if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`
      if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`
      return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
    },
  },
  async api(caminho, opcoes = {}) {
    let resposta
    try {
      resposta = await fetch(caminho, {
        ...opcoes,
        headers: { 'Content-Type': 'application/json', ...(opcoes.headers || {}) },
        cache: 'no-store',
      })
    } catch {
      return { ok: false, status: 0, erro: 'Sem conexão. Confira sua internet e tente de novo.' }
    }
    const dados = await resposta.json().catch(() => ({}))
    return { status: resposta.status, ...dados, ok: resposta.ok && dados.ok !== false }
  },
}
