import { ApiError, forbidden, handler, ok, optionalString, readJson, requireString } from '@/lib/api';
import { requireAdmin, requireProjectAccess, requireSession } from '@/lib/auth/guards';
import { logActivity } from '@/lib/activity';
import { serviceClient } from '@/lib/supabase/service';
import type { Zugang } from '@/types';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

const OHNE_MIGRATION =
  'Die Zugänge stehen erst nach der Datenbank-Aktualisierung 0051 zur Verfügung.';

const SPALTEN =
  'id, project_id, titel, benutzer, passwort, adresse, notiz, created_at, '
  + 'created_by, created_by_supplier_id, edited_at';

/**
 * Darf diese Person die Zugänge dieses Projekts sehen?
 *
 * Bewusst nicht "hat Zugriff auf das Projekt": Der Zugriff auf ein Projekt
 * ist etwas anderes als der Zugriff auf seine Passwörter. Freigegeben wird
 * je Projekt und Person, und die Datenbank prüft dasselbe noch einmal.
 */
async function darfSehen(projectId: string, supplierId: string): Promise<boolean> {
  const { data, error } = await serviceClient()
    .from('project_access')
    .select('zugaenge')
    .eq('project_id', projectId)
    .eq('supplier_id', supplierId)
    .maybeSingle();

  if (error) return false;
  return (data as { zugaenge?: boolean } | null)?.zugaenge === true;
}

/**
 * Die Zugänge eines Projekts.
 *
 * Wer sie nicht sehen darf, bekommt 403 – und die Ansicht zeigt das Register
 * für ihn gar nicht erst an. Beides zusammen: Ein ausgeblendetes Register
 * ist kein Schloss, und ein Schloss ohne ausgeblendetes Register verrät,
 * dass es etwas zu holen gäbe.
 */
export const GET = handler(async (_request: Request, { params }: Params) => {
  const { id: projectId } = await params;
  const ctx = await requireSession();
  await requireProjectAccess(ctx, projectId);

  const istAdmin = ctx.session.kind === 'admin';
  const supplierId = ctx.session.kind === 'supplier' ? ctx.session.supplierId : null;

  if (supplierId && !(await darfSehen(projectId, supplierId))) {
    throw forbidden('Für dieses Projekt sind die Zugänge nicht freigegeben.');
  }

  const db = serviceClient();

  const { data, error } = await db
    .from('project_zugaenge')
    .select(SPALTEN)
    .eq('project_id', projectId)
    .order('titel', { ascending: true });

  if (error) throw new ApiError(`${OHNE_MIGRATION} (${error.message})`, 400);

  const zugaenge = (data ?? []) as unknown as Zugang[];

  if (!istAdmin) return ok({ zugaenge, darfFreigeben: false });

  // Für uns zusätzlich: Wer ist freigegeben?
  const freigabeRes = await db
    .from('project_access')
    .select('supplier_id, zugaenge')
    .eq('project_id', projectId);

  const freigegeben = (
    (freigabeRes.error ? [] : (freigabeRes.data ?? [])) as unknown as Array<{
      supplier_id: string;
      zugaenge: boolean | null;
    }>
  )
    .filter((z) => z.zugaenge)
    .map((z) => z.supplier_id);

  return ok({ zugaenge, freigegeben, darfFreigeben: true });
});

/** Einen Zugang eintragen. */
export const POST = handler(async (request: Request, { params }: Params) => {
  const { id: projectId } = await params;
  const ctx = await requireSession();
  await requireProjectAccess(ctx, projectId);

  const supplierId = ctx.session.kind === 'supplier' ? ctx.session.supplierId : null;
  if (supplierId && !(await darfSehen(projectId, supplierId))) {
    throw forbidden('Für dieses Projekt sind die Zugänge nicht freigegeben.');
  }

  const body = await readJson<{
    titel?: string;
    benutzer?: string;
    passwort?: string;
    adresse?: string;
    notiz?: string;
  }>(request);

  const titel = requireString(body.titel, 'Bezeichnung', 200);

  const { data, error } = await serviceClient()
    .from('project_zugaenge')
    .insert({
      project_id: projectId,
      titel,
      benutzer: optionalString(body.benutzer, 200),
      passwort: optionalString(body.passwort, 300),
      adresse: optionalString(body.adresse, 500),
      notiz: optionalString(body.notiz, 1000),
      created_by: ctx.session.name,
      created_by_supplier_id: supplierId,
    })
    .select(SPALTEN)
    .single();

  if (error) throw new ApiError(`${OHNE_MIGRATION} (${error.message})`, 400);

  /**
   * Im Protokoll steht, DASS ein Zugang dazugekommen ist – nicht welcher.
   *
   * Das Protokoll sieht jeder am Projekt. Stünde dort "Loxone Miniserver,
   * Benutzer admin", wäre die ganze Freigabe umsonst.
   */
  const warning = await logActivity(serviceClient(), {
    projectId,
    actorName: ctx.session.name,
    actorEmail: ctx.session.kind === 'admin' ? ctx.session.email : null,
    actorSupplierId: supplierId,
    text: 'hat einen Zugang hinterlegt',
    icon: '🔑',
    // Nur fuer uns sichtbar: Im Protokoll steht sonst fuer die ganze
    // Baustelle, dass es hier Passwoerter zu holen gibt.
    nurFuerSupplierIds: [],
    // Keine Meldung: Ein neuer Zugang ist eine Notiz, kein Ereignis, von dem
    // jemand erfahren muss. Wer ihn braucht, schaut im Register nach.
    notify: false,
  });

  return ok({ zugang: data as unknown as Zugang, warning }, { status: 201 });
});

/** Freigeben oder entziehen – nur für uns. */
export const PUT = handler(async (request: Request, { params }: Params) => {
  const { id: projectId } = await params;
  const ctx = await requireAdmin();

  const body = await readJson<{ supplierId?: string; erlaubt?: boolean }>(request);
  const supplierId = requireString(body.supplierId, 'Person', 64);
  const erlaubt = body.erlaubt !== false;

  const db = serviceClient();

  const { error } = await db
    .from('project_access')
    .update({ zugaenge: erlaubt })
    .eq('project_id', projectId)
    .eq('supplier_id', supplierId);

  if (error) throw new ApiError(`${OHNE_MIGRATION} (${error.message})`, 400);

  const { data: person } = await db
    .from('suppliers')
    .select('name, firma')
    .eq('id', supplierId)
    .maybeSingle();

  const wer =
    (person as { name?: string | null } | null)?.name?.trim()
    || (person as { firma?: string | null } | null)?.firma?.trim()
    || 'Lieferant';

  // Diese Meldung geht an niemanden ausser uns: Wer Zugriff auf Passwörter
  // bekommt oder verliert, ist nichts, was die ganze Baustelle angeht.
  const warning = await logActivity(db, {
    projectId,
    actorName: ctx.session.name,
    actorEmail: ctx.session.email,
    text: erlaubt
      ? `hat ${wer} Zugriff auf die Zugänge gegeben`
      : `hat ${wer} den Zugriff auf die Zugänge entzogen`,
    icon: '🔑',
    notify: false,
    // Leere Liste heisst: kein Lieferant sieht diesen Protokolleintrag. Wer
    // Zugriff auf Passwörter bekommt oder verliert, geht die Baustelle nichts
    // an.
    nurFuerSupplierIds: [],
  });

  return ok({ ok: true, warning });
});
