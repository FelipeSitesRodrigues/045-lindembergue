/**
 * Build do site da 045 (Vercel roda isto a cada push e a cada "Publicar" do painel).
 *
 * O site continua estático: copia os arquivos pra dist/, lê no Supabase o que o Lindembergue
 * editou no /painel (tabela conteudo) e aplica:
 *   t:<secao.N>      texto do elemento com data-t="secao.N" (só o que mudou; o resto fica como no código)
 *   img:<arquivo>    foto nova (do Storage) gravada por cima do arquivo original, mesmo nome
 *   contato:<campo>  WhatsApp, e-mail, redes e link da Hotmart, trocados em todas as páginas
 *   seo:<campo>      título e descrição da home pro Google
 * E gera dist/painel/conteudo.json com os campos e os textos originais, que o painel usa.
 *
 * Na Vercel o build FALHA se o Supabase não responder (fica no ar a versão anterior).
 * No PC, sem rede, segue com o original e avisa.
 */
import * as cheerio from 'cheerio'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const RAIZ = path.dirname(fileURLToPath(import.meta.url))
const DIST = path.join(RAIZ, 'dist')
const SUPABASE_URL = 'https://muxbipeethzkxemkwgmo.supabase.co'
const CHAVE_PUBLICA = 'sb_publishable_0YueLpzWvfEEgjFLOSHUdg_MMpC4jgC'
const STORAGE = `${SUPABASE_URL}/storage/v1/object/public/midia/`
const NA_VERCEL = Boolean(process.env.VERCEL)

const FORA = new Set(['api', 'supabase', 'node_modules', 'dist', '.vercel', '.git', 'scripts', 'build.mjs', 'package.json', 'package-lock.json', 'vercel.json', '.gitignore', 'DESIGN.md'])

const SECOES = {
  hero: 'Topo (primeira tela)', selos: 'Selos abaixo do topo', servicos: 'Serviços', sobre: 'Sobre (Quem é)',
  metodologia: 'Metodologia', livro: 'Livro', resultados: 'Resultados', contato: 'Contato', rodape: 'Rodapé',
}

const FOTOS = [
  { arq: 'assets/img/hero.webp', rotulo: 'Foto principal no computador (fundo do topo)', w: 1672, h: 941 },
  { arq: 'assets/img/hero-mobile.webp', rotulo: 'Foto principal no celular', w: 760, h: 881 },
  { arq: 'assets/img/sobre.webp', rotulo: 'Foto da seção "Quem é"', w: 700, h: 845 },
  { arq: 'assets/img/livro.webp', rotulo: 'Foto do livro (seção "Quem é")', w: 760, h: 913 },
  { arq: 'assets/img/capa-livro.webp', rotulo: 'Capa do livro', w: 820, h: 1139 },
]

// Contatos: valor original e como ele aparece no código
const CONTATOS = {
  whatsapp: { rotulo: 'WhatsApp (com DDD)', padrao: '(21) 96702-1002' },
  email: { rotulo: 'E-mail', padrao: 'lindembergue.adviser@gmail.com' },
  instagram: { rotulo: 'Instagram (usuário, sem @)', padrao: 'lmatos1953' },
  facebook: { rotulo: 'Facebook (usuário)', padrao: 'lindembergue.matos' },
  youtube: { rotulo: 'YouTube (usuário, sem @)', padrao: 'lindemberguematos3135' },
  hotmart: { rotulo: 'Link do e-book na Hotmart', padrao: 'https://go.hotmart.com/G107372127F' },
}

const avisos = []

// ---------------------------------------------------------------- texto <-> marcação simples
// No painel o texto é puro: quebra de linha vira <br>, *assim* vira itálico e ADVISER ganha o
// estilo da marca. Nada de HTML vindo do painel chega à página.
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
export function paraHtml(texto) {
  return esc(String(texto).trim())
    .replace(/\*([^*\n]+)\*/g, '<em>$1</em>')
    .replace(/\bADVISER\b/g, '<span class="adviser">ADVISER</span>')
    .replace(/\r?\n/g, '<br>')
}
function paraTexto($, el) {
  let s = ''
  for (const k of $(el).contents().toArray()) {
    if (k.type === 'text') s += k.data
    else if (k.type === 'tag') {
      const tag = k.tagName.toLowerCase()
      if (tag === 'br') s += '\n'
      else if (tag === 'em') s += `*${paraTexto($, k)}*`
      else s += paraTexto($, k)
    }
  }
  return s
}
const limpar = (s) => s.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).join('\n').trim()

// ---------------------------------------------------------------- Supabase
async function lerSupabase() {
  const h = { apikey: CHAVE_PUBLICA }
  const pedir = async (rota) => {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${rota}`, { headers: h, signal: AbortSignal.timeout(20000) })
    if (!r.ok) throw new Error(`${rota.split('?')[0]} respondeu ${r.status} ${await r.text()}`)
    return r.json()
  }
  try {
    const [linhas, [config]] = await Promise.all([pedir('conteudo?select=chave,valor'), pedir('config?select=preco_centavos&id=eq.1')])
    return { mapa: Object.fromEntries(linhas.map((l) => [l.chave, l.valor])), preco: config?.preco_centavos ?? null }
  } catch (e) {
    if (NA_VERCEL) throw new Error(`Supabase indisponível, build cancelado: ${e.message}`)
    avisos.push(`sem Supabase (${e.message}); build só com o original`)
    return { mapa: {}, preco: null }
  }
}

// ---------------------------------------------------------------- arquivos
function copiar() {
  mkdirSync(DIST, { recursive: true })
  for (const n of readdirSync(DIST)) rmSync(path.join(DIST, n), { recursive: true, force: true })
  for (const nome of readdirSync(RAIZ)) {
    if (FORA.has(nome) || nome.startsWith('.env') || nome.startsWith('_')) continue
    cpSync(path.join(RAIZ, nome), path.join(DIST, nome), { recursive: true })
  }
}
function htmls(dir = DIST, lista = []) {
  for (const n of readdirSync(dir)) {
    const p = path.join(dir, n)
    if (statSync(p).isDirectory()) htmls(p, lista)
    else if (n.endsWith('.html')) lista.push(p)
  }
  return lista
}

// ---------------------------------------------------------------- contatos
const digitos = (s) => String(s).replace(/\D/g, '')
function formatarTel(d) {
  return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`
}
function trocasDeContato(mapa) {
  const trocas = []
  const v = (c) => (mapa[`contato:${c}`] ?? '').trim()
  const tel = digitos(v('whatsapp'))
  if (tel && (tel.length === 10 || tel.length === 11) && tel !== '21967021002') {
    trocas.push(['5521967021002', `55${tel}`], ['(21) 96702-1002', formatarTel(tel)])
  } else if (v('whatsapp') && tel !== '21967021002') avisos.push('contato:whatsapp inválido, mantido o original')
  const email = v('email').toLowerCase()
  if (email && email !== CONTATOS.email.padrao) {
    if (/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)) trocas.push([CONTATOS.email.padrao, email])
    else avisos.push('contato:email inválido, mantido o original')
  }
  for (const rede of ['instagram', 'facebook', 'youtube']) {
    const u = v(rede).replace(/^@/, '').replace(/^https?:\/\/[^/]+\//, '').replace(/\/$/, '')
    if (u && u !== CONTATOS[rede].padrao) {
      if (/^[A-Za-z0-9._-]{2,60}$/.test(u)) trocas.push([CONTATOS[rede].padrao, u])
      else avisos.push(`contato:${rede} inválido, mantido o original`)
    }
  }
  const hot = v('hotmart')
  if (hot && hot !== CONTATOS.hotmart.padrao) {
    if (/^https:\/\/[A-Za-z0-9.-]+\.[a-z]{2,}\/[^\s"'<>]*$/.test(hot)) trocas.push([CONTATOS.hotmart.padrao, hot])
    else avisos.push('contato:hotmart inválido, mantido o original')
  }
  return trocas
}

// ---------------------------------------------------------------- principal
const { mapa, preco } = await lerSupabase()
copiar()

// lista de campos (do original, antes de aplicar edições) pro painel
const $orig = cheerio.load(readFileSync(path.join(RAIZ, 'index.html'), 'utf8'))
const ROTULOS = { h1: 'Título', h2: 'Título', h3: 'Subtítulo', h4: 'Subtítulo', li: 'Item', dt: 'Rótulo', dd: 'Texto', strong: 'Destaque' }
const campos = $orig('[data-t]').toArray().map((el) => {
  const k = $orig(el).attr('data-t')
  const tag = el.tagName.toLowerCase()
  const dentroDe = $orig(el).closest('a, button').length ? 'Botão' : null
  const titulo = $orig(el).closest('h1, h2, h3, h4').length ? 'Título' : null
  return {
    k,
    secao: SECOES[k.split('.')[0]] || 'Outros',
    rotulo: dentroDe || titulo || ROTULOS[tag] || ($orig(el).hasClass('eyebrow') ? 'Chamada acima do título' : 'Texto'),
    padrao: limpar(paraTexto($orig, el)),
  }
})
const seoPadrao = {
  titulo: $orig('title').text().trim(),
  descricao: $orig('meta[name="description"]').attr('content')?.trim() || '',
}

// fotos novas: baixa do Storage e grava por cima do arquivo original
for (const f of FOTOS) {
  const src = mapa[`img:${f.arq}`]
  if (!src) continue
  if (!src.startsWith(STORAGE)) { avisos.push(`img:${f.arq} fora do Storage, ignorada`); continue }
  const r = await fetch(src, { signal: AbortSignal.timeout(30000) })
  if (!r.ok) {
    if (NA_VERCEL) throw new Error(`foto ${f.arq} não baixou (${r.status})`)
    avisos.push(`foto ${f.arq} não baixou`); continue
  }
  writeFileSync(path.join(DIST, f.arq), Buffer.from(await r.arrayBuffer()))
}

// textos e SEO na home
{
  const arq = path.join(DIST, 'index.html')
  const $ = cheerio.load(readFileSync(arq, 'utf8'))
  let aplicados = 0
  $('[data-t]').each((_, el) => {
    const v = mapa[`t:${$(el).attr('data-t')}`]
    if (typeof v === 'string' && v.trim()) { $(el).html(paraHtml(v)); aplicados++ }
    $(el).removeAttr('data-t')
  })
  $('t-x').each((_, el) => { $(el).replaceWith($(el).html()) })
  $('[data-img]').removeAttr('data-img')
  const titulo = mapa['seo:titulo']?.trim()
  if (titulo) { $('title').text(titulo); $('meta[property="og:title"]').attr('content', titulo) }
  const desc = mapa['seo:descricao']?.trim()
  if (desc) { $('meta[name="description"]').attr('content', desc); $('meta[property="og:description"]').attr('content', desc) }
  writeFileSync(arq, $.html())
  console.log(`textos editados aplicados: ${aplicados}`)
}

// preço do livro na página de compra (o que o Google lê e o primeiro valor que aparece)
if (preco) {
  const arq = path.join(DIST, 'livro-fisico/index.html')
  const reais = (preco / 100).toFixed(2)
  let h = readFileSync(arq, 'utf8')
  h = h.replace(/"price": "[\d.]+"/, `"price": "${reais}"`)
    .replace(/R\$&nbsp;\d+,\d{2}/g, () => `R$&nbsp;${reais.replace('.', ',')}`)
  writeFileSync(arq, h)
}

// contatos em todas as páginas (menos o painel)
const trocas = trocasDeContato(mapa)
if (trocas.length) {
  for (const arq of htmls().filter((a) => !a.includes(`${path.sep}painel${path.sep}`))) {
    let h = readFileSync(arq, 'utf8')
    for (const [de, para] of trocas) h = h.split(de).join(para)
    writeFileSync(arq, h)
  }
  console.log(`contatos trocados: ${trocas.length}`)
}

// campos do painel
mkdirSync(path.join(DIST, 'painel'), { recursive: true })
writeFileSync(path.join(DIST, 'painel/conteudo.json'), JSON.stringify({
  textos: campos,
  fotos: FOTOS,
  contatos: Object.entries(CONTATOS).map(([k, c]) => ({ k, ...c })),
  seo: [
    { k: 'titulo', rotulo: 'Título da página no Google', padrao: seoPadrao.titulo },
    { k: 'descricao', rotulo: 'Descrição da página no Google', padrao: seoPadrao.descricao },
  ],
}))

if (!existsSync(path.join(DIST, 'index.html'))) throw new Error('dist sem index.html')
for (const a of avisos) console.warn('aviso:', a)
console.log(`build ok: ${campos.length} textos, ${FOTOS.length} fotos, ${Object.keys(mapa).length} edições no banco`)
