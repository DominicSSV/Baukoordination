import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { SignJWT } from 'jose';
import { createClient } from '@supabase/supabase-js';
import { normalizeSupabaseUrl } from '@/lib/env';

export const dynamic = 'force-dynamic';

/**
 * Diagnose der Einrichtung. Muss ohne Anmeldung erreichbar sein, weil sie genau dann
 * gebraucht wird, wenn die Anmeldung noch nicht funktioniert.
 *
 * Gibt bewusst keine Schlüssel aus – nur ob sie vorhanden sind, wie lang sie sind und
 * ob sie plausibel aussehen. Die Projekt-URL ist ohnehin öffentlich, sie steckt auch
 * im Browser-Bundle.
 */
function describeKey(raw: string | undefined) {
  const value = raw?.trim() ?? '';
  if (!value) return { vorhanden: false as const };

  return {
    vorhanden: true as const,
    laenge: value.length,
    // Ein Supabase-Schlüssel im JWT-Format hat genau zwei Punkte.
    sieht_aus_wie: value.split('.').length === 3 ? 'JWT (eyJ…)' : 'einfacher Text',
    beginnt_mit: `${value.slice(0, 6)}…`,
    hat_leerzeichen_am_rand: raw !== value,
  };
}

export async function GET() {
  const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const url = rawUrl ? normalizeSupabaseUrl(rawUrl) : '';

  const urlBefund: Record<string, unknown> = {
    wert: url || '(nicht gesetzt)',
    unveraendert_uebernommen: rawUrl === url,
  };

  if (url) {
    const erwartet = /^https:\/\/[a-z0-9-]+\.supabase\.(co|in)$/.test(url);
    urlBefund.form_ok = erwartet;
    if (!erwartet) {
      urlBefund.hinweis =
        'Erwartet wird genau "https://<projekt-id>.supabase.co" – ohne Pfad, ohne ' +
        'Schrägstrich am Ende. Zu finden im Supabase-Dashboard unter ' +
        'Project Settings > Data API > Project URL.';
    }
  }

  const report: Record<string, unknown> = {
    projekt_url: urlBefund,
    anon_key: describeKey(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
    service_role_key: describeKey(process.env.SUPABASE_SERVICE_ROLE_KEY),
    jwt_secret: describeKey(process.env.SUPABASE_JWT_SECRET),
    mailversand: {
      schluessel: process.env.RESEND_API_KEY
        ? {
            vorhanden: true,
            beginnt_mit_re: process.env.RESEND_API_KEY.trim().startsWith('re_'),
            laenge: process.env.RESEND_API_KEY.trim().length,
          }
        : { vorhanden: false },
      // Steht zuoberst: Ist die Notbremse gezogen, ist alles andere gleichgültig.
      notbremse_mail_aus: process.env.MAIL_AUS === 'true',
      absender: process.env.MAIL_FROM || 'Baukoordination <onboarding@resend.dev> (Standard)',
      antwort_an: process.env.MAIL_REPLY_TO || '(keine)',
      // false heisst nicht mehr "gar keine": Einzelne Lieferanten lassen sich
      // seit Migration 0027 in den Kontakten freischalten – siehe unten.
      an_alle_lieferanten: process.env.MAIL_AN_LIEFERANTEN === 'true',
      // Ohne Ausnahme: Jede Nachricht aus der App trägt die
      // Dringlichkeits-Kopfzeilen (Outlook zeigt das rote Ausrufezeichen).
      immer_dringend: true,
      meldet_bei:
        'neue Aufgabe, Kommentar zu einer Aufgabe, Aufgabe abgehakt oder ' +
        'übergeben, Dokument/Offerte hochgeladen, Terminplan: neue Arbeit, ' +
        'Termin/Bezeichnung geändert, Arbeit entfernt, Zuständigkeit übergeben, ' +
        'Terminvorschlag gemacht, Vorschlag übernommen oder abgelehnt',
      meldet_nicht_bei: 'Farbe und Reihenfolge im Terminplan',
      verteiler: {
        aufgaben:
          'nur die zugewiesenen Personen (nicht deren Firmenkollegen) und wir',
        terminvorschlag: 'nur wir – entschieden wird er ohnehin bei uns',
        vorschlag_abgelehnt: 'nur der Fragende und wir',
        terminplan_geaendert: 'alle am Projekt – auch ein übernommener Vorschlag',
        wir:
          'nur die dem Projekt zugeteilten. Ist niemand zugeteilt, bekommt '
          + 'auch niemand Post – und die Glocke bleibt leer. Sehen kann jeder '
          + 'von uns weiterhin alles.',
        fristerinnerungen:
          'nur die zugewiesenen Personen – ist die Aufgabe uns zugewiesen, '
          + 'also uns; einem Lieferanten zugewiesen, nur ihm',
      },
      zeitpunkt: {
        wir: 'sofort',
        lieferanten:
          'gesammelt am Morgen um halb acht, nur Montag bis Freitag '
          + '(Migration 0037). Fristerinnerung und Mahnung gehen einzeln, '
          + 'ebenfalls nur werktags; die Einladung geht sofort, auch am Wochenende',
        wochenende:
          'Samstag und Sonntag geht keine Post an die Lieferanten. Der Freitag '
          + 'erinnert dafür an alles, was bis Dienstag fällig ist.',
      },
      interne_domain: process.env.MAIL_INTERNE_DOMAIN || 'swiss-sv.ch',
      pruueflauf: {
        pfad: '/api/cron/overdue',
        zeitplan: '30 5 * * * (UTC) = 07:30 Sommerzeit, 06:30 Winterzeit',
        // Ist ein Secret gesetzt, laesst sich der Lauf nicht einfach im
        // Browser aufrufen - dann braucht es den Bearer-Token. Das zu wissen
        // spart die Suche nach einem Fehler, der keiner ist.
        secret_gesetzt: Boolean(process.env.CRON_SECRET),
        hinweis: process.env.CRON_SECRET
          ? 'Von Hand nur mit Authorization: Bearer <CRON_SECRET> aufrufbar.'
          : 'Kein CRON_SECRET gesetzt - der Lauf laesst sich im Browser aufrufen.',
      },
      hinweis: process.env.RESEND_API_KEY
        ? undefined
        : 'RESEND_API_KEY fehlt – es wird nichts verschickt. In Vercel eintragen ' +
          'und danach neu bereitstellen.',
    },
  };

  // Echter Verbindungstest: liest die Anzahl freigeschalteter Admins. Schlägt das fehl,
  // stimmt entweder die URL, der Schlüssel oder das Datenbank-Skript nicht.
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (url && serviceKey) {
    try {
      const db = createClient(url, serviceKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const { count, error } = await db
        .from('admins')
        .select('user_id', { count: 'exact', head: true });

      report.datenbank = error
        ? { ok: false, fehler: error.message }
        : { ok: true, freigeschaltete_admins: count ?? 0 };

      // Welche Ausbaustufe der Datenbank steht? Das entscheidet darüber, ob sich
      // Aufgaben einzelnen Personen zuweisen lassen und ob Lieferanten eigene
      // Aufgaben anlegen dürfen.
      const profil = await db.from('admins').select('funktion').limit(1);
      const seed = await db.from('admin_seed').select('email').limit(1);
      const view = await db.from('admin_public').select('user_id').limit(1);

      const plan = await db.from('schedule_tasks').select('id').limit(1);
      const planZeitraum = await db.from('projects').select('schedule_start').limit(1);
      report.migration_0006 = {
        terminplan: !plan.error && !planZeitraum.error,
        hinweis:
          plan.error || planZeitraum.error
            ? 'Migration 0006 fehlt. Der Terminplan lässt sich ohne sie nicht speichern.'
            : undefined,
      };

      const offerten = await db.from('files').select('offer_folder').limit(1);
      const protokollVertraulich = await db
        .from('activity')
        .select('supplier_id')
        .limit(1);
      report.migration_0012 = {
        offerten_ordner: !offerten.error,
        protokoll_vertraulich: !protokollVertraulich.error,
        hinweis:
          offerten.error || protokollVertraulich.error
            ? 'Migration 0012 fehlt. Ohne sie lassen sich keine Offerten einreichen.'
            : undefined,
      };

      const firmenregel = await db.rpc('darf_offerte_sehen', { p_uploader: null });
      report.migration_0013 = {
        offerten_je_firma: !firmenregel.error,
        hinweis: firmenregel.error
          ? 'Migration 0013 fehlt. Ohne sie sieht jede Ansprechperson nur die eigenen ' +
            'Offerten, nicht die ihrer Firma – und der Ordner "Auftragsbestätigung" wird abgewiesen.'
          : undefined,
      };

      const mehrfach = await db.from('todos').select('assignees').limit(1);
      report.migration_0014 = {
        mehrere_zustaendige: !mehrfach.error,
        hinweis: mehrfach.error
          ? 'Migration 0014 fehlt. Aufgaben lassen sich nur einer Person zuweisen, ' +
            'und Lieferanten sehen weiterhin alle Aufgaben des Projekts.'
          : undefined,
      };

      const vertraulich = await db.from('todos').select('vertraulich').limit(1);
      const protokollFirmen = await db.from('activity').select('supplier_ids').limit(1);
      report.migration_0015 = {
        vertrauliche_aufgaben: !vertraulich.error,
        protokoll_je_firma: !protokollFirmen.error,
        hinweis:
          vertraulich.error || protokollFirmen.error
            ? 'Migration 0015 fehlt. Aufgaben lassen sich nicht als vertraulich kennzeichnen.'
            : undefined,
      };

      const notizen = await db.from('file_comments').select('id').limit(1);
      report.migration_0016 = {
        offerten_kommentare: !notizen.error,
        hinweis: notizen.error
          ? 'Migration 0016 fehlt. Offerten lassen sich nicht kommentieren.'
          : undefined,
      };

      const korb = await db.from('todos').select('deleted_at').limit(1);
      const betrag = await db.from('files').select('offer_amount').limit(1);
      report.migration_0017 = {
        papierkorb: !korb.error,
        offerten_betraege: !betrag.error,
        hinweis:
          korb.error || betrag.error
            ? 'Migration 0017 fehlt. Gelöschtes ist sofort endgültig weg und ' +
              'Offerten haben weder Betrag noch Stand.'
            : undefined,
      };

      // Alles ab 0018 – ohne diese Prüfungen sah eine unvollständige
      // Datenbank in der Übersicht gesund aus.
      const speicherzahl = await db.rpc('speicher_pro_bucket');
      report.migration_0018 = {
        speicherzahlen_von_supabase: !speicherzahl.error,
        hinweis: speicherzahl.error
          ? 'Migration 0018 fehlt. Die Speicheranzeige zählt selbst, statt Supabase zu fragen.'
          : undefined,
      };

      const ordner = await db.from('document_folders').select('id').limit(1);
      const dokumentSpalte = await db.from('files').select('document_folder').limit(1);
      report.migration_0019 = {
        dokumente: !ordner.error && !dokumentSpalte.error,
        hinweis:
          ordner.error || dokumentSpalte.error
            ? 'Migration 0019 fehlt. Das Register "Dokumente" bleibt leer.'
            : undefined,
      };

      const unterordner = await db.from('document_folders').select('parent_id').limit(1);
      report.migration_0021 = {
        unterordner: !unterordner.error,
        hinweis: unterordner.error
          ? 'Migration 0021 fehlt. Dokumentordner haben keine zweite Ebene.'
          : undefined,
      };

      const planZustaendige = await db.from('schedule_tasks').select('owners').limit(1);
      report.migration_0022 = {
        mehrere_zustaendige_im_plan: !planZustaendige.error,
        hinweis: planZustaendige.error
          ? 'Migration 0022 fehlt. Eine Zeile im Terminplan gehört nur einer Person.'
          : undefined,
      };

      const telefon = await db.from('admins').select('kontakt').limit(1);
      report.migration_0023 = {
        telefon_bei_uns: !telefon.error,
        hinweis: telefon.error
          ? 'Migration 0023 fehlt. Bei uns lässt sich keine Telefonnummer erfassen.'
          : undefined,
      };

      const zuteilung = await db.from('project_admins').select('user_id').limit(1);
      report.migration_0024 = {
        projektzuteilung: !zuteilung.error,
        hinweis: zuteilung.error
          ? 'Migration 0024 fehlt. Benachrichtigungen gehen an alle von uns, ' +
            'unabhängig vom Projekt.'
          : undefined,
      };

      const texte = await db.from('mail_templates').select('schluessel').limit(1);
      report.migration_0025 = {
        eigene_mailtexte: !texte.error,
        hinweis: texte.error
          ? 'Migration 0025 fehlt. Unter "Nachrichten" lassen sich die Texte ' +
            'ansehen, aber nicht ändern – verschickt wird der Standardtext.'
          : undefined,
      };

      const geleert = await db.from('admins').select('glocke_geleert_bis').limit(1);
      report.migration_0026 = {
        glocke_leerbar: !geleert.error,
        hinweis: geleert.error
          ? 'Migration 0026 fehlt. Die Glocke lässt sich nur im eigenen Browser ' +
            'wegräumen, nicht für andere.'
          : undefined,
      };

      // Zeigt zugleich, wer ausserhalb der Firma tatsächlich Post bekommt –
      // die Zahl beantwortet die Frage schneller als ein Blick in die Kontakte.
      const freigeschaltet = await db
        .from('suppliers')
        .select('name, firma, email')
        .eq('mail_an', true);

      report.migration_0027 = {
        mail_freigabe_je_person: !freigeschaltet.error,
        lieferanten_mit_mail: freigeschaltet.error
          ? undefined
          : ((freigeschaltet.data ?? []) as Array<{
              name: string | null;
              firma: string | null;
            }>).map((z) => z.name?.trim() || z.firma?.trim() || '(ohne Namen)'),
        hinweis: freigeschaltet.error
          ? 'Migration 0027 fehlt. Lieferanten bekommen ausnahmslos keine Post.'
          : undefined,
      };

      const passwoerter = await db
        .from('suppliers')
        .select('id, name, firma, mail_an')
        .not('passwort_hash', 'is', null);

      /**
       * Wer hereinkommt, aber nie gerufen wird.
       *
       * Ein Lieferant mit Passwort und ohne Mailfreigabe kann sich anmelden,
       * erfaehrt aber nie, dass es etwas zu tun gibt – er muesste von sich aus
       * nachschauen. Das ist fast immer ein Versehen beim Einrichten und von
       * aussen unsichtbar: Beim Lieferanten kommt schlicht nichts an.
       */
      const stumm = passwoerter.error
        ? []
        : ((passwoerter.data ?? []) as unknown as Array<{
            name: string | null;
            firma: string | null;
            mail_an: boolean | null;
          }>)
            .filter((z) => !z.mail_an)
            .map((z) => z.name?.trim() || z.firma?.trim() || '(ohne Namen)');

      report.migration_0028 = {
        anmeldung_mit_passwort: !passwoerter.error,
        lieferanten_mit_passwort: passwoerter.error
          ? undefined
          : (passwoerter.data ?? []).length,
        anmelden_aber_keine_post: stumm.length ? stumm : undefined,
        hinweis: passwoerter.error
          ? 'Migration 0028 fehlt. Ohne sie kann sich kein Lieferant anmelden – ' +
            'die Anmeldung läuft nur noch über E-Mail und Passwort.'
          : stumm.length
            ? 'Die unter "anmelden_aber_keine_post" genannten Lieferanten haben '
              + 'ein Passwort, aber keine Mailfreigabe: Sie kommen herein, '
              + 'erfahren aber nie von einer neuen Aufgabe. Freigabe in den '
              + 'Kontakten beim Lieferanten.'
            : undefined,
      };

      const [objektinfos, vorOrt] = await Promise.all([
        db.from('project_infos').select('id').limit(1),
        db.from('project_contacts').select('id').limit(1),
      ]);

      report.migration_0029 = {
        projektinfos: !objektinfos.error && !vorOrt.error,
        hinweis:
          objektinfos.error || vorOrt.error
            ? 'Migration 0029 fehlt. Das Register "Infos" bleibt leer – Zugang, ' +
              'Standort und Kontakte vor Ort lassen sich nicht erfassen.'
            : undefined,
      };

      const [meilensteine, vorlagen] = await Promise.all([
        db.from('todos').select('id').eq('meilenstein', true),
        db.from('milestone_templates').select('id'),
      ]);

      report.migration_0030 = {
        meilensteine: !meilensteine.error && !vorlagen.error,
        gesetzte_meilensteine: meilensteine.error
          ? undefined
          : (meilensteine.data ?? []).length,
        vorlagen: vorlagen.error ? undefined : (vorlagen.data ?? []).length,
        hinweis:
          meilensteine.error || vorlagen.error
            ? 'Migration 0030 fehlt. Meilensteine und Vorlagen dafür gibt es noch nicht.'
            : undefined,
      };

      const startpasswoerter = await db
        .from('suppliers')
        .select('id')
        .not('start_passwort', 'is', null);

      report.migration_0031 = {
        passwort_nachlesbar: !startpasswoerter.error,
        nachlesbare_passwoerter: startpasswoerter.error
          ? undefined
          : (startpasswoerter.data ?? []).length,
        hinweis: startpasswoerter.error
          ? 'Migration 0031 fehlt. Die vergebenen Passwörter lassen sich in den ' +
            'Kontakten nicht nachlesen – setzen und anmelden geht trotzdem.'
          : undefined,
      };

      const anwesenheit = await db.from('project_contacts').select('tage').limit(1);
      report.migration_0032 = {
        tage_vor_ort: !anwesenheit.error,
        hinweis: anwesenheit.error
          ? 'Migration 0032 fehlt. Bei den Kontakten vor Ort lässt sich nicht ' +
            'hinterlegen, an welchen Tagen jemand da ist.'
          : undefined,
      };

      // Die vier jüngsten Migrationen. Sie prüfen je eine Spalte oder Tabelle,
      // die es ohne sie nicht gäbe – so beantwortet die Diagnose die Frage
      // "habe ich alles eingespielt?", ohne dass man in Supabase nachsieht.
      const [liegenschaft, erinnerungen, daumen, warteschlange, mehrBilder] =
        await Promise.all([
          db.from('projects').select('bild_path').limit(1),
          db.from('todos').select('erinnert_am, erinnert_heute_am').limit(1),
          db.from('comment_kudos').select('id').limit(1),
          db.from('mail_queue').select('id, created_at').is('gesendet_am', null).limit(500),
          db.from('project_bilder').select('id, project_id').limit(500),
        ]);

      report.migration_0034 = {
        liegenschaftsbild: !liegenschaft.error,
        hinweis: liegenschaft.error
          ? 'Migration 0034 fehlt. Bei den Projektinfos lässt sich kein Bild der '
            + 'Liegenschaft hinterlegen.'
          : undefined,
      };

      /**
       * Zeiterfassung und der neue Firmenname.
       *
       * Beide standen bisher nicht im Bericht – und was hier nicht steht,
       * lässt sich nicht bestätigen. Genau das ist der Zweck dieser Seite.
       */
      const [zeiten, freigaben, alterName] = await Promise.all([
        db.from('time_entries').select('id, stunden').limit(1000),
        db.from('project_access').select('supplier_id, zeiterfassung').limit(500),
        db.from('admins').select('user_id').like('firma', '%Swiss Solar%').limit(20),
      ]);

      const stundenGesamt = zeiten.error
        ? 0
        : ((zeiten.data ?? []) as unknown as Array<{ stunden: number | null }>).reduce(
            (summe, z) => summe + Number(z.stunden ?? 0),
            0,
          );

      const darfErfassen = freigaben.error
        ? 0
        : (
            (freigaben.data ?? []) as unknown as Array<{ zeiterfassung: boolean | null }>
          ).filter((z) => z.zeiterfassung).length;

      const [zugangTabelle, zugangFrei] = await Promise.all([
        db.from('project_zugaenge').select('id, project_id').limit(500),
        db.from('project_access').select('supplier_id, zugaenge').limit(500),
      ]);

      const duerfenSehen = zugangFrei.error
        ? 0
        : (
            (zugangFrei.data ?? []) as unknown as Array<{ zugaenge: boolean | null }>
          ).filter((z) => z.zugaenge).length;

      report.migration_0051 = {
        zugaenge: !zugangTabelle.error && !zugangFrei.error,
        hinterlegte_zugaenge: zugangTabelle.error
          ? undefined
          : (zugangTabelle.data ?? []).length,
        freigegebene_personen: zugangFrei.error ? undefined : duerfenSehen,
        hinweis:
          zugangTabelle.error || zugangFrei.error
            ? 'Migration 0051 fehlt. Das Register "Passwörter & Zugänge" ist da, '
              + 'laesst sich aber weder freigeben noch benutzen.'
            : duerfenSehen === 0
              ? 'Ausser uns sieht niemand die Zugaenge. Freigabe im Projekt '
                + 'unten im Register "Passwörter & Zugänge".'
              : undefined,
      };

      report.migration_0048 = {
        zeiterfassung: !zeiten.error && !freigaben.error,
        freigegebene_firmen: freigaben.error ? undefined : darfErfassen,
        erfasste_stunden: zeiten.error ? undefined : Math.round(stundenGesamt * 100) / 100,
        hinweis: zeiten.error || freigaben.error
          ? 'Migration 0048 fehlt. Das Register "Zeiterfassung" ist da, lässt '
            + 'sich aber weder freigeben noch benutzen.'
          : darfErfassen === 0
            ? 'Noch keine Firma freigegeben – darum sieht ausser uns niemand '
              + 'das Register. Freigabe im Projekt unten im Register '
              + '"Zeiterfassung".'
            : undefined,
      };

      /**
       * Steht in den Profilen noch der alte Firmenname?
       *
       * Im Programmcode ist er geändert, in der Datenbank erst nach Migration
       * 0049. Beides muss stimmen: Der Name aus der Datenbank steht in den
       * Kontakten und unter jeder Zuweisung.
       */
      report.migration_0049 = {
        firmenname_aktualisiert: !alterName.error && (alterName.data ?? []).length === 0,
        profile_mit_altem_namen: alterName.error
          ? undefined
          : (alterName.data ?? []).length,
        hinweis: alterName.error
          ? undefined
          : (alterName.data ?? []).length
            ? 'Migration 0049 fehlt noch. In den Profilen steht weiterhin '
              + '"Swiss Solar Ventures AG" – sichtbar in den Kontakten und '
              + 'unter jeder Zuweisung.'
            : undefined,
      };

      report.migration_0047 = {
        mehrere_bilder: !mehrBilder.error,
        bilder_gesamt: mehrBilder.error ? undefined : (mehrBilder.data ?? []).length,
        hinweis: mehrBilder.error
          ? 'Migration 0047 fehlt. Je Liegenschaft ist nur ein Bild möglich, und '
            + 'ein zweites Hochladen ersetzt das erste.'
          : undefined,
      };

      report.migration_0035 = {
        fristerinnerungen: !erinnerungen.error,
        hinweis: erinnerungen.error
          ? 'Migration 0035 fehlt. Es gehen keine Erinnerungen zwei Tage vorher '
            + 'und am Tag der Frist hinaus – die Mahnung danach schon.'
          : undefined,
      };

      report.migration_0036 = {
        daumen_hoch: !daumen.error,
        hinweis: daumen.error
          ? 'Migration 0036 fehlt. Kommentare lassen sich nicht mit "Daumen hoch" '
            + 'bestätigen.'
          : undefined,
      };

      /**
       * Wie alt ist das Aelteste in der Warteschlange?
       *
       * Eine wachsende Schlange ist das deutlichste Zeichen dafuer, dass der
       * Pruueflauf nicht laeuft oder der Versand scheitert. Ohne das Datum
       * sieht man nur eine Zahl und weiss nicht, ob sie von heute Morgen
       * stammt oder seit einer Woche steht.
       */
      const offenSeit = warteschlange.error
        ? null
        : ((warteschlange.data ?? []) as Array<{ created_at?: string }>)
            .map((z) => z.created_at)
            .filter((d): d is string => Boolean(d))
            .sort()[0] ?? null;

      const tageOffen = offenSeit
        ? Math.floor((Date.now() - Date.parse(offenSeit)) / 86_400_000)
        : null;

      report.migration_0037 = {
        sammelmail: !warteschlange.error,
        wartet_auf_versand: warteschlange.error
          ? undefined
          : (warteschlange.data ?? []).length,
        aeltester_eintrag: offenSeit ?? undefined,
        seit_tagen: tageOffen ?? undefined,
        ...(tageOffen !== null && tageOffen >= 1
          ? {
              warnung:
                'Die Warteschlange wird nicht geleert. Entweder laeuft der '
                + 'Pruueflauf nicht (Vercel: Settings - Cron Jobs) oder der '
                + 'Versand scheitert. Pruefen: /api/cron/overdue von Hand '
                + 'aufrufen und die Antwort ansehen.',
            }
          : {}),
        hinweis: warteschlange.error
          ? 'Migration 0037 fehlt. Jede Meldung geht wie früher einzeln hinaus, '
            + 'statt am Morgen gebündelt.'
          : undefined,
      };

      const [stillePause, stilleSpalte] = await Promise.all([
        db.from('notify_pause').select('user_id, project_id, seit').limit(50),
        db.from('activity').select('leise').limit(1),
      ]);

      /**
       * Nicht nur zaehlen, sondern benennen.
       *
       * "gerade_abgestellt: 2" liess offen, welche zwei – und eine Stille, die
       * man vor drei Tagen eingeschaltet und dann vergessen hat, ist genau
       * das, was man hier finden will.
       */
      const stilleProjekte: Array<{ projekt: string; seit_tagen: number }> = [];

      if (!stillePause.error && (stillePause.data ?? []).length) {
        const pausen = (stillePause.data ?? []) as unknown as Array<{
          project_id: string;
          seit: string;
        }>;

        const namen = await db
          .from('projects')
          .select('id, name')
          .in('id', pausen.map((p) => p.project_id));

        const nachId = new Map(
          ((namen.data ?? []) as unknown as Array<{ id: string; name: string }>).map(
            (p) => [p.id, p.name] as const,
          ),
        );

        for (const p of pausen) {
          stilleProjekte.push({
            projekt: nachId.get(p.project_id) ?? 'unbekanntes Projekt',
            seit_tagen: Math.floor(
              (Date.now() - new Date(p.seit).getTime()) / 86_400_000,
            ),
          });
        }
      }

      report.migration_0038 = {
        benachrichtigungen_abstellbar: !stillePause.error && !stilleSpalte.error,
        gerade_abgestellt: stillePause.error ? undefined : stilleProjekte.length,
        still: stilleProjekte.length ? stilleProjekte : undefined,
        hinweis:
          stillePause.error || stilleSpalte.error
            ? 'Migration 0038 fehlt. Der Knopf "Benachrichtigungen ausschalten" '
              + 'ist zwar da, bewirkt aber nichts.'
            : stilleProjekte.some((p) => p.seit_tagen >= 1)
              ? 'In den unter "still" genannten Projekten geht seit mindestens '
                + 'einem Tag keine Meldung hinaus – weder Mail noch Glocke. '
                + 'Wieder einschalten im Projekt zwischen Projektkarte und '
                + 'Registern.'
              : 'Der Knopf steht im Projekt zwischen der Projektkarte und den '
                + 'Registern – nicht in der Startansicht "Meine Woche".',
      };

      const [zuweisung, gruppen, rechnung, farben] = await Promise.all([
        db.from('files').select('sichtbar_fuer').limit(1),
        db.from('project_groups').select('id, name').order('order_index'),
        db.from('projects').select('rechnung_name').limit(1),
        db.from('project_groups').select('name, farbe').order('order_index'),
      ]);

      report.migration_0042 = {
        dokumente_zuweisen: !zuweisung.error,
        hinweis: zuweisung.error
          ? 'Migration 0042 fehlt. Beim Hochladen laesst sich nicht bestimmen, '
            + 'wer eine Auftragsbestaetigung sehen darf.'
          : undefined,
      };

      report.migration_0043 = {
        projektgruppen: !gruppen.error,
        gruppen: gruppen.error
          ? undefined
          : ((gruppen.data ?? []) as Array<{ name: string }>).map((g) => g.name),
        hinweis: gruppen.error
          ? 'Migration 0043 fehlt. Die Seitenleiste gliedert nur nach Phase, '
            + 'ohne Sparten darueber.'
          : undefined,
      };

      const gefaerbt = farben.error
        ? []
        : ((farben.data ?? []) as unknown as Array<{ name: string; farbe: string | null }>);

      report.migration_0045 = {
        gruppenfarben: !farben.error,
        farben: farben.error
          ? undefined
          : Object.fromEntries(
              gefaerbt.map((g) => [
                g.name,
                g.farbe ?? 'keine gewaehlt – aus dem Namen abgeleitet',
              ]),
            ),
        hinweis: farben.error
          ? 'Migration 0045 fehlt. Die Projektgruppen sind zwar farbig, die '
            + 'Farbe laesst sich aber nicht auswaehlen – sie wird aus dem Namen '
            + 'abgeleitet und geht beim Umbenennen verloren.'
          : gefaerbt.every((g) => g.farbe)
            ? undefined
            : 'Fuer die unter "farben" ohne Farbwert genannten Gruppen ist noch '
              + 'keine gewaehlt. Ueber das ⋯ neben dem Gruppennamen.',
      };

      report.migration_0044 = {
        rechnungsadresse: !rechnung.error,
        hinweis: rechnung.error
          ? 'Migration 0044 fehlt. Bei den Projektinfos gibt es keine '
            + 'Rechnungsadresse.'
          : undefined,
      };

      const bilder = await db.from('admins').select('avatar_path').limit(1);
      report.migration_0005 = {
        profilbilder: !bilder.error,
        hinweis: bilder.error ? 'Migration 0005 fehlt. Keine Profilbilder.' : undefined,
      };

      const frist = await db.from('todos').select('due_date').limit(1);
      report.migration_0004 = {
        fristen: !frist.error,
        hinweis: frist.error
          ? 'Migration 0004 fehlt. Ohne sie lassen sich keine Aufgaben anlegen, ' +
            'weil die Spalte für die Frist noch nicht existiert.'
          : undefined,
      };

      report.migration_0002 = {
        profilspalten: !profil.error,
        namensliste: !seed.error,
        view_admin_public: !view.error,
        vollstaendig: !profil.error && !seed.error && !view.error,
        hinweis:
          !profil.error && !seed.error && !view.error
            ? undefined
            : 'Migration 0002 ist noch nicht (vollständig) eingespielt. ' +
              'Ohne sie dürfen Lieferanten keine eigenen Aufgaben anlegen.',
      };
    } catch (e) {
      report.datenbank = {
        ok: false,
        fehler: e instanceof Error ? e.message : 'unbekannter Fehler',
      };
    }
  } else {
    report.datenbank = { ok: false, fehler: 'URL oder service_role-Schlüssel fehlt' };
  }

  // Derselbe Weg wie beim Admin-Login: erreicht die App den Auth-Dienst überhaupt?
  if (url && anonKey) {
    try {
      const response = await fetch(`${url}/auth/v1/settings`, {
        headers: { apikey: anonKey },
        cache: 'no-store',
      });
      report.anmeldedienst = response.ok
        ? { ok: true }
        : {
            ok: false,
            status: response.status,
            antwort: (await response.text()).slice(0, 200),
          };
    } catch (e) {
      report.anmeldedienst = {
        ok: false,
        fehler: e instanceof Error ? e.message : 'unbekannter Fehler',
      };
    }
  } else {
    report.anmeldedienst = { ok: false, fehler: 'URL oder anon-Schlüssel fehlt' };
  }

  // Wichtigster Test für die Lieferanten-Anmeldung: Akzeptiert die Datenbank ein vom
  // Server selbst signiertes Token? Nur dann setzt Postgres die RLS-Policies für
  // Lieferanten durch. Signiert wird ein Wegwerf-Token mit einer erfundenen ID – es
  // darf nichts finden, es muss nur angenommen werden.
  const jwtSecret = process.env.SUPABASE_JWT_SECRET?.trim();

  if (!jwtSecret) {
    report.lieferanten_token = {
      ok: false,
      fehler: 'SUPABASE_JWT_SECRET ist nicht gesetzt',
      folge:
        'Lieferanten-Zugriffe werden nur von der App geprüft, nicht zusätzlich von der Datenbank.',
    };
  } else if (!url || !anonKey) {
    report.lieferanten_token = { ok: false, fehler: 'URL oder anon-Schlüssel fehlt' };
  } else {
    try {
      const now = Math.floor(Date.now() / 1000);
      const token = await new SignJWT({ role: 'authenticated', supplier_id: randomUUID() })
        .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
        .setSubject(randomUUID())
        .setAudience('authenticated')
        .setIssuedAt(now)
        .setExpirationTime(now + 60)
        .sign(new TextEncoder().encode(jwtSecret));

      const response = await fetch(`${url}/rest/v1/projects?select=id&limit=1`, {
        headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });

      report.lieferanten_token = response.ok
        ? { ok: true }
        : {
            ok: false,
            status: response.status,
            antwort: (await response.text()).slice(0, 300),
            hinweis:
              'Das JWT Secret passt nicht zu diesem Projekt. Zu finden im Dashboard ' +
              'unter Project Settings > JWT Keys > "JWT Secret" (Legacy, HS256).',
          };
    } catch (e) {
      report.lieferanten_token = {
        ok: false,
        fehler: e instanceof Error ? e.message : 'unbekannter Fehler',
      };
    }
  }

  return NextResponse.json(report, {
    status: 200,
    headers: { 'Cache-Control': 'no-store' },
  });
}
