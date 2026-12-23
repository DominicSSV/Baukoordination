/** Gemeinsame Typen für Client und Server. */

export type Project = {
  id: string;
  name: string;
  ort: string | null;
  created_at: string;
  /** Zeitraum des Terminplans, JJJJ-MM-TT. Leer = aus den Arbeiten abgeleitet. */
  schedule_start?: string | null;
  schedule_end?: string | null;
  /** Phase in der Seitenleiste – die untere Gliederungsebene. */
  status?: ProjektStatus;
  order_index?: number;
  /** Sparte (PVA, BESS …) – die obere Ebene. Null = noch keiner zugeteilt. */
  group_id?: string | null;
  /** Wohin die Rechnung geht. Steht im Register "Projektinfos". */
  rechnung_name?: string | null;
  rechnung_strasse?: string | null;
  rechnung_plz?: string | null;
  rechnung_ort?: string | null;
  /** Wie zugestellt wird, z.B. „Per Mail an buchhaltung@…". */
  rechnung_versand?: string | null;
  /**
   * Bild der Liegenschaft – kurzlebige Signatur, null = keines hinterlegt.
   * Gefüllt nur in der Projektansicht, nicht in der Liste der Seitenleiste.
   *
   * Das ist das Titelbild, also das erste aus bilder. Es bleibt eigens
   * stehen, weil Projektliste, Sicherung und Gesundheitsprüfung danach
   * fragen.
   */
  bild_url?: string | null;
  /** Alle Fotos der Liegenschaft, in ihrer Reihenfolge. */
  bilder?: ProjektBild[];
};

/**
 * Ein Foto einer Liegenschaft.
 *
 * Eine Liegenschaft hat ein Dach, eine Zufahrt, einen Zählerkasten und eine
 * Stelle, an der der Wechselrichter hängen soll. Mit einem Bild war das nicht
 * zu machen: Wer das zweite hochlud, löschte damit das erste.
 */
export type ProjektBild = {
  id: string;
  /** Pfad im Ablageort – nur für den Server interessant. */
  pfad: string;
  /** Kurzlebig signiert. null = die Signatur klappte nicht. */
  url: string | null;
  titel?: string | null;
};

export type ProjektStatus = 'planung' | 'umsetzung' | 'abschluss' | 'abgeschlossen';

/**
 * Eine Sparte über den Projekten: PVA, BESS, Heizung …
 *
 * Die Reihenfolge steht in order_index und ist verschiebbar. Sie kommt aus der
 * Datenbank und nicht aus einer festen Liste im Programm: Die nächste Sparte
 * kommt bestimmt, und dafür soll niemand den Code anfassen müssen.
 */
export type ProjektGruppe = {
  id: string;
  name: string;
  order_index: number;
  /** Farbe in der Seitenleiste, #RRGGBB. Null = aus dem Namen abgeleitet. */
  farbe?: string | null;
};

export const PROJEKT_STATUS: Array<{ wert: ProjektStatus; name: string }> = [
  { wert: 'planung', name: 'In Planung' },
  { wert: 'umsetzung', name: 'In Umsetzung' },
  { wert: 'abschluss', name: 'In Abschluss' },
  { wert: 'abgeschlossen', name: 'Abgeschlossen' },
];

/** Eine Zeile im Balkenplan. */
export type ScheduleTask = {
  id: string;
  project_id: string;
  /** Wer die Arbeit ausführt, als freier Text – z.B. 'Gärtner', 'Kran'. */
  responsible: string | null;
  /** Wer sie organisiert: 'admin:<user_id>' oder 'supplier:<id>', sonst null. */
  owner: string | null;
  /**
   * Alle Zuständigen – an einem Gewerk sind oft zwei dran. owner ist der erste
   * Eintrag; ohne Migration 0022 bleibt die Liste leer und owner gilt allein.
   */
  owners: string[];
  label: string;
  start_date: string;
  end_date: string;
  color: string;
  order_index: number;
  /** Anmerkungen und Terminvorschläge zu dieser Arbeit. */
  notes: ScheduleNote[];
};

export type ScheduleNote = {
  id: string;
  task_id: string;
  text: string;
  author: string;
  author_supplier_id: string | null;
  vorschlag_start: string | null;
  vorschlag_ende: string | null;
  status: 'offen' | 'uebernommen' | 'abgelehnt';
  created_at: string;
};

export type Supplier = {
  id: string;
  name: string | null;
  firma: string | null;
  gewerk: string | null;
  kontakt: string | null;
  email: string | null;
  /**
   * Alter Zugangscode. Wird nirgends mehr angezeigt und führt nirgends mehr
   * hinein – die Anmeldung läuft ausschliesslich über E-Mail und Passwort.
   * Die Spalte bleibt, damit alte Zeilen nicht angefasst werden müssen.
   */
  access_code?: string | null;
  /**
   * Das von uns vergebene Passwort im Klartext – nur für den Admin gesetzt,
   * damit wir nachlesen können, wem wir was mitgeteilt haben.
   */
  start_passwort?: string | null;
  /** Wann zuletzt ein Passwort vergeben wurde. Null = die Person kommt nicht herein. */
  passwort_gesetzt_am?: string | null;
  created_at?: string;
  /** Kurzlebige Signatur auf das Profilbild, null = keines hinterlegt. */
  avatar_url?: string | null;
};

/**
 * Bauherrenvertreter, wie ihn auch ein Lieferant sehen darf.
 *
 * Telefon und E-Mail sind bewusst dabei: Wer am Bau beteiligt ist, soll seine
 * Ansprechperson erreichen können, ohne bei uns nach der Nummer zu fragen.
 */
export type AdminProfile = {
  user_id: string;
  name: string;
  firma: string;
  funktion: string | null;
  /** Telefon – erst ab Migration 0023 gefüllt. */
  kontakt?: string | null;
  email?: string | null;
  /** Kurzlebige Signatur auf das Profilbild, null = keines hinterlegt. */
  avatar_url?: string | null;
};

/**
 * Ein Daumen hoch auf einen Kommentar – "gesehen, einverstanden".
 *
 * Bewusst nur der Daumen und keine Auswahl an Zeichen: Ein zweites Zeichen
 * wirft sofort die Frage auf, was es bedeutet.
 */
export type Daumen = {
  /** 'admin:<user_id>' oder 'supplier:<id>' – wie bei den Zuständigen. */
  wer: string;
  name: string;
};

export type TodoComment = {
  id: string;
  todo_id: string;
  text: string;
  author: string;
  author_supplier_id: string | null;
  created_at: string;
  /** Wer zugestimmt hat. Leer, solange niemand geklickt hat. */
  kudos: Daumen[];
};

export type Todo = {
  id: string;
  project_id: string;
  text: string;
  /** 'internal' | 'admin:<user_id>' | 'supplier:<supplier_id>' – siehe lib/assignee.ts */
  assigned_to: string;
  /**
   * Alle Zuständigen. assigned_to ist immer der erste Eintrag – ältere Aufgaben
   * und Einbauten, die nur einen Zuständigen kennen, funktionieren dadurch weiter.
   */
  assignees: string[];
  /**
   * true = nur wir und die beteiligten Lieferantenfirmen sehen die Aufgabe.
   * false (Standard) = alle am Projekt.
   */
  vertraulich: boolean;
  /**
   * true = einer der festen Schritte des Projekts, kein Tagesgeschäft.
   * Sonst eine gewöhnliche Aufgabe – nur oben abgesetzt dargestellt.
   */
  meilenstein: boolean;
  done: boolean;
  done_by: string | null;
  done_at: string | null;
  created_by: string;
  created_by_supplier_id: string | null;
  created_at: string;
  edited_at: string | null;
  order_index: number;
  /** "zu erledigen bis" als reines Datum, z.B. "2026-08-20". */
  due_date: string | null;
  comments: TodoComment[];
};

export type FileComment = {
  id: string;
  file_id: string;
  text: string;
  author: string;
  author_supplier_id: string | null;
  created_at: string;
  /** Wer zugestimmt hat. Leer, solange niemand geklickt hat. */
  kudos: Daumen[];
};

export type ProjectFile = {
  id: string;
  project_id: string;
  todo_id: string | null;
  name: string;
  mime_type: string | null;
  size_bytes: number | null;
  uploaded_by: string;
  uploaded_by_supplier_id: string | null;
  uploaded_at: string;
  /** Kurzlebige Signed URL auf die Vorschau (Bilder) bzw. die Datei selbst. */
  thumb_url: string | null;
  can_delete: boolean;
  /**
   * Ordner im Register "Offerten" – null bei gewöhnlichen Dateien.
   * Siehe lib/offers.ts. Offerten sehen nur wir und der Lieferant, der sie
   * hochgeladen hat.
   */
  offer_folder: string | null;
  /**
   * Ordner im Register "Dokumente" – null, wenn die Datei woanders liegt.
   * Dokumente sehen alle, die Zugriff auf das Projekt haben: Pläne und Schemas
   * braucht jedes Gewerk.
   */
  document_folder: string | null;
  /** Anmerkungen zur Datei – gelesen und geschrieben von uns und der Firma. */
  comments: FileComment[];
  /** Betrag der Offerte in Franken, null = nicht erfasst. */
  offer_amount: number | null;
  /** Stand der Offerte; null gilt als 'eingereicht'. */
  offer_status: OffertenStand | null;
};

export type OffertenStand = 'eingereicht' | 'geprueft' | 'vergeben' | 'abgelehnt';

// Die gespeicherten Werte bleiben stabil, angezeigt werden die Wunschnamen.
export const OFFERTEN_STAENDE: Array<{ wert: OffertenStand; name: string }> = [
  { wert: 'eingereicht', name: 'Eingereicht' },
  { wert: 'geprueft', name: 'Prüfung' },
  { wert: 'vergeben', name: 'Angenommen' },
  { wert: 'abgelehnt', name: 'Abgelehnt' },
];

/**
 * Eine Person im Register "Kontakte" – wir und die Lieferanten in einer Liste.
 * Nur für die Swiss Sustainable Ventures AG: Hier stehen die Zugänge und die
 * Kontaktdaten sämtlicher Firmen beieinander.
 */
export type Kontakt = {
  art: 'admin' | 'lieferant';
  id: string;
  name: string;
  firma: string;
  /** Funktion bei uns bzw. Gewerk beim Lieferanten. */
  rolle: string | null;
  kontakt: string | null;
  email: string | null;
  avatarUrl: string | null;
  /** Kennungen der Projekte, für die der Lieferant freigegeben ist. */
  projekte: string[];
  /**
   * Bekommt diese Person Benachrichtigungen per Mail?
   *
   * Bei uns immer, das entscheidet die Firmen-Domain. Bei Lieferanten je
   * Person freizuschalten – standardmässig nein.
   */
  mailAn: boolean;
  /**
   * Hat diese Person ein Passwort für die Anmeldung?
   *
   * Bei uns immer – dort läuft die Anmeldung über den Anmeldedienst. Bei
   * Lieferanten heisst false: Diese Person kommt gar nicht herein, solange wir
   * ihr kein Passwort vergeben haben.
   */
  hatPasswort: boolean;
  /**
   * Das von uns vergebene Passwort im Klartext – als Merkhilfe, wem man was
   * mitgeteilt hat. Vertretbar, weil die Lieferanten ihr Passwort nicht selbst
   * wählen: Es kommt immer von uns und gilt nur für diese App.
   */
  startPasswort: string | null;
};

/**
 * Eine gespeicherte Schrittfolge – die Meilensteine eines typischen Projekts.
 * Nur der Text; Frist und Zuständige gehören zum einzelnen Bau.
 */
export type MeilensteinVorlage = {
  id: string;
  name: string;
  schritte: string[];
};

/**
 * Eine Angabe zum Objekt: Zugang, Standort, Parkieren, Besonderheiten.
 *
 * Freie Zeile aus Titel und Text statt fester Felder – auf der nächsten
 * Baustelle ist es die Alarmanlage, danach der Kranstellplatz.
 */
export type ProjektInfo = {
  id: string;
  titel: string;
  text: string | null;
  sortierung: number;
};

/**
 * Eine Person am Bau ohne App-Zugang – Hauswart, Verwaltung, Bauherr,
 * Ansprechperson vor Ort. Reine Adressangabe, kein Zugriffsrecht.
 */
export type ProjektKontakt = {
  id: string;
  /** Wofür die Person zuständig ist. Das Einzige, was Pflicht ist. */
  rolle: string;
  name: string | null;
  firma: string | null;
  telefon: string | null;
  email: string | null;
  notiz: string | null;
  /**
   * An welchen Wochentagen die Person vor Ort ist: 1 = Montag … 7 = Sonntag.
   * Leer heisst "immer vor Ort" und nicht "nie" – siehe lib/tage.ts.
   */
  tage: number[];
  sortierung: number;
};

/** Ein weggeworfener Eintrag, wie ihn der Papierkorb zeigt. */
export type PapierkorbEintrag = {
  art: 'todo' | 'datei';
  id: string;
  /** Aus welchem Projekt der Eintrag stammt – dorthin geht auch die Aktion. */
  projectId: string;
  projektName: string;
  text: string;
  zusatz: string | null;
  deletedAt: string;
  deletedBy: string | null;
};

export type ActivityEntry = {
  id: string;
  project_id: string;
  actor_name: string;
  text: string;
  icon: string | null;
  created_at: string;
};

export type SessionInfo =
  | {
      kind: 'admin';
      userId: string;
      name: string;
      firma: string;
      funktion: string | null;
      email: string | null;
      /** false = SUPABASE_JWT_SECRET fehlt, RLS greift für Lieferanten nicht. */
      rlsEnforced: boolean;
      mailEnabled: boolean;
      /** false = Lieferanten bekommen keine automatischen Mails (Standard). */
      mailAnLieferanten: boolean;
      avatarUrl: string | null;
    }
  | {
      kind: 'supplier';
      supplierId: string;
      name: string;
      firma: string | null;
      avatarUrl: string | null;
      /** Die eigene Adresse – zugleich der Benutzername bei der Anmeldung. */
      email: string | null;
      /** true = Anmeldung mit E-Mail und Passwort ist eingerichtet. */
      hatPasswort: boolean;
    };

/**
 * Ein Ordner im Register "Dokumente". Zwei Ebenen: Ein Hauptordner hat
 * parent_id = null, ein Unterordner zeigt auf seinen Hauptordner.
 */
export type DokumentOrdner = {
  id: string;
  name: string;
  position: number;
  parent_id: string | null;
};

export type ProjectDetail = {
  project: Project;
  todos: Todo[];
  files: ProjectFile[];
  /** Gliederung des Registers "Dokumente"; leer ohne Migration 0019. */
  documentFolders: DokumentOrdner[];
  activity: ActivityEntry[];
  /** Lieferanten mit Zugriff auf dieses Projekt. */
  accessIds: string[];
  /**
   * Wer von uns dieses Projekt betreut (Kennungen aus project_admins).
   * Leer = niemand zugeteilt; dann gelten alle als zuständig.
   */
  adminIds: string[];
  /** Namen aller relevanten Lieferanten (für Zuweisungs-Anzeige). */
  suppliers: Supplier[];
  /** Weitere Lieferanten ohne Zugriff – nur für den Admin gefüllt. */
  otherSuppliers: Supplier[];
  /** Bauherrenvertreter, denen eine Aufgabe zugewiesen werden kann. */
  admins: AdminProfile[];
  /** Balkenplan des Projekts. */
  schedule: ScheduleTask[];
  /**
   * Wer in diesem Projekt die Passwörter und Zugänge sehen darf.
   *
   * Entscheidet, ob das Register überhaupt erscheint. Wer nicht darin steht,
   * sieht es nicht – nicht ausgegraut, sondern gar nicht. Leer, solange
   * Migration 0051 fehlt.
   */
  zugaenge: string[];
  /**
   * Wer in diesem Projekt Zeit erfassen darf.
   *
   * Leer, solange Migration 0048 fehlt. Für einen Lieferanten steht hier
   * höchstens die eigene Kennung – wer sonst noch im Stundenlohn arbeitet,
   * geht ihn nichts an.
   */
  zeiterfassung: string[];
};

/**
 * Ein Zugang zu einer Anlage: Loxone-Miniserver, Wechselrichter-Portal,
 * Router, Zählerfernauslesung.
 *
 * Das Passwort steht lesbar darin. Wer diese Daten überhaupt zu sehen
 * bekommt, entscheidet die Freigabe je Projekt und Person – nicht der
 * Zugriff auf das Projekt.
 */
export type Zugang = {
  id: string;
  project_id: string;
  titel: string;
  benutzer: string | null;
  passwort: string | null;
  adresse: string | null;
  notiz: string | null;
  created_at: string;
  created_by: string | null;
  created_by_supplier_id: string | null;
  edited_at: string | null;
};

/**
 * Eine erfasste Arbeitszeit.
 *
 * Der Satz steht in jeder Zeile und nicht nur beim Lieferanten: Wer im März
 * zu 95 Franken gearbeitet hat und im Juli auf 105 erhöht, hat im März
 * trotzdem zu 95 gearbeitet.
 */
export type ZeitEintrag = {
  id: string;
  project_id: string;
  supplier_id: string;
  datum: string;
  stunden: number;
  beschreibung: string | null;
  satz: number | null;
  erfasst_von: string | null;
  created_at: string;
};
