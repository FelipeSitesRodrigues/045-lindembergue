-- Loja do livro físico "Gestão de Excelência" (045, 2026-12-11)
-- Rodado pela API de gerenciamento do Supabase. Idempotente.

-- ---------------------------------------------------------------
-- Configuração da venda (uma linha só): preço, frete e liga/desliga
-- ---------------------------------------------------------------
create table if not exists public.config (
  id             int primary key default 1 check (id = 1),
  preco_centavos int  not null check (preco_centavos between 100 and 100000000),
  frete_centavos int  not null default 0 check (frete_centavos between 0 and 10000000),
  venda_ativa    bool not null default true,
  atualizado_em  timestamptz not null default now()
);
insert into public.config (id, preco_centavos, frete_centavos)
values (1, 6452, 0)
on conflict (id) do nothing;

-- ---------------------------------------------------------------
-- Pedidos
-- ---------------------------------------------------------------
create table if not exists public.pedidos (
  numero          bigint generated always as identity (start with 1001) primary key,
  token           uuid not null unique default gen_random_uuid(),
  criado_em       timestamptz not null default now(),

  status          text not null default 'aguardando'
                  check (status in ('aguardando','em_analise','pago','recusado','cancelado','expirado','estornado')),
  envio           text not null default 'a_enviar' check (envio in ('a_enviar','enviado')),
  codigo_rastreio text,
  anotacoes       text,
  pago_em         timestamptz,
  enviado_em      timestamptz,

  -- comprador
  nome       text not null,
  email      text not null,
  cpf        text not null,
  telefone   text not null,
  -- endereço de entrega
  cep         text not null,
  logradouro  text not null,
  numero_end  text not null,
  complemento text,
  bairro      text not null,
  cidade      text not null,
  uf          text not null,

  -- item
  idioma         text not null check (idioma in ('pt','en','es')),
  quantidade     int  not null check (quantidade between 1 and 10),
  preco_centavos int  not null,
  frete_centavos int  not null,
  total_centavos int  not null,

  -- pagamento (Mercado Pago, API de Ordens)
  forma        text check (forma in ('pix','cartao')),
  mp_ordem_id  text unique,
  mp_status    text,
  mp_detalhe   text,
  tentativas   int not null default 0,
  pix_copia_cola text,
  pix_qr         text,
  pix_expira     timestamptz
);
create index if not exists pedidos_criado_em on public.pedidos (criado_em desc);

-- ---------------------------------------------------------------
-- Quem entra no painel
-- ---------------------------------------------------------------
create table if not exists public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- ---------------------------------------------------------------
-- Permissões: começa do zero e concede só o necessário
-- (projeto novo dá grant amplo ao anon e nenhum ao service_role)
-- ---------------------------------------------------------------
alter table public.config  enable row level security;
alter table public.pedidos enable row level security;
alter table public.admins  enable row level security;

revoke all on public.config, public.pedidos, public.admins from anon, authenticated;
grant all on public.config, public.pedidos, public.admins to service_role;
grant usage, select on all sequences in schema public to service_role;

-- anon lê só a config (preço e frete são públicos). É também o que a
-- tarefa manter-supabase lê a cada 3 dias pra o banco não pausar.
grant select (id, preco_centavos, frete_centavos, venda_ativa) on public.config to anon;
drop policy if exists config_leitura_publica on public.config;
create policy config_leitura_publica on public.config for select to anon using (true);

-- painel (usuário autenticado que está em admins)
grant select (id, preco_centavos, frete_centavos, venda_ativa, atualizado_em) on public.config to authenticated;
grant update (preco_centavos, frete_centavos, venda_ativa, atualizado_em) on public.config to authenticated;
drop policy if exists config_admin_le on public.config;
create policy config_admin_le on public.config for select to authenticated using (public.is_admin());
drop policy if exists config_admin_muda on public.config;
create policy config_admin_muda on public.config for update to authenticated using (public.is_admin()) with check (public.is_admin());

grant select on public.pedidos to authenticated;
grant update (envio, codigo_rastreio, anotacoes, enviado_em) on public.pedidos to authenticated;
drop policy if exists pedidos_admin_le on public.pedidos;
create policy pedidos_admin_le on public.pedidos for select to authenticated using (public.is_admin());
drop policy if exists pedidos_admin_muda on public.pedidos;
create policy pedidos_admin_muda on public.pedidos for update to authenticated using (public.is_admin()) with check (public.is_admin());
