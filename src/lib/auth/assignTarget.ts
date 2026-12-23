import 'server-only';
import { ApiError } from '@/lib/api';
import { parseAssignee, INTERNAL } from '@/lib/assignee';
import { serviceClient } from '@/lib/supabase/service';
import type { Session } from '@/lib/auth/session';

/**
 * Prüft, ob der Angemeldete eine Aufgabe an diesen Zuständigen übergeben darf,
 * und gibt den bereinigten Wert für todos.assigned_to zurück.
 *
 * Regeln:
 *   - an die Swiss Sustainable Ventures AG (allgemein oder eine Person): beide Seiten
 *   - an sich selbst oder an einen Kollegen der eigenen Firma: auch ein
 *     Lieferant – wer eine Aufgabe für sich notiert, verteilt keine Arbeit
 *   - an eine FREMDE Firma: nur der Bauherrenvertreter, und nur wenn dieser
 *     Lieferant auch Zugriff auf das Projekt hat
 */
/**
 * Wie resolveAssignee, aber für Felder, die auch leer bleiben dürfen –
 * etwa die zuständige Person im Terminplan.
 */
export async function pruefeZustaendigen(
  session: Session,
  projectId: string,
  raw: unknown,
): Promise<string | null> {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  if (raw.trim() === INTERNAL) return null;

  return resolveAssignee(session, projectId, raw);
}

/**
 * Der Firmenname eines Lieferanten, vergleichbar gemacht.
 *
 * Gleich wie in der Oberfläche: Gross-/Kleinschreibung und doppelte
 * Leerzeichen zählen nicht, sonst wären "Melintec AG" und "melintec  ag"
 * zwei Firmen. Ohne hinterlegte Firma kommt der leere Text zurück – und der
 * gilt nie als Übereinstimmung.
 */
async function firmenSchluesselVon(supplierId: string): Promise<string> {
  const { data } = await serviceClient()
    .from('suppliers')
    .select('firma')
    .eq('id', supplierId)
    .maybeSingle();

  return ((data as { firma?: string | null } | null)?.firma ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/** Klartextname eines Zuständigen, für Protokoll und Benachrichtigung. */export async function assigneeDisplayName(value: string): Promise<string> {
  const assignee = parseAssignee(value);
  if (assignee.kind === 'internal') return 'Swiss Sustainable Ventures AG';

  if (assignee.kind === 'admin') {
    const { data } = await serviceClient()
      .from('admins')
      .select('name')
      .eq('user_id', assignee.id)
      .maybeSingle();
    return data?.name?.trim() || 'Swiss Sustainable Ventures AG';
  }

  const { data } = await serviceClient()
    .from('suppliers')
    .select('name, firma')
    .eq('id', assignee.id)
    .maybeSingle();

  return data?.name?.trim() || data?.firma?.trim() || 'Unbekannt';
}

/**
 * Mehrere Zuständige prüfen und bereinigen.
 *
 * Doppelte fliegen heraus, die Reihenfolge bleibt. Ist nichts angegeben, gilt
 * die Swiss Sustainable Ventures AG allgemein – eine Aufgabe ohne Zuständigen wäre
 * eine Aufgabe, die niemand sieht.
 */
export async function resolveAssignees(
  session: Session,
  projectId: string,
  raw: unknown,
): Promise<string[]> {
  const liste = Array.isArray(raw) ? raw : [raw];
  const geprueft: string[] = [];

  for (const wert of liste) {
    if (typeof wert !== 'string' || !wert.trim()) continue;
    const sauber = await resolveAssignee(session, projectId, wert);
    if (!geprueft.includes(sauber)) geprueft.push(sauber);
  }

  return geprueft.length ? geprueft : [INTERNAL];
}

export async function resolveAssignee(
  session: Session,
  projectId: string,
  raw: unknown,
): Promise<string> {
  const value = typeof raw === 'string' && raw.trim() ? raw.trim() : INTERNAL;
  const assignee = parseAssignee(value);

  if (assignee.kind === 'internal') return INTERNAL;

  if (assignee.kind === 'admin') {
    const { data } = await serviceClient()
      .from('admins')
      .select('user_id')
      .eq('user_id', assignee.id)
      .maybeSingle();

    if (!data) {
      throw new ApiError('Diese Person ist nicht als Bauherrenvertreter hinterlegt.');
    }
    return `admin:${assignee.id}`;
  }

  if (session.kind === 'supplier') {
    /**
     * Sich selbst und den Kollegen der eigenen Firma schon.
     *
     * Die Regel hiess bisher schlicht "kein Lieferant". Damit konnte aber
     * niemand eine Aufgabe für sich selbst notieren: Wer auf der Baustelle
     * merkt, dass er noch Kabel bestellen muss, musste die Aufgabe UNS
     * zuweisen – dann lag sie auf unserem Tisch, obwohl sie ihm gehört.
     *
     * Verboten bleibt, was die Regel eigentlich meinte: einer fremden Firma
     * Arbeit zuzuschieben. Wer für sich selbst oder für den Kollegen am
     * selben Gerüst etwas aufschreibt, verteilt keine Arbeit.
     */
    if (assignee.id === session.supplierId) return `supplier:${assignee.id}`;

    const eigene = await firmenSchluesselVon(session.supplierId);
    const andere = await firmenSchluesselVon(assignee.id);

    // Ohne hinterlegte Firma gibt es keine Kollegen – dann bleibt es bei
    // einem selbst. Sonst wären zwei Einzelfirmen ohne Firmennamen plötzlich
    // dieselbe "Firma".
    if (eigene && eigene === andere) {
      const { data: zugriff } = await serviceClient()
        .from('project_access')
        .select('supplier_id')
        .eq('project_id', projectId)
        .eq('supplier_id', assignee.id)
        .maybeSingle();

      if (zugriff) return `supplier:${assignee.id}`;
    }

    throw new ApiError(
      'Du kannst Aufgaben dir selbst, deinen Kollegen oder der Swiss '
        + 'Sustainable Ventures AG zuweisen – nicht einer anderen Firma.',
      403,
    );
  }

  const { data } = await serviceClient()
    .from('project_access')
    .select('supplier_id')
    .eq('project_id', projectId)
    .eq('supplier_id', assignee.id)
    .maybeSingle();

  if (!data) {
    throw new ApiError(
      'Dieser Lieferant hat keinen Zugriff auf das Projekt und kann keine Aufgabe erhalten.',
    );
  }

  return `supplier:${assignee.id}`;
}
