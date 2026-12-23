import { ApiError, forbidden, handler, ok, optionalString, readJson, requireString } from '@/lib/api';
import { requireSession } from '@/lib/auth/guards';
import { serviceClient } from '@/lib/supabase/service';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

const SPALTEN =
  'id, project_id, titel, benutzer, passwort, adresse, notiz, created_at, '
  + 'created_by, created_by_supplier_id, edited_at';

type Zeile = {
  id: string;
  project_id: string;
  created_by_supplier_id: string | null;
};

/**
 * Einen Zugang ändern oder entfernen.
 *
 * Wir dürfen alles. Eine freigegebene Person nur, was sie selbst eingetragen
 * hat – sonst könnte sie unsere Einträge überschreiben, und niemand wüsste
 * hinterher, welches Passwort das richtige war.
 */
async function zeileLaden(id: string, supplierId: string | null): Promise<Zeile> {
  const { data, error } = await serviceClient()
    .from('project_zugaenge')
    .select('id, project_id, created_by_supplier_id')
    .eq('id', id)
    .maybeSingle();

  if (error) {
    throw new ApiError(
      `Die Zugänge stehen erst nach der Datenbank-Aktualisierung 0051 zur `
        + `Verfügung. (${error.message})`,
      400,
    );
  }

  const zeile = data as Zeile | null;
  if (!zeile) throw new ApiError('Diesen Zugang gibt es nicht.', 404);

  if (supplierId !== null && zeile.created_by_supplier_id !== supplierId) {
    throw forbidden('Das ist der Eintrag von jemand anderem.');
  }

  return zeile;
}

/** Zugriff auf die Zugänge eines Projekts – dieselbe Prüfung wie im Register. */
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

export const PATCH = handler(async (request: Request, { params }: Params) => {
  const { id } = await params;
  const ctx = await requireSession();
  const supplierId = ctx.session.kind === 'supplier' ? ctx.session.supplierId : null;

  const zeile = await zeileLaden(id, supplierId);

  if (supplierId && !(await darfSehen(zeile.project_id, supplierId))) {
    throw forbidden('Für dieses Projekt sind die Zugänge nicht freigegeben.');
  }

  const body = await readJson<{
    titel?: string;
    benutzer?: string;
    passwort?: string;
    adresse?: string;
    notiz?: string;
  }>(request);

  const patch: Record<string, unknown> = { edited_at: new Date().toISOString() };

  if (body.titel !== undefined) patch.titel = requireString(body.titel, 'Bezeichnung', 200);
  if (body.benutzer !== undefined) patch.benutzer = optionalString(body.benutzer, 200);
  if (body.passwort !== undefined) patch.passwort = optionalString(body.passwort, 300);
  if (body.adresse !== undefined) patch.adresse = optionalString(body.adresse, 500);
  if (body.notiz !== undefined) patch.notiz = optionalString(body.notiz, 1000);

  const { data, error } = await serviceClient()
    .from('project_zugaenge')
    .update(patch)
    .eq('id', id)
    .select(SPALTEN)
    .single();

  if (error) throw new ApiError(`Nicht gespeichert: ${error.message}`, 500);
  return ok({ zugang: data });
});

export const DELETE = handler(async (_request: Request, { params }: Params) => {
  const { id } = await params;
  const ctx = await requireSession();
  const supplierId = ctx.session.kind === 'supplier' ? ctx.session.supplierId : null;

  const zeile = await zeileLaden(id, supplierId);

  if (supplierId && !(await darfSehen(zeile.project_id, supplierId))) {
    throw forbidden('Für dieses Projekt sind die Zugänge nicht freigegeben.');
  }

  // Ohne Papierkorb: Ein gelöschter Zugang ist kein Verlust, solange die
  // Anlage noch steht – das Passwort lässt sich neu setzen. Im Papierkorb
  // läge es dagegen weiter lesbar herum, nur an einer Stelle, an die niemand
  // mehr denkt.
  const { error } = await serviceClient()
    .from('project_zugaenge')
    .delete()
    .eq('id', id);

  if (error) throw new ApiError(`Nicht entfernt: ${error.message}`, 500);
  return ok({ ok: true });
});
