-- Goworia: Speicher für Lernstand, Wörter und Fehler, dazu ein Tageszähler.
-- In Supabase unter "SQL Editor" einfügen und auf "Run" tippen.

create table if not exists public.goworia (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.goworia enable row level security;

-- Jede Person sieht und ändert nur ihre eigene Zeile.
drop policy if exists "eigene Daten lesen" on public.goworia;
drop policy if exists "eigene Daten anlegen" on public.goworia;
drop policy if exists "eigene Daten ändern" on public.goworia;
create policy "eigene Daten lesen" on public.goworia
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "eigene Daten anlegen" on public.goworia
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "eigene Daten ändern" on public.goworia
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke all on public.goworia from anon;
grant select, insert, update on public.goworia to authenticated;

-- Zählt die Anfragen an die KI pro Tag. Nur die Funktion darunter kommt an diese Tabelle.
create table if not exists public.goworia_zaehler (
  user_id uuid not null references auth.users (id) on delete cascade,
  tag date not null default current_date,
  n integer not null default 0,
  primary key (user_id, tag)
);
alter table public.goworia_zaehler enable row level security;
revoke all on public.goworia_zaehler from anon, authenticated;

create or replace function public.goworia_zaehlen()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  stand integer;
begin
  if auth.uid() is null then
    raise exception 'nicht angemeldet';
  end if;
  insert into public.goworia_zaehler as z (user_id, tag, n)
  values (auth.uid(), current_date, 1)
  on conflict (user_id, tag) do update set n = z.n + 1
  returning z.n into stand;
  return stand;
end;
$$;
revoke all on function public.goworia_zaehlen() from public, anon;
grant execute on function public.goworia_zaehlen() to authenticated;

-- "Konto löschen": jede Person kann nur ihr eigenes Konto löschen, die Zeilen oben gehen automatisch mit.
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'nicht angemeldet';
  end if;
  delete from auth.users where id = auth.uid();
end;
$$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
