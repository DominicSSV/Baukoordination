-- =============================================================================
-- Baukoordination – Daten 50: Terminplan Heizungsersatz Niederhasli
--
-- Übernimmt den Balkenplan "Terminplan Heizungsersatz — Gewerbestrasse 14,
-- 8155 Niederhasli" (Stand 09.11.2026) in die App:
--
--   * Zeitachse wie im Plan: 09.11.2026 bis 11.12.2026 (KW 46 bis KW 50)
--   * alle 14 Arbeitspakete mit ihren Original-Daten
--   * gegliedert nach der Spalte [Verantwortlich] – so ordnet die App den
--     Plan, und so sieht man auf der Baustelle sofort, wer wann dran ist
--   * die Farben aus der Legende: Heizung rot, Elektro gelb, Baumeister
--     braun, Gebäudeautomation violett, Inbetriebnahme blau, Puffer orange
--   * die fünf Meilensteine als eintägige schwarze Balken – einen eigenen
--     Meilenstein-Typ kennt der Terminplan nicht
--
-- Was im Plan über zwei oder drei Wochen in mehreren Stücken gezeichnet ist
-- (Hydraulik, Elektro), steht hier als EIN Arbeitspaket von Anfang bis Ende.
-- Die Lücken im Bild sind die Wochenenden; die zeichnet die App selbst grau.
--
-- Zuständig ist überall Dominic Maag – je Zeile in der App änderbar. Die
-- Namen aus der Spalte [Verantwortlich] stehen als Gewerk daneben, damit
-- nichts verlorengeht, bevor die Zuordnung von Hand gemacht ist.
--
-- Im Supabase SQL-Editor ausführen.
-- Voraussetzung: 0006 und 0008 sind eingespielt (schedule_tasks + owner).
-- =============================================================================

do $$
declare
  -- Auf true setzen, wenn ein bereits bestehender Terminplan dieses Projekts
  -- ersetzt werden soll. Standard false: Das Skript rührt nichts an, was
  -- jemand von Hand erfasst hat, und sagt stattdessen Bescheid.
  v_ersetzen boolean := false;

  v_projekt  uuid;
  v_owner    text;
  v_treffer  int;
  v_liste    text;
  v_bestand  int;
begin
  -- --- Projekt suchen -------------------------------------------------------
  --
  -- SPERRE: Es muss genau eines passen. Eine frühere Fassung eines solchen
  -- Skripts nahm mit "order by created_at limit 1" einfach das älteste
  -- Ergebnis – und genau so ist bei Tägerwilen der Terminplan des falschen
  -- Projekts gelöscht worden. In Niederhasli gibt es mehr als ein Projekt
  -- (Abrechnungsmodell), deshalb genügt der Ortsname hier nicht.
  select count(*), string_agg(name, ' | ' order by name)
    into v_treffer, v_liste
    from public.projects
   where (
           name ilike '%niederhasli%'
           and (
                 name ilike '%wärmepump%' or name ilike '%waermepump%'
              or name ilike '%pilot%'     or name ilike '%heizung%'
           )
         )
      or ort ilike '%gewerbestrasse 14%';

  if v_treffer > 1 then
    select string_agg(name || ' (' || coalesce(ort, 'ohne Ort') || ')', ' | ' order by name)
      into v_liste
      from public.projects
     where name ilike '%niederhasli%' or ort ilike '%niederhasli%';

    raise exception
      'Abbruch: % Projekte passen. Es wurde nichts geändert. Projekte in Niederhasli: %. Bitte den genauen Namen in dieses Skript eintragen.',
      v_treffer, v_liste;
  end if;

  select id into v_projekt
    from public.projects
   where (
           name ilike '%niederhasli%'
           and (
                 name ilike '%wärmepump%' or name ilike '%waermepump%'
              or name ilike '%pilot%'     or name ilike '%heizung%'
           )
         )
      or ort ilike '%gewerbestrasse 14%';

  if v_projekt is null then
    insert into public.projects (name, ort)
    values ('Niederhasli – Pilot Wärmepumpe', 'Gewerbestrasse 14, 8155 Niederhasli')
    returning id into v_projekt;
    raise notice 'Projekt „Niederhasli – Pilot Wärmepumpe" neu angelegt.';
  else
    raise notice 'Bestehendes Projekt verwendet: %', v_projekt;
  end if;

  -- --- Bestehenden Terminplan schützen --------------------------------------
  select count(*) into v_bestand
    from public.schedule_tasks where project_id = v_projekt;

  if v_bestand > 0 and not v_ersetzen then
    raise exception
      'Abbruch: Im Terminplan dieses Projekts stehen bereits % Arbeiten. Es wurde nichts geändert. Sollen sie ersetzt werden, oben v_ersetzen auf true setzen und erneut ausführen.',
      v_bestand;
  end if;

  delete from public.schedule_tasks where project_id = v_projekt;

  -- --- Zuständiger -----------------------------------------------------------
  -- Fehlt der Eintrag, bleibt die Spalte leer und der Plan funktioniert
  -- trotzdem – nur ohne Gesicht auf der linken Seite.
  select 'admin:' || user_id into v_owner
    from public.admins
   where lower(email) = 'dominic.maag@swiss-sv.ch'
   limit 1;

  -- --- Zeitachse wie im Plan: KW 46 bis KW 50 --------------------------------
  update public.projects
     set schedule_start = date '2026-11-09',
         schedule_end   = date '2026-12-11'
   where id = v_projekt;

  -- --- Die Arbeitspakete ------------------------------------------------------
  insert into public.schedule_tasks
    (project_id, responsible, owner, label, start_date, end_date, color, order_index)
  values
    -- KW 46 – Baustart
    (v_projekt, 'BFS · F. Sadrija', v_owner, 'Baustelleninstallation / Start BFS 07.30 Uhr',
     date '2026-11-11', date '2026-11-11', '#2B2B2B', 10),

    (v_projekt, 'BFS', v_owner, 'Kernbohrungen UG zuerst, dann nach hinten (07.30–12.00)',
     date '2026-11-11', date '2026-11-11', '#9E7D56', 20),

    -- Läuft im Plan über drei Wochenabschnitte; die Lücken sind die Wochenenden.
    (v_projekt, 'BFS', v_owner, 'Hydraulik Heizraum, Puffer, Armaturen',
     date '2026-11-11', date '2026-11-27', '#D64545', 30),

    (v_projekt, 'Elektriker', v_owner, 'Elektroinstallation (parallel)',
     date '2026-11-11', date '2026-11-27', '#F2C201', 40),

    (v_projekt, 'Philippe', v_owner, 'Loxone-Hardware Anlieferung vor Ort (bis 11.11.)',
     date '2026-11-11', date '2026-11-11', '#2B2B2B', 50),

    (v_projekt, 'BFS / Philippe', v_owner, 'Test Thermostat-Austausch',
     date '2026-11-11', date '2026-11-13', '#8E6FC8', 60),

    -- KW 47
    (v_projekt, 'BFS / Philippe', v_owner, 'Thermostat-Austausch Mietflächen (fixiert)',
     date '2026-11-16', date '2026-11-16', '#2B2B2B', 70),

    (v_projekt, 'Philippe / Stive', v_owner, 'Repeater-Platzierung koordinieren',
     date '2026-11-16', date '2026-11-20', '#8E6FC8', 80),

    (v_projekt, 'Chrigu / BFS', v_owner, 'Montage Wärmepumpen (Chrigu koordiniert)',
     date '2026-11-16', date '2026-11-20', '#D64545', 90),

    -- KW 48 – Abschluss der Installation
    (v_projekt, 'alle', v_owner, 'Abschluss Installationsarbeiten (Ziel: 3 Wochen)',
     date '2026-11-27', date '2026-11-27', '#2B2B2B', 100),

    -- KW 49 – Reserve
    (v_projekt, 'alle', v_owner, 'PUFFER',
     date '2026-11-30', date '2026-12-02', '#E26C0C', 110),

    -- KW 49/50 – Inbetriebnahme
    (v_projekt, 'JECO / BFS / SSV', v_owner, '1. Inbetriebnahme & Tests (evtl. Support DE-Installateur)',
     date '2026-12-03', date '2026-12-03', '#2B2B2B', 120),

    (v_projekt, 'JECO', v_owner, 'Einregulierung, hydraulischer Abgleich',
     date '2026-12-03', date '2026-12-09', '#3E7EBB', 130),

    (v_projekt, 'Philippe / IT', v_owner, 'Loxone-Konfiguration, App, Instruktion',
     date '2026-12-03', date '2026-12-11', '#8E6FC8', 140);

  raise notice 'Terminplan mit 14 Arbeiten aufgebaut (09.11.2026 bis 11.12.2026).';
end $$;

-- Kontrolle: Was steht jetzt im Plan?
--   select t.responsible, t.label, t.start_date, t.end_date, t.color
--     from public.schedule_tasks t
--     join public.projects p on p.id = t.project_id
--    where p.name ilike '%niederhasli%'
--      and p.name not ilike '%abrechnung%'
--    order by t.order_index;
