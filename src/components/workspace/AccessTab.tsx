'use client';

import { useCallback, useEffect, useState } from 'react';
import { useFeedback } from '@/components/Feedback';
import { api, del, patch, post, put } from '@/lib/client/api';
import { fmtDate } from '@/lib/format';
import { nachFirmen, OHNE_FIRMA } from '@/lib/people';
import Spinner from '@/components/Spinner';
import type { ProjectDetail, SessionInfo, Supplier, Zugang } from '@/types';

type Antwort = {
  zugaenge: Zugang[];
  freigegeben?: string[];
  darfFreigeben: boolean;
};

const LEER = { titel: '', benutzer: '', passwort: '', adresse: '', notiz: '' };

/**
 * Passwörter und Zugänge eines Projekts.
 *
 * Hier stehen die Zugänge zu den Anlagen: Loxone-Miniserver,
 * Wechselrichter-Portal, Router, Zählerfernauslesung. Also das, was heute in
 * einer WhatsApp-Nachricht steht und drei Monate später niemand mehr findet.
 *
 * Das Register sehen nur wir und die Personen, die wir je Projekt freigeben.
 * Für alle anderen ist es nicht da – nicht ausgegraut, sondern gar nicht.
 * Ein Register, das beim Anklicken "dafür fehlt dir die Berechtigung" sagt,
 * verrät immerhin, dass es Passwörter gibt und wer sie hat.
 *
 * Die Passwörter stehen verdeckt und werden einzeln aufgedeckt. Nicht, weil
 * das jemanden aufhielte, der ohnehin hier sein darf – sondern wegen der
 * Schulter daneben. Auf einer Baustelle schaut immer jemand mit.
 */
export default function AccessTab({
  detail,
  session,
  isAdmin,
  reload,
}: {
  detail: ProjectDetail;
  session: SessionInfo;
  isAdmin: boolean;
  reload: () => Promise<void>;
}) {
  const { toast, reportError, confirm } = useFeedback();
  const projectId = detail.project.id;

  const [daten, setDaten] = useState<Antwort | null>(null);
  const [busy, setBusy] = useState(false);
  const [neu, setNeu] = useState(LEER);
  const [neuOffen, setNeuOffen] = useState(false);
  /** Welche Passwörter gerade offen liegen. */
  const [sichtbar, setSichtbar] = useState<Set<string>>(new Set());
  const [bearbeitet, setBearbeitet] = useState<string | null>(null);
  const [entwurf, setEntwurf] = useState(LEER);

  const laden = useCallback(async () => {
    try {
      setDaten(await api<Antwort>(`/api/projects/${projectId}/zugaenge`));
    } catch (error) {
      reportError(error, 'Die Zugänge konnten nicht geladen werden.');
      setDaten({ zugaenge: [], darfFreigeben: false });
    }
  }, [projectId, reportError]);

  useEffect(() => {
    const start = window.setTimeout(() => void laden(), 0);
    return () => window.clearTimeout(start);
  }, [laden]);

  async function run(aktion: () => Promise<void>, fehlertext: string) {
    if (busy) return;
    setBusy(true);
    try {
      await aktion();
    } catch (error) {
      reportError(error, fehlertext);
    } finally {
      setBusy(false);
    }
  }

  function umschalten(id: string) {
    setSichtbar((aktuell) => {
      const next = new Set(aktuell);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function kopieren(wert: string | null, was: string) {
    if (!wert) return;
    try {
      await navigator.clipboard.writeText(wert);
      toast(`✓ ${was} kopiert.`);
    } catch {
      // Ohne Zugriff auf die Zwischenablage (altes Handy, kein HTTPS) bleibt
      // das Aufdecken und Abschreiben – besser als eine Fehlermeldung.
      toast('Kopieren ging nicht – bitte aufdecken und abschreiben.', 'error');
    }
  }

  function anlegen() {
    if (!neu.titel.trim()) {
      toast('⚠️ Bitte eine Bezeichnung angeben, z.B. „Loxone Miniserver".', 'error');
      return;
    }

    void run(async () => {
      await post(`/api/projects/${projectId}/zugaenge`, {
        titel: neu.titel.trim(),
        benutzer: neu.benutzer.trim() || null,
        passwort: neu.passwort || null,
        adresse: neu.adresse.trim() || null,
        notiz: neu.notiz.trim() || null,
      });
      setNeu(LEER);
      setNeuOffen(false);
      await laden();
      toast('✓ Zugang hinterlegt.');
    }, 'Der Zugang konnte nicht gespeichert werden.');
  }

  function speichern(z: Zugang) {
    if (!entwurf.titel.trim()) {
      toast('⚠️ Ohne Bezeichnung geht es nicht.', 'error');
      return;
    }

    void run(async () => {
      await patch(`/api/zugaenge/${z.id}`, {
        titel: entwurf.titel.trim(),
        benutzer: entwurf.benutzer.trim() || null,
        passwort: entwurf.passwort || null,
        adresse: entwurf.adresse.trim() || null,
        notiz: entwurf.notiz.trim() || null,
      });
      setBearbeitet(null);
      await laden();
      toast('✓ Gespeichert.');
    }, 'Der Zugang konnte nicht gespeichert werden.');
  }

  function entfernen(z: Zugang) {
    confirm(
      `„${z.titel}" entfernen? Das Passwort ist danach weg – wenn es sonst `
        + 'nirgends steht, kommt niemand mehr an die Anlage.',
      async () => {
        await del(`/api/zugaenge/${z.id}`);
        await laden();
        toast('🗑️ Entfernt.');
      },
    );
  }

  /** Freigeben oder entziehen – nur für uns. */
  function freigabe(person: Supplier, erlaubt: boolean) {
    void run(async () => {
      await put(`/api/projects/${projectId}/zugaenge`, {
        supplierId: person.id,
        erlaubt,
      });
      await laden();
      // Das Register erscheint bei der Person erst, wenn die Projektdaten neu
      // geladen sind – die Sichtbarkeit hängt daran.
      await reload();
      toast(
        erlaubt
          ? `✓ ${person.name || person.firma} sieht die Zugänge.`
          : `${person.name || person.firma} sieht die Zugänge nicht mehr.`,
      );
    }, 'Die Freigabe konnte nicht geändert werden.');
  }

  if (!daten) {
    return (
      <div className="empty-state">
        <Spinner size={48} />
        <p style={{ marginTop: 12 }}>Lade Zugänge…</p>
      </div>
    );
  }

  const freigegeben = new Set(daten.freigegeben ?? []);
  const firmenGruppen = nachFirmen(detail.suppliers, (s) => s.firma);

  const darfAendern = (z: Zugang) =>
    isAdmin || (session.kind === 'supplier' && z.created_by_supplier_id === session.supplierId);

  return (
    <div className="card">
      <div className="section-head">
        <h2>Passwörter &amp; Zugänge</h2>
      </div>

      <p className="zugang-warnung">
        🔑 Diese Seite sieht nur, wer dafür freigegeben ist – sonst niemand.
        Die Passwörter stehen lesbar in der Datenbank und sind <strong>nicht
        Teil der täglichen Sicherung</strong>: In einem geteilten
        Dokumentenordner haben Anlagenpasswörter nichts verloren.
      </p>

      {/* --- Die Einträge ------------------------------------------------- */}
      {daten.zugaenge.length ? (
        <div className="zugang-liste">
          {daten.zugaenge.map((z) =>
            bearbeitet === z.id ? (
              <div className="zugang-karte bearbeitet" key={z.id}>
                <input
                  className="zugang-feld"
                  value={entwurf.titel}
                  placeholder="Bezeichnung, z.B. Loxone Miniserver"
                  onChange={(e) => setEntwurf({ ...entwurf, titel: e.target.value })}
                  autoFocus
                />
                <div className="zugang-paar">
                  <input
                    className="zugang-feld"
                    value={entwurf.benutzer}
                    placeholder="Benutzer"
                    onChange={(e) => setEntwurf({ ...entwurf, benutzer: e.target.value })}
                  />
                  <input
                    className="zugang-feld"
                    value={entwurf.passwort}
                    placeholder="Passwort"
                    onChange={(e) => setEntwurf({ ...entwurf, passwort: e.target.value })}
                  />
                </div>
                <input
                  className="zugang-feld"
                  value={entwurf.adresse}
                  placeholder="Adresse oder Link, z.B. 192.168.1.50"
                  onChange={(e) => setEntwurf({ ...entwurf, adresse: e.target.value })}
                />
                <input
                  className="zugang-feld"
                  value={entwurf.notiz}
                  placeholder="Notiz (freiwillig)"
                  onChange={(e) => setEntwurf({ ...entwurf, notiz: e.target.value })}
                />
                <div className="zugang-knoepfe">
                  <button
                    type="button"
                    className="btn btn-accent btn-sm"
                    onClick={() => speichern(z)}
                    disabled={busy}
                  >
                    Speichern
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setBearbeitet(null)}
                  >
                    Abbrechen
                  </button>
                </div>
              </div>
            ) : (
              <div className="zugang-karte" key={z.id}>
                <div className="zugang-kopf">
                  <strong className="zugang-titel">{z.titel}</strong>
                  {darfAendern(z) && (
                    <span className="zugang-werkzeuge">
                      <button
                        type="button"
                        className="icon-btn"
                        title="Bearbeiten"
                        onClick={() => {
                          setEntwurf({
                            titel: z.titel,
                            benutzer: z.benutzer ?? '',
                            passwort: z.passwort ?? '',
                            adresse: z.adresse ?? '',
                            notiz: z.notiz ?? '',
                          });
                          setBearbeitet(z.id);
                        }}
                      >
                        ✏️
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        title="Entfernen"
                        onClick={() => entfernen(z)}
                      >
                        🗑️
                      </button>
                    </span>
                  )}
                </div>

                {z.benutzer && (
                  <div className="zugang-zeile">
                    <span className="zugang-name">Benutzer</span>
                    <code className="zugang-wert">{z.benutzer}</code>
                    <button
                      type="button"
                      className="zugang-klein"
                      onClick={() => void kopieren(z.benutzer, 'Benutzer')}
                    >
                      kopieren
                    </button>
                  </div>
                )}

                {z.passwort && (
                  <div className="zugang-zeile">
                    <span className="zugang-name">Passwort</span>
                    {/* Verdeckt, bis jemand hinsieht: nicht gegen den, der
                        hier sein darf, sondern gegen die Schulter daneben. */}
                    <code className="zugang-wert">
                      {sichtbar.has(z.id) ? z.passwort : '••••••••••'}
                    </code>
                    <button
                      type="button"
                      className="zugang-klein"
                      onClick={() => umschalten(z.id)}
                    >
                      {sichtbar.has(z.id) ? 'verbergen' : 'anzeigen'}
                    </button>
                    <button
                      type="button"
                      className="zugang-klein"
                      onClick={() => void kopieren(z.passwort, 'Passwort')}
                    >
                      kopieren
                    </button>
                  </div>
                )}

                {z.adresse && (
                  <div className="zugang-zeile">
                    <span className="zugang-name">Adresse</span>
                    {/^https?:\/\//i.test(z.adresse) ? (
                      <a
                        className="zugang-wert link"
                        href={z.adresse}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {z.adresse}
                      </a>
                    ) : (
                      <code className="zugang-wert">{z.adresse}</code>
                    )}
                    <button
                      type="button"
                      className="zugang-klein"
                      onClick={() => void kopieren(z.adresse, 'Adresse')}
                    >
                      kopieren
                    </button>
                  </div>
                )}

                {z.notiz && <div className="zugang-notiz">{z.notiz}</div>}

                <div className="zugang-fuss">
                  {z.created_by ? `${z.created_by} · ` : ''}
                  {fmtDate(z.created_at)}
                  {z.edited_at && ` · geändert ${fmtDate(z.edited_at)}`}
                </div>
              </div>
            ),
          )}
        </div>
      ) : (
        <div className="empty-state klein">
          <p>Noch kein Zugang hinterlegt.</p>
        </div>
      )}

      {/* --- Neu anlegen --------------------------------------------------- */}
      {neuOffen ? (
        <div className="zugang-karte bearbeitet">
          <input
            className="zugang-feld"
            value={neu.titel}
            placeholder="Bezeichnung, z.B. Loxone Miniserver"
            onChange={(e) => setNeu({ ...neu, titel: e.target.value })}
            autoFocus
          />
          <div className="zugang-paar">
            <input
              className="zugang-feld"
              value={neu.benutzer}
              placeholder="Benutzer"
              onChange={(e) => setNeu({ ...neu, benutzer: e.target.value })}
            />
            <input
              className="zugang-feld"
              value={neu.passwort}
              placeholder="Passwort"
              onChange={(e) => setNeu({ ...neu, passwort: e.target.value })}
            />
          </div>
          <input
            className="zugang-feld"
            value={neu.adresse}
            placeholder="Adresse oder Link, z.B. 192.168.1.50"
            onChange={(e) => setNeu({ ...neu, adresse: e.target.value })}
          />
          <input
            className="zugang-feld"
            value={neu.notiz}
            placeholder="Notiz (freiwillig)"
            onChange={(e) => setNeu({ ...neu, notiz: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') anlegen();
            }}
          />
          <div className="zugang-knoepfe">
            <button
              type="button"
              className="btn btn-accent btn-sm"
              onClick={anlegen}
              disabled={busy}
            >
              Hinterlegen
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setNeu(LEER);
                setNeuOffen(false);
              }}
            >
              Abbrechen
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          className="btn btn-accent btn-sm"
          onClick={() => setNeuOffen(true)}
        >
          + Zugang hinterlegen
        </button>
      )}

      {/* --- Wer darf: nur für uns ----------------------------------------- */}
      {daten.darfFreigeben && (
        <div className="zugang-freigabe">
          <h4 className="zeit-titel">Wer sieht die Zugänge?</h4>
          <p className="zeit-hinweis">
            Wir sehen sie immer. Eine Person hier anzukreuzen heisst: Sie sieht
            alle Passwörter dieses Projekts. Wer nicht angekreuzt ist, sieht das
            Register gar nicht.
          </p>

          {detail.suppliers.length ? (
            firmenGruppen.map((gruppe) => (
              <div className="zeit-firmengruppe" key={gruppe.firma}>
                <div className="zeit-firmengruppe-titel">
                  {gruppe.firma === OHNE_FIRMA ? 'Ohne Firma' : gruppe.firma}
                </div>
                {gruppe.leute.map((s) => (
                  <label className="zeit-haken" key={s.id}>
                    <input
                      type="checkbox"
                      checked={freigegeben.has(s.id)}
                      disabled={busy}
                      onChange={(e) => freigabe(s, e.target.checked)}
                    />
                    <span>{s.name?.trim() || s.firma?.trim() || 'Ohne Namen'}</span>
                  </label>
                ))}
              </div>
            ))
          ) : (
            <p className="zeit-hinweis">
              Diesem Projekt ist noch keine Firma zugeteilt.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
