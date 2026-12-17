-- Visbestand: logboek van alles wat erbij komt of weggaat (aankoop, geboren, sterfte, ...)
-- Draai dit één keer in Supabase > SQL Editor. Nog een keer draaien mag: er gaat niets verloren.
-- Eerst nodig: supabase/bewoners.sql (de tabellen aq_bewoners en aq_tellingen).

create table if not exists aq_vislog (
  id           bigint generated always as identity primary key,
  bewoner_id   bigint,                                  -- bewust geen koppeling: het logboek blijft als een soort weggaat
  naam         text not null,
  soort        text not null,
  verschil     integer not null,                        -- +3 = drie erbij, -1 = één minder
  datum        date not null default aq_today(),
  notitie      text,
  done_by      text default aq_email(),
  done_by_name text default aq_my_name(),
  created_at   timestamptz not null default now(),
  constraint aq_vislog_soort check (
    (soort in ('aankoop', 'geboren') and verschil > 0) or
    (soort in ('sterfte', 'weggegeven', 'verwijderd') and verschil < 0) or
    (soort = 'aangepast' and verschil <> 0) or
    (soort = 'start' and verschil >= 0))
);
create index if not exists aq_vislog_datum on aq_vislog (datum desc, id desc);

alter table aq_vislog enable row level security;
drop policy if exists "lezen" on aq_vislog;
create policy "lezen" on aq_vislog for select to authenticated using (aq_is_member());
drop policy if exists "beheer" on aq_vislog;
create policy "beheer" on aq_vislog for update to authenticated using (aq_is_admin()) with check (aq_is_admin());
revoke all on aq_vislog from anon, authenticated;
grant select on aq_vislog to authenticated;
grant update (soort, notitie) on aq_vislog to authenticated;   -- alleen de reden en notitie, en alleen beheer

-- Elke wijziging in de lijst komt vanzelf in het logboek, ook als een telefoon nog een oude versie van de app heeft
create or replace function aq_vislog_bij() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare
  v_soort text := nullif(current_setting('aq.soort', true), '');
  v_datum date := coalesce(nullif(current_setting('aq.datum', true), '')::date, aq_today());
  v_not   text := nullif(current_setting('aq.notitie', true), '');
begin
  if v_soort = 'stil' then return null; end if;
  if tg_op = 'INSERT' then
    if new.aantal > 0 then
      insert into aq_vislog (bewoner_id, naam, soort, verschil, datum, notitie)
      values (new.id, new.naam, coalesce(v_soort, 'aankoop'), new.aantal, v_datum, v_not);
    end if;
  elsif tg_op = 'UPDATE' then
    if new.naam <> old.naam then update aq_vislog set naam = new.naam where bewoner_id = new.id; end if;
    if new.aantal <> old.aantal then
      insert into aq_vislog (bewoner_id, naam, soort, verschil, datum, notitie)
      values (new.id, new.naam, coalesce(v_soort, 'aangepast'), new.aantal - old.aantal, v_datum, v_not);
    end if;
  elsif old.aantal > 0 then
    insert into aq_vislog (bewoner_id, naam, soort, verschil) values (old.id, old.naam, 'verwijderd', -old.aantal);
  end if;
  return null;
end $$;
drop trigger if exists aq_vislog_bij on aq_bewoners;
create trigger aq_vislog_bij after insert or update or delete on aq_bewoners for each row execute function aq_vislog_bij();

-- Aantal wijzigen mét reden. p_id leeg + p_naam = nieuwe soort.
create or replace function aq_vis_wijzig(p_id bigint, p_naam text, p_soort text, p_verschil integer, p_datum date default null, p_notitie text default null)
returns void language plpgsql security definer set search_path to 'public' as $$
declare b aq_bewoners;
begin
  if not aq_is_member() then raise exception 'Je bent niet ingelogd als gezinslid'; end if;
  if p_soort is null or p_soort not in ('aankoop', 'geboren', 'sterfte', 'weggegeven', 'aangepast') then raise exception 'Onbekende reden'; end if;
  if coalesce(p_verschil, 0) = 0 then raise exception 'Vul een aantal in'; end if;
  if p_datum > aq_today() then raise exception 'De datum ligt in de toekomst'; end if;
  perform set_config('aq.soort', p_soort, true), set_config('aq.datum', coalesce(p_datum::text, ''), true),
          set_config('aq.notitie', coalesce(left(trim(p_notitie), 200), ''), true);
  if p_id is null then
    if coalesce(trim(p_naam), '') = '' then raise exception 'Vul een naam in'; end if;
    if p_verschil < 0 then raise exception 'Een nieuwe soort kan niet minder worden'; end if;
    if exists (select 1 from aq_bewoners where lower(naam) = lower(trim(p_naam))) then raise exception 'Deze soort staat al in de lijst'; end if;
    insert into aq_bewoners (naam, aantal, sort) values (trim(p_naam), p_verschil, (select coalesce(max(sort), 0) + 1 from aq_bewoners));
  else
    select * into b from aq_bewoners where id = p_id for update;
    if not found then raise exception 'Deze soort staat niet meer in de lijst'; end if;
    if b.aantal + p_verschil < 0 then raise exception 'Er zitten er maar % in', b.aantal; end if;
    update aq_bewoners set aantal = aantal + p_verschil where id = p_id;
  end if;
  perform set_config('aq.soort', '', true), set_config('aq.datum', '', true), set_config('aq.notitie', '', true);
end $$;

-- Foutje in het logboek: regel weg en het aantal weer terug (alleen beheer)
create or replace function aq_vis_ongedaan(p_id bigint)
returns void language plpgsql security definer set search_path to 'public' as $$
declare l aq_vislog;
begin
  if not aq_is_admin() then raise exception 'Alleen beheer'; end if;
  select * into l from aq_vislog where id = p_id for update;
  if not found then return; end if;
  if l.soort in ('start', 'verwijderd') then raise exception 'Deze regel kan niet ongedaan gemaakt worden'; end if;
  if exists (select 1 from aq_bewoners where id = l.bewoner_id and aantal - l.verschil < 0) then
    raise exception 'Dat kan niet meer: er zijn er daarna al te veel afgegaan';
  end if;
  perform set_config('aq.soort', 'stil', true);
  update aq_bewoners set aantal = aantal - l.verschil where id = l.bewoner_id;
  perform set_config('aq.soort', '', true);
  delete from aq_vislog where id = p_id;
end $$;

revoke execute on function aq_vis_wijzig(bigint, text, text, integer, date, text) from public, anon;
revoke execute on function aq_vis_ongedaan(bigint) from public, anon;
revoke execute on function aq_vislog_bij() from public, anon, authenticated;
grant execute on function aq_vis_wijzig(bigint, text, text, integer, date, text) to authenticated;
grant execute on function aq_vis_ongedaan(bigint) to authenticated;

-- Beginstand: wat er nu in de lijst staat (van daarvóór is niets bekend)
insert into aq_vislog (bewoner_id, naam, soort, verschil, done_by, done_by_name)
select b.id, b.naam, 'start', b.aantal, null, null from aq_bewoners b
where b.aantal > 0 and not exists (select 1 from aq_vislog l where l.bewoner_id = b.id);

notify pgrst, 'reload schema';
