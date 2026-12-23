-- =============================================================================
-- Baukoordination – Migration 51: Passwörter und Zugänge
--
-- Ein neues Register im Projekt, ganz hinten nach der Zeiterfassung. Darin
-- stehen die Zugänge zu den Anlagen: Loxone-Miniserver, Wechselrichter-Portal,
-- Router, Zählerfernauslesung. Also das, was heute in einer WhatsApp-Nachricht
-- steht und drei Monate später niemand mehr findet.
--
-- WER ES SIEHT:
--
--   * wir alle – die Swiss Sustainable Ventures AG
--   * einzelne Personen, die wir je Projekt freigeben (Philippe)
--
-- Alle anderen sehen das Register gar nicht. Nicht ausgegraut, nicht "kein
-- Zugriff" – es ist für sie nicht da. Ein Register, das beim Anklicken sagt
-- "dafür fehlt dir die Berechtigung", verrät immerhin, dass es Passwörter
-- gibt und wer sie hat.
--
-- DIE PASSWÖRTER STEHEN LESBAR IN DER DATENBANK. Das ist Absicht: Ein Zugang,
-- den niemand mehr lesen kann, ist kein Zugang, sondern ein verlorener
-- Schlüssel. Was daraus folgt:
--
--   * Die Datenbank-Regeln unten sind die einzige Schranke – sie sind eng.
--   * Diese Tabelle gehört NICHT in die tägliche Sicherung. Die landet in
--     einem geteilten Dokumentenordner; Anlagenpasswörter haben dort nichts
--     verloren. Das Sicherungsskript lässt sie deshalb bewusst aus.
--   * Wer ausscheidet, verliert mit der Freigabe den Zugriff – aber nicht das
--     Wissen. Passwörter von Anlagen gehören nach einem Wechsel geändert.
--
-- Im Supabase SQL-Editor ausführen. Mehrfaches Ausführen ist unschädlich.
-- Setzt Migration 0001 voraus.
-- =============================================================================

-- 1) Wer darf -----------------------------------------------------------------
alter table public.project_access
  add column if not exists zugaenge boolean not null default false;

comment on column public.project_access.zugaenge is
  'true = diese Person sieht im Projekt das Register "Passwörter & Zugänge". '
  'Standard false: Das Register ist für alle anderen nicht vorhanden.';

-- 2) Die Einträge ---------------------------------------------------------------
create table if not exists public.project_zugaenge (
  id         uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  -- Wofür der Zugang ist: "Loxone Miniserver", "WR-Portal Fronius", "Router".
  titel      text not null,
  benutzer   text,
  passwort   text,
  -- Adresse, IP oder Portal-Link. Getrennt vom Titel, damit man ihn anklicken
  -- kann, ohne ihn aus einem Satz herauszulesen.
  adresse    text,
  notiz      text,
  created_at timestamptz not null default now(),
  created_by text,
  -- Wer ihn angelegt hat. Nötig für die Regel "ändern darf, wer ihn
  -- eingetragen hat" – ein Lieferant soll nicht unsere Einträge überschreiben.
  created_by_supplier_id uuid references public.suppliers (id) on delete set null,
  edited_at  timestamptz
);

comment on table public.project_zugaenge is
  'Zugänge zu den Anlagen eines Projekts. Passwörter stehen lesbar darin – '
  'die Sichtbarkeit regeln die Policies, und die Sicherung lässt die Tabelle '
  'bewusst aus.';

create index if not exists project_zugaenge_projekt_idx
  on public.project_zugaenge (project_id, titel);

-- 3) Zugriff ---------------------------------------------------------------------
alter table public.project_zugaenge enable row level security;

/**
 * Lesen: wir alle, und freigegebene Personen.
 *
 * Bewusst ohne "Lieferant mit Projektzugriff" – der Zugriff auf ein Projekt
 * ist etwas anderes als der Zugriff auf seine Passwörter.
 */
drop policy if exists project_zugaenge_select on public.project_zugaenge;
create policy project_zugaenge_select on public.project_zugaenge
  for select
  using (
    exists (select 1 from public.admins a where a.user_id = auth.uid())
    or exists (
      select 1 from public.project_access pa
      where pa.project_id = project_zugaenge.project_id
        and pa.supplier_id = public.current_supplier_id()
        and pa.zugaenge = true
    )
  );

-- Schreiben läuft über den Dienstschlüssel; dort prüft die App die Freigabe
-- vorher. Diese Regeln sind der zweite Riegel, falls jemand mit einem
-- Lieferanten-Schlüssel direkt an die Datenbank ginge.
drop policy if exists project_zugaenge_insert on public.project_zugaenge;
create policy project_zugaenge_insert on public.project_zugaenge
  for insert
  with check (
    exists (
      select 1 from public.project_access pa
      where pa.project_id = project_zugaenge.project_id
        and pa.supplier_id = public.current_supplier_id()
        and pa.zugaenge = true
    )
  );

drop policy if exists project_zugaenge_update on public.project_zugaenge;
create policy project_zugaenge_update on public.project_zugaenge
  for update
  using (created_by_supplier_id = public.current_supplier_id())
  with check (created_by_supplier_id = public.current_supplier_id());

drop policy if exists project_zugaenge_delete on public.project_zugaenge;
create policy project_zugaenge_delete on public.project_zugaenge
  for delete
  using (created_by_supplier_id = public.current_supplier_id());

-- 4) Philippe freigeben ----------------------------------------------------------
--
-- So abgemacht: Zugang hat Philippe – aber nur bei den Projekten, denen er
-- ohnehin zugeteilt ist. Wird er später einem weiteren Projekt zugeteilt,
-- muss die Freigabe dort von Hand gesetzt werden; sie hängt bewusst nicht
-- automatisch am Projektzugriff.
do $$
declare
  v_id      uuid;
  v_treffer int;
  v_namen   text;
  v_anzahl  int;
begin
  select count(*), string_agg(coalesce(name, firma, '?'), ' | ')
    into v_treffer, v_namen
    from public.suppliers
   where name ilike '%philippe%';

  if v_treffer = 0 then
    raise notice 'Kein Lieferant mit "Philippe" im Namen gefunden – Freigabe bitte in der App setzen.';
    return;
  end if;

  if v_treffer > 1 then
    raise notice 'Mehrere passen auf "Philippe" (%) – Freigabe bitte in der App setzen.', v_namen;
    return;
  end if;

  select id into v_id from public.suppliers where name ilike '%philippe%';

  update public.project_access
     set zugaenge = true
   where supplier_id = v_id;

  get diagnostics v_anzahl = row_count;
  raise notice 'Philippe für % Projekt(e) freigegeben.', v_anzahl;
end $$;

-- Kontrolle: Wer sieht die Zugänge welches Projekts?
--   select p.name as projekt, s.name, s.firma
--     from public.project_access pa
--     join public.projects  p on p.id = pa.project_id
--     join public.suppliers s on s.id = pa.supplier_id
--    where pa.zugaenge
--    order by p.name, s.name;
