import 'server-only';
import { STORAGE_BUCKET } from '@/lib/env';
import { serviceClient } from '@/lib/supabase/service';
import { signAvatars } from '@/lib/avatars';
import { ladeDaumen } from '@/lib/kudos';
import type { Ctx } from '@/lib/auth/guards';

import type {
  ActivityEntry,
  AdminProfile,
  DokumentOrdner,
  FileComment,
  Project,
  ProjectDetail,
  ProjektBild,
  ProjectFile,
  ScheduleNote,
  ScheduleTask,
  Supplier,
  Todo,
  TodoComment,
} from '@/types';

/** Gültigkeit der Signed URLs für Vorschau und Download. */
const SIGNED_URL_TTL = 60 * 60;

/**
 * Die Bauherrenvertreter: zuweisbar – und für die Lieferanten erreichbar.
 *
 * Telefon und E-Mail sind bewusst dabei. Früher blieben sie draussen, aber das
 * hiess: Der Elektriker steht auf dem Dach, hat eine Frage, und findet in der
 * App keine Nummer. Es sind Geschäftsangaben von Leuten, die genau für dieses
 * Projekt zuständig sind – wer am Bau beteiligt ist, soll uns erreichen können.
 * Im Register "Infos" stehen sie deshalb bei jedem Projekt.
 *
 * Bewusst über service_role und mit fester Spaltenauswahl: Die Liste muss auch
 * ein Lieferant sehen. Über RLS ginge das nur mit der View admin_public aus
 * Migration 0002 – die Namensliste wäre dann aber leer, solange diese Migration
 * nicht eingespielt ist, und niemand könnte jemandem etwas zuweisen. firma und
 * funktion kommen ebenfalls erst mit 0002, kontakt erst mit 0023; daher die
 * schlankeren Versuche danach.
 */
async function loadAdminProfiles(): Promise<AdminProfile[]> {
  const db = serviceClient();

  const stufen = [
    'user_id, name, firma, funktion, avatar_path, kontakt, email',
    'user_id, name, firma, funktion, avatar_path, email',
    'user_id, name, firma, funktion, avatar_path',
  ];

  let full = await db.from('admins').select(stufen[0]).order('name', { ascending: true });

  for (let stufe = 1; full.error && stufe < stufen.length; stufe += 1) {
    full = await db.from('admins').select(stufen[stufe]).order('name', { ascending: true });
  }

  if (!full.error) {
    // Der Umweg über unknown ist nötig, weil die Spaltenliste aus einer
    // Variable kommt: Supabase leitet den Zeilentyp nur aus einem festen Text her.
    const rows = (full.data ?? []) as unknown as Array<
      AdminProfile & { avatar_path: string | null }
    >;
    const urls = await signAvatars(rows.map((r) => r.avatar_path));
    return rows.map((r) => ({
      user_id: r.user_id,
      name: r.name,
      firma: r.firma,
      funktion: r.funktion,
      kontakt: r.kontakt ?? null,
      email: r.email ?? null,
      avatar_url: r.avatar_path ? (urls.get(r.avatar_path) ?? null) : null,
    }));
  }

  // Ohne Migration 0005 gibt es die Bildspalte noch nicht.
  const ohneBild = await db
    .from('admins')
    .select('user_id, name, firma, funktion')
    .order('name', { ascending: true });

  if (!ohneBild.error) return (ohneBild.data ?? []) as AdminProfile[];

  const basic = await db
    .from('admins')
    .select('user_id, name')
    .order('name', { ascending: true });

  if (basic.error) {
    console.warn('[projects] Bauherrenvertreter nicht ladbar', basic.error.message);
    return [];
  }

  return (basic.data ?? []).map((a: { user_id: string; name: string | null }) => ({
    user_id: a.user_id,
    name: a.name?.trim() || 'Bauherrenvertreter',
    firma: 'Swiss Sustainable Ventures AG',
    funktion: null,
  }));
}

/** Projekte, die der Aufrufer sehen darf. Für Lieferanten filtert bereits die RLS. */
export async function listProjects(ctx: Ctx): Promise<Project[]> {
  /**
   * In Stufen, von der vollstaendigsten Spaltenliste abwaerts.
   *
   * group_id kommt mit 0043, status und order_index mit 0009. Fehlt eine
   * Migration, faellt die Abfrage auf die naechstkleinere Fassung zurueck,
   * statt die ganze Seitenleiste leer zu lassen.
   */
  const stufen = [
    'id, name, ort, created_at, status, order_index, group_id',
    'id, name, ort, created_at, status, order_index',
    'id, name, ort, created_at',
  ];

  let res;
  for (const spalten of stufen) {
    res = await ctx.db
      .from('projects')
      .select(spalten)
      .order('created_at', { ascending: true });
    if (!res.error) break;
  }
  if (!res) throw new Error('Projekte konnten nicht geladen werden.');

  if (res.error) {
    throw new Error(`Projekte konnten nicht geladen werden: ${res.error.message}`);
  }
  // Die Spaltenliste ist eine Variable, deshalb kennt Supabase den Typ nicht.
  return (res.data ?? []) as unknown as Project[];
}

async function signedUrls(paths: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const unique = Array.from(new Set(paths.filter(Boolean)));
  if (!unique.length) return map;

  const { data, error } = await serviceClient()
    .storage.from(STORAGE_BUCKET)
    .createSignedUrls(unique, SIGNED_URL_TTL);

  if (error) {
    console.error('[storage] Signed URLs fehlgeschlagen', error);
    return map;
  }

  for (const entry of data ?? []) {
    if (entry.signedUrl && entry.path) map.set(entry.path, entry.signedUrl);
  }
  return map;
}

/**
 * Lädt alles, was ein Projekt-Tab anzeigt, in einem Rutsch: To-Dos samt Kommentaren,
 * Dateien mit Vorschau-Links, Protokoll und Zugriffsliste.
 */
export async function loadProjectDetail(
  ctx: Ctx,
  projectId: string,
): Promise<ProjectDetail> {
  const db = ctx.db;
  const isAdmin = ctx.session.kind === 'admin';

  // Von der vollständigen Fassung abwärts: ohne Migration 0044 fehlt die
  // Rechnungsadresse, ohne 0034 das Bild der Liegenschaft, ohne 0006 der
  // Zeitraum des Terminplans.
  const projektStufen = [
    'id, name, ort, created_at, schedule_start, schedule_end, bild_path, '
      + 'rechnung_name, rechnung_strasse, rechnung_plz, rechnung_ort, rechnung_versand',
    'id, name, ort, created_at, schedule_start, schedule_end, bild_path',
    'id, name, ort, created_at, schedule_start, schedule_end',
    'id, name, ort, created_at',
  ];

  let projektRes = await db
    .from('projects')
    .select(projektStufen[0])
    .eq('id', projectId)
    .maybeSingle();

  for (let stufe = 1; projektRes.error && stufe < projektStufen.length; stufe += 1) {
    projektRes = await db
      .from('projects')
      .select(projektStufen[stufe])
      .eq('id', projectId)
      .maybeSingle();
  }

  if (projektRes.error) throw new Error(`Projekt: ${projektRes.error.message}`);
  if (!projektRes.data) throw new Error('Projekt nicht gefunden.');

  // Der Umweg über unknown ist nötig, weil die Spaltenliste aus einer Variable
  // kommt: Supabase leitet den Zeilentyp nur aus einem festen Text her.
  const projektZeile = projektRes.data as unknown as Project & {
    bild_path?: string | null;
  };

  /**
   * Die Fotos der Liegenschaft.
   *
   * Ohne Migration 0047 gibt es die Tabelle nicht; dann bleibt es bei dem
   * einen Bild aus projects.bild_path – die Ansicht zeigt eben eines statt
   * mehrerer, statt gar nicht zu laden.
   */
  const bilderRes = await db
    .from('project_bilder')
    .select('id, pfad, titel')
    .eq('project_id', projectId)
    .order('order_index', { ascending: true })
    .order('created_at', { ascending: true });

  const bildZeilen = bilderRes.error
    ? (projektZeile.bild_path
        ? [{ id: projektZeile.bild_path, pfad: projektZeile.bild_path, titel: null }]
        : [])
    : ((bilderRes.data ?? []) as unknown as Array<{
        id: string;
        pfad: string;
        titel: string | null;
      }>);

  // Das Bild liegt beim selben Ablageort wie die Profilbilder und wird wie
  // diese nur kurzlebig signiert – nie öffentlich.
  const bildUrls = await signAvatars(bildZeilen.map((b) => b.pfad));

  const bilder: ProjektBild[] = bildZeilen.map((b) => ({
    id: b.id,
    pfad: b.pfad,
    url: bildUrls.get(b.pfad) ?? null,
    titel: b.titel,
  }));

  const project: Project = {
    ...projektZeile,
    bild_url: bilder[0]?.url ?? null,
    bilder,
  };

  const [todosRes, filesRes, activityRes, accessRes] = await Promise.all([
    db
      .from('todos')
      .select(
        'id, project_id, text, assigned_to, assignees, vertraulich, meilenstein, done, done_by, done_at, created_by, created_by_supplier_id, created_at, edited_at, order_index, due_date',
      )
      .eq('project_id', projectId)
      .is('deleted_at', null)
      .order('order_index', { ascending: true })
      .order('created_at', { ascending: true }),
    db
      .from('files')
      .select(
        'id, project_id, todo_id, name, mime_type, size_bytes, storage_path, thumb_path, uploaded_by, uploaded_by_supplier_id, uploaded_at, offer_folder, offer_amount, offer_status, document_folder',
      )
      .eq('project_id', projectId)
      .is('deleted_at', null)
      .order('uploaded_at', { ascending: false }),
    db
      .from('activity')
      .select('id, project_id, actor_name, text, icon, created_at')
      .eq('project_id', projectId)
      .order('created_at', { ascending: false })
      .limit(150),
    db.from('project_access').select('supplier_id').eq('project_id', projectId),
  ]);

  // Jede Migration bringt eine Spalte mehr. Fehlt eine, wird der Reihe nach
  // eine kürzere Auswahl versucht – so läuft die App auch dann, wenn eine
  // Datenbank-Aktualisierung noch aussteht.
  const todoSpalten = [
    'id, project_id, text, assigned_to, assignees, vertraulich, done, done_by, done_at, created_by, created_by_supplier_id, created_at, edited_at, order_index, due_date',
    'id, project_id, text, assigned_to, done, done_by, done_at, created_by, created_by_supplier_id, created_at, edited_at, order_index, due_date',
  ];

  let aufgaben = todosRes;
  for (const spalten of todoSpalten) {
    if (!aufgaben.error) break;
    aufgaben = (await db
      .from('todos')
      .select(spalten)
      .eq('project_id', projectId)
      .is('deleted_at', null)
      .order('order_index', { ascending: true })
      .order('created_at', { ascending: true })) as typeof todosRes;
  }

  if (aufgaben.error) throw new Error(`To-Dos: ${aufgaben.error.message}`);

  // Jede Migration bringt eine Spalte mehr. Fehlt eine, wird der Reihe nach
  // weniger verlangt, statt dass die Ansicht ganz ausfällt – und zwar
  // stufenweise, damit das Fehlen von 0019 nicht auch die Offerten mitnimmt.
  const dateiSpalten = [
    'id, project_id, todo_id, name, mime_type, size_bytes, storage_path, thumb_path, uploaded_by, uploaded_by_supplier_id, uploaded_at, offer_folder, offer_amount, offer_status',
    'id, project_id, todo_id, name, mime_type, size_bytes, storage_path, thumb_path, uploaded_by, uploaded_by_supplier_id, uploaded_at, offer_folder',
    'id, project_id, todo_id, name, mime_type, size_bytes, storage_path, thumb_path, uploaded_by, uploaded_by_supplier_id, uploaded_at',
  ];

  type DateiZeile = {
    id: string;
    project_id: string;
    todo_id: string | null;
    name: string;
    mime_type: string | null;
    size_bytes: number | null;
    storage_path: string;
    thumb_path: string | null;
    uploaded_by: string;
    uploaded_by_supplier_id: string | null;
    uploaded_at: string;
    offer_folder?: string | null;
    offer_amount?: number | null;
    offer_status?: string | null;
    document_folder?: string | null;
  };

  let dateien: { data: DateiZeile[] | null; error: { message: string } | null } =
    filesRes as unknown as { data: DateiZeile[] | null; error: { message: string } | null };

  for (const spalten of dateiSpalten) {
    if (!dateien.error) break;
    dateien = (await db
      .from('files')
      .select(spalten)
      .eq('project_id', projectId)
      .order('uploaded_at', { ascending: false })) as unknown as {
      data: DateiZeile[] | null;
      error: { message: string } | null;
    };
  }

  if (dateien.error) throw new Error(`Dateien: ${dateien.error.message}`);
  if (activityRes.error) throw new Error(`Aktivität: ${activityRes.error.message}`);
  if (accessRes.error) throw new Error(`Zugriffsrechte: ${accessRes.error.message}`);

  const todoRows = (aufgaben.data ?? []) as Array<
    Omit<Todo, 'comments' | 'assignees' | 'vertraulich' | 'meilenstein'> & {
      assignees?: string[] | null;
      vertraulich?: boolean | null;
      meilenstein?: boolean | null;
    }
  >;

  const commentsRes = todoRows.length
    ? await db
        .from('todo_comments')
        .select('id, todo_id, text, author, author_supplier_id, created_at')
        .in(
          'todo_id',
          todoRows.map((t) => t.id),
        )
        .order('created_at', { ascending: true })
    : { data: [] as TodoComment[], error: null };

  if (commentsRes.error) throw new Error(`Kommentare: ${commentsRes.error.message}`);

  const todoKommentare = (commentsRes.data ?? []) as TodoComment[];
  const todoDaumen = await ladeDaumen(
    'todo',
    todoKommentare.map((c) => c.id),
  );

  const commentsByTodo = new Map<string, TodoComment[]>();
  for (const c of todoKommentare) {
    const list = commentsByTodo.get(c.todo_id) ?? [];
    list.push({ ...c, kudos: todoDaumen.get(c.id) ?? [] });
    commentsByTodo.set(c.todo_id, list);
  }

  const todos: Todo[] = todoRows.map((t) => ({
    ...t,
    // Ohne Migration 0014 zählt der eine bisherige Zuständige.
    assignees: t.assignees?.length ? t.assignees : [t.assigned_to],
    vertraulich: Boolean(t.vertraulich),
    meilenstein: Boolean(t.meilenstein),
    comments: commentsByTodo.get(t.id) ?? [],
  }));

  const fileRows = (dateien.data ?? []) as Array<
    ProjectFile & { storage_path: string; thumb_path: string | null }
  >;

  // Bilder zeigen die verkleinerte Vorschau, alles andere bekommt keine.
  const urls = await signedUrls(
    fileRows
      .filter((f) => (f.mime_type ?? '').startsWith('image/'))
      .map((f) => f.thumb_path ?? f.storage_path),
  );

  // Anmerkungen zu den Dateien. Ohne Migration 0016 gibt es die Tabelle noch
  // nicht – dann bleiben die Listen eben leer.
  const kommentare = fileRows.length
    ? await db
        .from('file_comments')
        .select('id, file_id, text, author, author_supplier_id, created_at')
        .in(
          'file_id',
          fileRows.map((f) => f.id),
        )
        .order('created_at', { ascending: true })
    : { data: [] as FileComment[], error: null };

  const dateiKommentare = (kommentare.data ?? []) as FileComment[];
  const dateiDaumen = await ladeDaumen(
    'datei',
    dateiKommentare.map((c) => c.id),
  );

  const kommentareNachDatei = new Map<string, FileComment[]>();
  for (const c of dateiKommentare) {
    const liste = kommentareNachDatei.get(c.file_id) ?? [];
    liste.push({ ...c, kudos: dateiDaumen.get(c.id) ?? [] });
    kommentareNachDatei.set(c.file_id, liste);
  }

  const files: ProjectFile[] = fileRows.map((f) => ({
    id: f.id,
    project_id: f.project_id,
    todo_id: f.todo_id,
    name: f.name,
    mime_type: f.mime_type,
    size_bytes: f.size_bytes,
    uploaded_by: f.uploaded_by,
    uploaded_by_supplier_id: f.uploaded_by_supplier_id,
    uploaded_at: f.uploaded_at,
    offer_folder: f.offer_folder ?? null,
    document_folder: f.document_folder ?? null,
    offer_amount: f.offer_amount ?? null,
    offer_status: f.offer_status ?? null,
    comments: kommentareNachDatei.get(f.id) ?? [],
    thumb_url: urls.get(f.thumb_path ?? f.storage_path) ?? null,
    can_delete:
      isAdmin ||
      (f.uploaded_by_supplier_id !== null &&
        ctx.session.kind === 'supplier' &&
        f.uploaded_by_supplier_id === ctx.session.supplierId),
  }));

  const accessIds = (accessRes.data ?? []).map(
    (r: { supplier_id: string }) => r.supplier_id,
  );

  /**
   * Wer in diesem Projekt Zeit erfassen darf.
   *
   * Entscheidet darüber, ob das Register "Zeiterfassung" überhaupt erscheint.
   * Ein Lieferant bekommt höchstens die eigene Kennung zu sehen – wer sonst
   * noch im Stundenlohn arbeitet, geht ihn nichts an. Ohne Migration 0048
   * gibt es die Spalte nicht; dann bleibt die Liste leer und das Register
   * verborgen.
   */
  const zeitRes = await serviceClient()
    .from('project_access')
    .select('supplier_id, zeiterfassung, zugaenge')
    .eq('project_id', projectId);

  // Ohne Migration 0051 gibt es die Spalte zugaenge nicht – dann noch einmal
  // ohne sie, damit die ganze Projektansicht nicht daran scheitert.
  const zeitDaten = zeitRes.error
    ? await serviceClient()
        .from('project_access')
        .select('supplier_id, zeiterfassung')
        .eq('project_id', projectId)
    : zeitRes;

  const zeitZeilen = (zeitDaten.error ? [] : (zeitDaten.data ?? [])) as Array<{
    supplier_id: string;
    zeiterfassung: boolean | null;
    zugaenge?: boolean | null;
  }>;

  /**
   * Eine Freigabeliste auf das eindampfen, was der Anmeldende wissen darf.
   *
   * Wir sehen alle. Ein Lieferant höchstens die eigene Kennung – wer sonst
   * noch im Stundenlohn arbeitet oder die Passwörter kennt, geht ihn nichts
   * an.
   */
  const nurEigene = (ids: string[]) =>
    ids.filter(
      (id) => isAdmin || (ctx.session.kind === 'supplier' && id === ctx.session.supplierId),
    );

  const zeiterfassung = nurEigene(
    zeitZeilen.filter((z) => z.zeiterfassung).map((z) => z.supplier_id),
  );

  const zugaenge = nurEigene(
    zeitZeilen.filter((z) => z.zugaenge).map((z) => z.supplier_id),
  );

  /**
   * Wer von uns dieses Projekt betreut.
   *
   * Gelesen mit dem Dienstschlüssel, weil auch ein Lieferant die Liste sehen
   * soll – im Register "Infos" stehen die Ansprechpersonen mit Nummer.
   *
   * Ist niemand zugeteilt, bleibt die Liste leer und die Ansicht zeigt uns
   * alle. Dieselbe Regel wie bei den Benachrichtigungen: Ein Projekt ohne
   * Zuteilung soll nicht ohne Ansprechperson dastehen.
   *
   * Ohne Migration 0024 gibt es die Tabelle noch nicht – dann eben leer.
   */
  const betreuungRes = await serviceClient()
    .from('project_admins')
    .select('user_id')
    .eq('project_id', projectId);

  const adminIds = betreuungRes.error
    ? []
    : ((betreuungRes.data ?? []) as Array<{ user_id: string }>).map((r) => r.user_id);

  // Der Admin sieht die volle Kartei inkl. vergebener Passwörter, ein Lieferant
  // nur Namen (View supplier_public liefert weder Zugang noch Kontaktdaten
  // anderer Lieferanten).
  let suppliers: Supplier[] = [];
  let otherSuppliers: Supplier[] = [];

  if (isAdmin) {
    // Von der vollständigen Fassung abwärts: ohne Migration 0031 fehlt das
    // Startpasswort, ohne Migration 0005 die Bildspalte.
    const stufen = [
      'id, name, firma, gewerk, kontakt, email, created_at, avatar_path, passwort_gesetzt_am, start_passwort',
      'id, name, firma, gewerk, kontakt, email, created_at, avatar_path, passwort_gesetzt_am',
      'id, name, firma, gewerk, kontakt, email, created_at, avatar_path',
      'id, name, firma, gewerk, kontakt, email, created_at',
    ];

    let res = await db
      .from('suppliers')
      .select(stufen[0])
      .order('created_at', { ascending: true });

    for (let stufe = 1; res.error && stufe < stufen.length; stufe += 1) {
      res = await db
        .from('suppliers')
        .select(stufen[stufe])
        .order('created_at', { ascending: true });
    }

    if (res.error) throw new Error(`Lieferanten: ${res.error.message}`);

    // Der Umweg über unknown ist nötig, weil die Spaltenliste aus einer Variable
    // kommt: Supabase leitet den Zeilentyp nur aus einem festen Text her.
    const rows = (res.data ?? []) as unknown as Array<
      Supplier & { avatar_path?: string | null }
    >;
    const urls = await signAvatars(rows.map((r) => r.avatar_path));

    const all: Supplier[] = rows.map((r) => ({
      ...r,
      avatar_url: r.avatar_path ? (urls.get(r.avatar_path) ?? null) : null,
    }));

    suppliers = all.filter((s) => accessIds.includes(s.id));
    otherSuppliers = all.filter((s) => !accessIds.includes(s.id));
  } else {
    // Die View liefert einem Lieferanten genau die Kollegen, mit denen er sich ein
    // Projekt teilt – ohne Zugangscode und ohne Kontaktdaten. Hier wird bewusst NICHT
    // nach accessIds gefiltert: die RLS lässt einen Lieferanten in project_access nur
    // die eigene Zeile sehen, sonst bliebe der Name eines fremden Zuständigen leer.
    const mitBild = await db
      .from('supplier_public')
      .select('id, name, firma, gewerk, avatar_path');

    const res = mitBild.error
      ? await db.from('supplier_public').select('id, name, firma, gewerk')
      : mitBild;

    if (res.error) throw new Error(`Lieferanten: ${res.error.message}`);

    const rows = (res.data ?? []) as Array<
      Pick<Supplier, 'id' | 'name' | 'firma' | 'gewerk'> & { avatar_path?: string | null }
    >;
    const urls = await signAvatars(rows.map((r) => r.avatar_path));

    suppliers = rows.map((s) => ({
      id: s.id,
      name: s.name,
      firma: s.firma,
      gewerk: s.gewerk,
      kontakt: null,
      email: null,
      avatar_url: s.avatar_path ? (urls.get(s.avatar_path) ?? null) : null,
    }));
  }

  const admins = await loadAdminProfiles();

  // Der Terminplan darf fehlen, solange Migration 0006 nicht eingespielt ist,
  // und die Liste der Zuständigen kommt erst mit 0022.
  const planMitListe = await db
    .from('schedule_tasks')
    .select(
      'id, project_id, responsible, owner, owners, label, start_date, end_date, color, order_index',
    )
    .eq('project_id', projectId)
    .order('order_index', { ascending: true })
    .order('start_date', { ascending: true });

  const planRes = planMitListe.error
    ? await db
        .from('schedule_tasks')
        .select(
          'id, project_id, responsible, owner, label, start_date, end_date, color, order_index',
        )
        .eq('project_id', projectId)
        .order('order_index', { ascending: true })
        .order('start_date', { ascending: true })
    : planMitListe;

  if (planRes.error) {
    console.warn('[projects] Terminplan nicht verfügbar', planRes.error.message);
  }

  const planZeilen = (planRes.error ? [] : (planRes.data ?? [])) as Array<
    Omit<ScheduleTask, 'notes' | 'owners'> & { owners?: string[] | null }
  >;

  // Rückmeldungen der Lieferanten. Fehlt die Tabelle (Migration 0010), bleibt
  // der Plan ohne Anmerkungen nutzbar.
  const notizenRes = planZeilen.length
    ? await db
        .from('schedule_notes')
        .select(
          'id, task_id, text, author, author_supplier_id, vorschlag_start, vorschlag_ende, status, created_at',
        )
        .in('task_id', planZeilen.map((t) => t.id))
        .order('created_at', { ascending: true })
    : { data: [], error: null };

  if (notizenRes.error) {
    console.warn('[projects] Rückmeldungen nicht verfügbar', notizenRes.error.message);
  }

  const notizenJeArbeit = new Map<string, ScheduleNote[]>();
  for (const n of (notizenRes.error ? [] : (notizenRes.data ?? [])) as ScheduleNote[]) {
    const liste = notizenJeArbeit.get(n.task_id) ?? [];
    liste.push(n);
    notizenJeArbeit.set(n.task_id, liste);
  }

  // Ohne Migration 0019 gibt es die Ordner noch nicht – dann bleibt das
  // Register "Dokumente" leer und weist selbst darauf hin.
  const ordnerMitEbene = await db
    .from('document_folders')
    .select('id, name, position, parent_id')
    .eq('project_id', projectId)
    .order('position', { ascending: true })
    .order('name', { ascending: true });

  // Ohne Migration 0021 gibt es noch keine Unterordner – dann sind alle oben.
  const ordnerRes = ordnerMitEbene.error
    ? await db
        .from('document_folders')
        .select('id, name, position')
        .eq('project_id', projectId)
        .order('position', { ascending: true })
        .order('name', { ascending: true })
    : ordnerMitEbene;

  const documentFolders: DokumentOrdner[] = ordnerRes.error
    ? []
    : ((ordnerRes.data ?? []) as Array<Omit<DokumentOrdner, 'parent_id'> &
        { parent_id?: string | null }>).map((o) => ({
        ...o,
        parent_id: o.parent_id ?? null,
      }));

  return {
    project,
    todos,
    files,
    documentFolders,
    activity: (activityRes.data ?? []) as ActivityEntry[],
    accessIds,
    zeiterfassung,
    zugaenge,
    adminIds,
    suppliers,
    otherSuppliers,
    admins,
    schedule: planZeilen.map((t) => ({
      ...t,
      // Ohne Migration 0022 zählt der einzelne Zuständige – dann eben als
      // Liste mit einem Eintrag, damit die Ansicht nur einen Fall kennt.
      owners: t.owners?.length ? t.owners : t.owner ? [t.owner] : [],
      notes: notizenJeArbeit.get(t.id) ?? [],
    })),
  };
}
