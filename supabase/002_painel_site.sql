-- Painel de edição do site (045, 2026-12-11). Idempotente.
-- O Lindembergue edita textos, fotos e contatos; o build da Vercel lê esta tabela e gera o
-- site estático. O botão Publicar chama publicar(), que dispara o deploy hook guardado em
-- privado (fora do alcance do navegador).

create extension if not exists pg_net;

-- ---------------------------------------------------------------- conteúdo editado
-- chave: "t:<secao.N>" texto | "img:<arquivo>" foto | "contato:<campo>" | "seo:<campo>"
-- Só guarda o que mudou: sem linha, vale o original do código.
create table if not exists public.conteudo (
  chave         text primary key check (chave ~ '^(t|img|contato|seo):[A-Za-z0-9._/-]{1,80}$'),
  valor         text not null check (length(valor) <= 5000),
  atualizado_em timestamptz not null default now()
);
alter table public.conteudo enable row level security;
revoke all on public.conteudo from anon, authenticated;
grant all on public.conteudo to service_role;
grant select (chave, valor) on public.conteudo to anon;
grant select, insert, update, delete on public.conteudo to authenticated;

drop policy if exists conteudo_leitura on public.conteudo;
create policy conteudo_leitura on public.conteudo for select to anon using (true);
drop policy if exists conteudo_admin_le on public.conteudo;
create policy conteudo_admin_le on public.conteudo for select to authenticated using (public.is_admin());
drop policy if exists conteudo_admin_insere on public.conteudo;
create policy conteudo_admin_insere on public.conteudo for insert to authenticated with check (public.is_admin());
drop policy if exists conteudo_admin_muda on public.conteudo;
create policy conteudo_admin_muda on public.conteudo for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists conteudo_admin_apaga on public.conteudo;
create policy conteudo_admin_apaga on public.conteudo for delete to authenticated using (public.is_admin());

-- ---------------------------------------------------------------- fotos (Storage)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('midia', 'midia', true, 5242880, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do update set public = true, file_size_limit = 5242880, allowed_mime_types = array['image/webp', 'image/jpeg', 'image/png'];

drop policy if exists midia_admin_insere on storage.objects;
create policy midia_admin_insere on storage.objects for insert to authenticated with check (bucket_id = 'midia' and public.is_admin());
drop policy if exists midia_admin_muda on storage.objects;
create policy midia_admin_muda on storage.objects for update to authenticated using (bucket_id = 'midia' and public.is_admin());
drop policy if exists midia_admin_apaga on storage.objects;
create policy midia_admin_apaga on storage.objects for delete to authenticated using (bucket_id = 'midia' and public.is_admin());

-- ---------------------------------------------------------------- publicação
create table if not exists public.privado (
  chave text primary key,
  valor text not null
);
alter table public.privado enable row level security;
revoke all on public.privado from anon, authenticated;
grant all on public.privado to service_role;

create table if not exists public.publicacoes (
  id      bigint generated always as identity primary key,
  em      timestamptz not null default now(),
  por     uuid,
  ok      bool not null,
  detalhe text
);
alter table public.publicacoes enable row level security;
revoke all on public.publicacoes from anon, authenticated;
grant all on public.publicacoes to service_role;
grant select on public.publicacoes to authenticated;
drop policy if exists publicacoes_admin_le on public.publicacoes;
create policy publicacoes_admin_le on public.publicacoes for select to authenticated using (public.is_admin());

create or replace function public.publicar() returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  gancho text;
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'mensagem', 'Sem permissão para publicar.');
  end if;
  if exists (select 1 from public.publicacoes where ok and em > now() - interval '60 seconds') then
    return jsonb_build_object('ok', false, 'mensagem', 'O site já está sendo atualizado. Espere um minuto antes de publicar de novo.');
  end if;
  select valor into gancho from public.privado where chave = 'vercel_deploy_hook';
  if gancho is null then
    insert into public.publicacoes (por, ok, detalhe) values (auth.uid(), false, 'deploy hook não configurado');
    return jsonb_build_object('ok', false, 'mensagem', 'Publicação não configurada. Fale com o Felipe.');
  end if;
  perform net.http_post(url := gancho, body := '{}'::jsonb);
  insert into public.publicacoes (por, ok, detalhe) values (auth.uid(), true, 'deploy pedido à Vercel');
  return jsonb_build_object('ok', true, 'mensagem', 'Pronto! Em cerca de 1 minuto o site estará atualizado.');
end;
$$;
revoke execute on function public.publicar() from public, anon;
grant execute on function public.publicar() to authenticated;
