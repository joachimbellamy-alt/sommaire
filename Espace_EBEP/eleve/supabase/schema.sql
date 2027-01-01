-- Synchronisation des fiches : une ligne par fiche et par compte.
-- Le contenu de la fiche (cartes, zones, progrès) est dans « contenu ».
-- « supprimee » garde la trace d'une suppression pour la répercuter sur les autres appareils.

create table public.fiches (
    user_id     uuid        not null default auth.uid() references auth.users (id) on delete cascade,
    id          text        not null,
    contenu     jsonb       not null,
    supprimee   boolean     not null default false,
    modifiee_le timestamptz not null default now(),
    primary key (user_id, id)
);

alter table public.fiches enable row level security;

revoke all on public.fiches from anon;
grant select, insert, update on public.fiches to authenticated;

create policy "lire ses fiches" on public.fiches
    for select to authenticated
    using ((select auth.uid()) = user_id);

create policy "ajouter ses fiches" on public.fiches
    for insert to authenticated
    with check ((select auth.uid()) = user_id);

create policy "modifier ses fiches" on public.fiches
    for update to authenticated
    using ((select auth.uid()) = user_id)
    with check ((select auth.uid()) = user_id);

create function public.dater_fiche() returns trigger
language plpgsql
set search_path = ''
as $$
begin
    new.modifiee_le := now();
    return new;
end;
$$;

create trigger dater_fiche
    before insert or update on public.fiches
    for each row execute function public.dater_fiche();
