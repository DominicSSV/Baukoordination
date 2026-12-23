'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { FeedbackProvider, useFeedback } from '@/components/Feedback';
import Sidebar from '@/components/workspace/Sidebar';
import SuppliersTab from '@/components/workspace/SuppliersTab';
import TodosTab from '@/components/workspace/TodosTab';
import FilesTab from '@/components/workspace/FilesTab';
import ActivityTab from '@/components/workspace/ActivityTab';
import MessageModal, { type MessageDraft } from '@/components/workspace/MessageModal';
import FileViewer from '@/components/workspace/FileViewer';
import Spinner from '@/components/Spinner';
import ProjectHeader from '@/components/workspace/ProjectHeader';
import ProfileModal from '@/components/workspace/ProfileModal';
import ScheduleTab from '@/components/workspace/ScheduleTab';
import OffersTab from '@/components/workspace/OffersTab';
import DocumentsTab from '@/components/workspace/DocumentsTab';
import NotificationBell from '@/components/workspace/NotificationBell';
import MyWeek from '@/components/workspace/MyWeek';
import TrashModal from '@/components/workspace/TrashModal';
import StorageModal from '@/components/workspace/StorageModal';
import StorageBadge from '@/components/workspace/StorageBadge';
import ContactsModal from '@/components/workspace/ContactsModal';
import MailTemplatesModal from '@/components/workspace/MailTemplatesModal';
import ProjectInfoTab from '@/components/workspace/ProjectInfoTab';
import NamensWechsel from '@/components/NamensWechsel';
import TimeTab from '@/components/workspace/TimeTab';
import AccessTab from '@/components/workspace/AccessTab';
import MilestonesModal from '@/components/workspace/MilestonesModal';
import SearchModal from '@/components/workspace/SearchModal';
import Avatar from '@/components/Avatar';
import { api, post } from '@/lib/client/api';
import { browserClient } from '@/lib/supabase/browser';
import { APP_HERKUNFT, APP_RECHTE } from '@/lib/branding';
import type { Project, ProjectDetail, SessionInfo } from '@/types';

export type TabKey =
  | 'lieferanten'
  | 'kontakte'
  | 'todos'
  | 'terminplan'
  | 'offerten'
  | 'dokumente'
  | 'dateien'
  | 'zeiterfassung'
  | 'zugaenge'
  | 'aktivitaet';

const REGISTER: TabKey[] = [
  'lieferanten',
  'kontakte',
  'todos',
  'terminplan',
  'offerten',
  'dokumente',
  'dateien',
  'zeiterfassung',
  'zugaenge',
  'aktivitaet',
];

/**
 * Ein geteilter Link führt an die Stelle, um die es geht: /app?p=…&t=…
 *
 * Gelesen wird das einmal beim Aufbau der Ansicht. Ist das Projekt für diese
 * Person nicht freigegeben, steht es gar nicht erst in der Liste – dann bleibt
 * es bei der normalen Startansicht, statt in einen Fehler zu laufen.
 */
function ausLink(projekte: Project[]): { id: string; tab: TabKey } | null {
  if (typeof window === 'undefined') return null;

  const params = new URLSearchParams(window.location.search);
  const id = params.get('p');
  if (!id || !projekte.some((p) => p.id === id)) return null;

  const t = params.get('t');
  const tab = REGISTER.find((r) => r === t);
  return { id, tab: tab ?? 'todos' };
}

/**
 * Die Adresse an die aktuelle Ansicht angleichen.
 *
 * Damit ist ein Neuladen kein Verlust mehr: Wer im Terminplan von Dietikon
 * steht und die Seite neu laedt, steht danach wieder dort. Vorher landete man
 * jedes Mal in der Wochenuebersicht und musste sich zurueckklicken - auf der
 * Baustelle laedt man bei schlechtem Empfang oft neu.
 *
 * replaceState und nicht pushState: Jeder Registerwechsel als eigener Schritt
 * in der Chronik wuerde den Zurueck-Knopf unbrauchbar machen. Man will damit
 * aus der App heraus, nicht durch zwanzig Reiter.
 */
function merkeAnsicht(projektId: string | null, tab: TabKey, woche: boolean) {
  if (typeof window === 'undefined') return;

  const ziel = woche || !projektId ? '/app' : `/app?p=${projektId}&t=${tab}`;
  if (window.location.pathname + window.location.search !== ziel) {
    window.history.replaceState(null, '', ziel);
  }
}

export default function Workspace(props: {
  session: SessionInfo;
  initialProjects: Project[];
}) {
  return (
    <FeedbackProvider>
      <WorkspaceInner {...props} />
    </FeedbackProvider>
  );
}

function WorkspaceInner({
  session,
  initialProjects,
}: {
  session: SessionInfo;
  initialProjects: Project[];
}) {
  const router = useRouter();
  const { toast, reportError } = useFeedback();
  const isAdmin = session.kind === 'admin';

  const [projects, setProjects] = useState<Project[]>(initialProjects);
  const [activeId, setActiveId] = useState<string | null>(
    initialProjects[0]?.id ?? null,
  );
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabKey>(isAdmin ? 'lieferanten' : 'todos');
  const [refreshing, setRefreshing] = useState(false);
  const [message, setMessage] = useState<MessageDraft | null>(null);
  const [viewerFileId, setViewerFileId] = useState<string | null>(null);
  const [zeigeMeilensteine, setZeigeMeilensteine] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  // Startansicht über alle Projekte. Wer sich anmeldet, will zuerst wissen,
  // was ansteht – nicht ein einzelnes Projekt sehen.
  const [zeigeWoche, setZeigeWoche] = useState(true);
  const [zeigePapierkorb, setZeigePapierkorb] = useState(false);
  const [zeigeSpeicher, setZeigeSpeicher] = useState(false);
  const [zeigeKontakte, setZeigeKontakte] = useState(false);
  const [zeigeSuche, setZeigeSuche] = useState(false);
  const [zeigeNachrichten, setZeigeNachrichten] = useState(false);
  // Wird hochgezählt, wenn die Speicherkarte neu rechnen soll – nach dem
  // Schliessen der Übersicht, wo eventuell etwas endgültig entfernt wurde.
  const [speicherStand, setSpeicherStand] = useState(0);
  // Auf dem Handy stecken Speicherkarte, Suche und Neuladen hinter "⋯":
  // sechs Symbole und der Titel passen nebeneinander nicht auf den Schirm.
  const [werkzeugeOffen, setWerkzeugeOffen] = useState(false);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(session.avatarUrl);
  /** Betreff aus einer angetippten Benachrichtigung – die Zeile leuchtet kurz auf. */
  const [hervorheben, setHervorheben] = useState<string | null>(null);

  // Solange ein Projekt gewählt ist, aber noch keine Daten da sind und kein Fehler
  // vorliegt, läuft der Ladezustand – ein eigener State dafür wäre nur redundant.
  const loading = Boolean(activeId) && !detail && !detailError;

  const loadDetail = useCallback(
    async (projectId: string, silent = false) => {
      try {
        const { detail: loaded } = await api<{ detail: ProjectDetail }>(
          `/api/projects/${projectId}`,
        );
        setDetail(loaded);
        setDetailError(null);
      } catch (error) {
        const text =
          error instanceof Error
            ? error.message
            : 'Das Projekt konnte nicht geladen werden.';
        // Beim ersten Laden ersetzt die Fehlermeldung den Inhalt, beim Aktualisieren
        // bleibt der bisherige Stand stehen und der Toast weist auf das Problem hin.
        if (!silent) setDetailError(text);
        reportError(error, 'Das Projekt konnte nicht geladen werden.');
      }
    },
    [reportError],
  );

  useEffect(() => {
    if (!activeId) return;
    let cancelled = false;

    void (async () => {
      const { detail: loaded } = await api<{ detail: ProjectDetail }>(
        `/api/projects/${activeId}`,
      ).catch((error: unknown) => {
        if (!cancelled) {
          setDetailError(
            error instanceof Error
              ? error.message
              : 'Das Projekt konnte nicht geladen werden.',
          );
        }
        return { detail: null };
      });

      if (!cancelled && loaded) {
        setDetail(loaded);
        setDetailError(null);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeId]);

  // Geteilter Link und Wiederkehr nach dem Neuladen: erst nach dem ersten
  // Aufbau auswerten, sonst wichen Server- und Browserfassung voneinander ab
  // (auf dem Server gibt es keine Adresszeile).
  //
  // Die Parameter bleiben jetzt bewusst stehen. Frueher wurden sie geleert,
  // damit ein spaeteres Neuladen nicht zurueckspringt - genau das Zurueck-
  // springen ist aber erwuenscht: Wer neu laedt, will da weitermachen, wo er
  // war.
  useEffect(() => {
    const sprung = ausLink(initialProjects);
    if (!sprung) return;

    const id = setTimeout(() => {
      setZeigeWoche(false);
      setActiveId(sprung.id);
      setTab(sprung.tab);
    }, 0);
    return () => clearTimeout(id);
  }, [initialProjects]);

  // Ab jetzt die Adresse mitfuehren, damit sie jederzeit die Ansicht abbildet.
  useEffect(() => {
    merkeAnsicht(activeId, tab, zeigeWoche);
  }, [activeId, tab, zeigeWoche]);

  const reload = useCallback(async () => {
    if (activeId) await loadDetail(activeId, true);
  }, [activeId, loadDetail]);

  async function refresh() {
    if (!activeId) return;
    setRefreshing(true);
    try {
      await loadDetail(activeId, true);
    } finally {
      setRefreshing(false);
    }
  }

  function selectProject(id: string) {
    setZeigeWoche(false);
    if (id === activeId) return;
    setActiveId(id);
    setDetail(null);
    setDetailError(null);
    setTab(isAdmin ? 'lieferanten' : 'todos');
  }

  /**
   * Aus einer Benachrichtigung heraus: Projekt öffnen und gleich das Register
   * zeigen, in dem der Vorgang steht. Ohne das landete man auf der Startseite
   * des Projekts und müsste selbst suchen.
   */
  function openFromNotification(id: string, ziel: TabKey, betreff?: string | null) {
    setZeigeWoche(false);
    if (id !== activeId) {
      setActiveId(id);
      setDetail(null);
      setDetailError(null);
    }
    setTab(ziel);
    // Die Aufgabe kurz aufleuchten lassen. Ohne das landet man zwar im
    // richtigen Register, sucht aber in einer Liste von dreissig Zeilen die
    // eine, um die es ging.
    setHervorheben(betreff ?? null);
  }

  /** Nach dem Umbenennen: Liste und geöffnetes Projekt gleichziehen. */
  function renameProject(updated: Project) {
    setProjects((current) =>
      current.map((p) => (p.id === updated.id ? updated : p)),
    );
    setDetail((current) =>
      current && current.project.id === updated.id
        ? { ...current, project: updated }
        : current,
    );
  }

  /** Nach dem Duplizieren: neues Projekt aufnehmen und direkt öffnen. */
  /**
   * Nach dem Löschen: Projekt aus der Liste nehmen und zur Übersicht wechseln.
   * Auf dem gelöschten Projekt stehen zu bleiben ergäbe eine Ansicht, deren
   * Inhalt es nicht mehr gibt.
   */
  function removeProject(id: string) {
    setProjects((current) => current.filter((p) => p.id !== id));
    setActiveId(null);
    setDetail(null);
    setDetailError(null);
    setZeigeWoche(true);
  }

  function addProject(created: Project) {
    setProjects((current) => [...current, created]);
    setActiveId(created.id);
    setDetail(null);
    setDetailError(null);
    setTab(isAdmin ? 'lieferanten' : 'todos');
  }

  async function createProject(name: string, ort: string) {
    const { project } = await post<{ project: Project }>('/api/projects', { name, ort });
    setProjects((current) => [...current, project]);
    setActiveId(project.id);
    setDetail(null);
    setDetailError(null);
    setTab('lieferanten');
    toast(`✓ Projekt „${project.name}“ angelegt.`);
  }

  async function logout() {
    try {
      if (session.kind === 'supplier') {
        await post('/api/supplier/logout');
      } else {
        await browserClient().auth.signOut();
      }
      router.replace(session.kind === 'supplier' ? '/' : '/admin');
      router.refresh();
    } catch (error) {
      reportError(error, 'Abmelden fehlgeschlagen.');
    }
  }

  const openTodos = detail?.todos.filter((t) => !t.done).length ?? 0;
  const firmaAnzeige =
    session.firma?.trim() && session.firma.trim().toLowerCase() !== session.name.trim().toLowerCase()
      ? session.firma.trim()
      : null;
  const offerten = detail?.files.filter((f) => f.offer_folder).length ?? 0;
  const dokumente = detail?.files.filter((f) => f.document_folder).length ?? 0;

  /**
   * Das Register "Zeiterfassung" erscheint nicht für alle.
   *
   * Wir sehen es immer – wir müssen ja freigeben können. Ein Lieferant nur,
   * wenn er für dieses Projekt freigeschaltet ist. Ein Register, das beim
   * Anklicken "nicht freigegeben" sagt, ist schlechter als keines: Es
   * verrät, dass es andere gibt, die im Stundenlohn arbeiten.
   *
   * Ohne Migration 0048 ist die Liste leer – dann sehen nur wir das Register,
   * und dort steht, was fehlt.
   */
  /**
   * Das Register "Passwörter & Zugänge" sieht nur, wer freigegeben ist.
   *
   * Wir immer – wir müssen ja freigeben können. Eine Person von aussen nur,
   * wenn sie für dieses Projekt angekreuzt ist. Für alle anderen ist das
   * Register nicht vorhanden: Eines, das beim Anklicken "keine Berechtigung"
   * sagt, verrät immerhin, dass es hier Passwörter gibt.
   */
  const zugangSichtbar =
    isAdmin ||
    (session.kind === 'supplier' &&
      (detail?.zugaenge ?? []).includes(session.supplierId));

  const zeitSichtbar =
    isAdmin ||
    (session.kind === 'supplier' &&
      (detail?.zeiterfassung ?? []).includes(session.supplierId));

  return (
    <div className="app-shell">
      {/* Einmal je Sitzung: das alte Logo wird zum neuen. */}
      <NamensWechsel />

      {isAdmin && !session.rlsEnforced && (
        <div className="storage-warning">
          ⚠️ SUPABASE_JWT_SECRET fehlt – die Lieferanten-Zugriffe werden nur von der App
          geprüft, nicht zusätzlich von der Datenbank (RLS). Siehe README.md.
        </div>
      )}

      <div className="topbar">
        <div className="brand">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="brand-logo" src="/logo.png" alt="Swiss Sustainable Ventures AG" />
          <div className="brand-titles">
            {/* Auf dem Handy bleibt nur "Baukoordination" stehen – für den
                Firmennamen ist neben Glocke und Bild kein Platz. */}
            <div className="brand-name">
              Baukoordination
              <span className="brand-firma"> – Swiss Sustainable Ventures AG</span>
            </div>
            <div className="brand-sub">Projekte · Lieferanten · To-Dos · Dateien</div>
          </div>
        </div>

        {/* Auf dem Handy bleibt rechts nur das Personen-Symbol und ein kleiner
            Abmelde-Knopf – Name und Funktion würden dem Firmennamen den Platz
            nehmen, den er für eine einzige Zeile braucht. */}
        <div className="me-badge">
          {/* Auf dem Handy gibt es kein Menü mit "Seite neu laden", wenn gerade
              kein Projekt offen ist – deshalb steht der Knopf immer hier. */}
          <button
            type="button"
            className="topbar-icon topbar-mehr"
            onClick={() => setWerkzeugeOffen((o) => !o)}
            title="Werkzeuge"
            aria-label="Werkzeuge"
            aria-expanded={werkzeugeOffen}
          >
            <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="5" cy="12" r="1.9" fill="currentColor" />
              <circle cx="12" cy="12" r="1.9" fill="currentColor" />
              <circle cx="19" cy="12" r="1.9" fill="currentColor" />
            </svg>
          </button>

          <div
            className={`topbar-werkzeuge ${werkzeugeOffen ? 'offen' : ''}`}
            onClick={() => setWerkzeugeOffen(false)}
          >
          {isAdmin && (
            <StorageBadge
              stand={speicherStand}
              onOeffnen={() => setZeigeSpeicher(true)}
            />
          )}

          <button
            type="button"
            className="topbar-icon"
            onClick={() => setZeigeSuche(true)}
            title="Suchen"
            aria-label="Suchen"
          >
            <svg
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
          </button>

          </div>

          <NotificationBell
            istAdmin={isAdmin}
            werBinIch={
              session.kind === 'admin' ? session.userId : session.supplierId
            }
            onOpenProject={openFromNotification}
          />

          {/* Neu laden steht bewusst hier draussen und nicht bei den Werkzeugen
              hinter "⋯". Auf der Baustelle ist das der meistgebrauchte Knopf
              überhaupt – wer bei schlechtem Empfang nachladen will, soll dafür
              kein Menü öffnen müssen. Direkt links vom eigenen Bild, wo der
              Daumen ohnehin liegt. */}
          <button
            type="button"
            className="topbar-icon topbar-neuladen"
            onClick={() => window.location.reload()}
            title="App neu laden"
            aria-label="App neu laden"
          >
            <svg
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M21 12a9 9 0 1 1-2.64-6.36" />
              <path d="M21 3v6h-6" />
            </svg>
          </button>

          <button
            type="button"
            className="me-avatar"
            onClick={() => setShowProfile(true)}
            title="Mein Profil"
            aria-label="Mein Profil"
          >
            <Avatar url={avatarUrl} name={session.name} size={26} />
          </button>
          {/* Immer mit Firma: auf der Baustelle sind mehrere Firmen unterwegs. */}
          <span className="me-text">
            {session.name}
            {firmaAnzeige && <span style={{ opacity: 0.6 }}> ({firmaAnzeige})</span>}
          </span>
          <button type="button" onClick={logout} aria-label="Abmelden" title="Abmelden">
            <span className="me-logout-text">abmelden</span>
            <span className="me-logout-icon" aria-hidden="true">
              ⏻
            </span>
          </button>
        </div>
      </div>

      <div className="layout">
        <Sidebar
          projects={projects}
          activeId={zeigeWoche ? null : activeId}
          wocheAktiv={zeigeWoche}
          onWoche={() => setZeigeWoche(true)}
          isAdmin={isAdmin}
          onSelect={selectProject}
          onCreate={createProject}
          onReordered={setProjects}
          onPapierkorb={() => setZeigePapierkorb(true)}
          onKontakte={() => setZeigeKontakte(true)}
          onNachrichten={() => setZeigeNachrichten(true)}
        />

        <div className="content">
          {zeigeWoche ? (
            <MyWeek
              admins={detail?.admins ?? []}
              suppliers={detail?.suppliers ?? []}
              onOpenProject={(id) => openFromNotification(id, 'todos')}
            />
          ) : loading ? (
            <div className="empty-state">
              <Spinner size={56} />
              <p style={{ marginTop: 14 }}>Lade Daten…</p>
            </div>
          ) : detailError && !detail ? (
            <div className="empty-state">
              <h3>Projekt konnte nicht geladen werden</h3>
              <p style={{ maxWidth: 460 }}>{detailError}</p>
              <button
                type="button"
                className="btn btn-accent"
                style={{ marginTop: 14 }}
                onClick={refresh}
              >
                Erneut versuchen
              </button>
            </div>
          ) : !activeId || !detail ? (
            <div className="empty-state">
              <h3>{projects.length ? 'Kein Projekt ausgewählt' : 'Noch keine Projekte'}</h3>
              <p>
                {projects.length
                  ? 'Wähle links ein Projekt aus.'
                  : isAdmin
                    ? 'Leg links dein erstes Projekt an, z.B. „Tägerwilen“.'
                    : 'Dir wurde noch kein Projekt zugewiesen. Bitte wende dich an die Swiss Sustainable Ventures AG.'}
              </p>
            </div>
          ) : (
            <>
              <ProjectHeader
                project={detail.project}
                isAdmin={isAdmin}
                refreshing={refreshing}
                onRefresh={refresh}
                onRenamed={renameProject}
                onDuplicated={addProject}
                onDeleted={removeProject}
                onMeilensteine={() => setZeigeMeilensteine(true)}
              />

              {zeigeMeilensteine && (
                <MilestonesModal
                  project={detail.project}
                  onClose={() => setZeigeMeilensteine(false)}
                  onUebernommen={reload}
                />
              )}

              <div className="tabs">
                {isAdmin && (
                  <button
                    type="button"
                    className={`tab-btn ${tab === 'lieferanten' ? 'active' : ''}`}
                    onClick={() => setTab('lieferanten')}
                  >
                    Lieferanten <span className="tab-count">{detail.accessIds.length}</span>
                  </button>
                )}
                <button
                  type="button"
                  className={`tab-btn ${tab === 'kontakte' ? 'active' : ''}`}
                  onClick={() => setTab('kontakte')}
                >
                  Projektinfos
                </button>
                <button
                  type="button"
                  className={`tab-btn ${tab === 'todos' ? 'active' : ''}`}
                  onClick={() => setTab('todos')}
                >
                  To-Dos <span className="tab-count">{openTodos}</span>
                </button>
                <button
                  type="button"
                  className={`tab-btn ${tab === 'terminplan' ? 'active' : ''}`}
                  onClick={() => setTab('terminplan')}
                >
                  Terminplan{' '}
                  <span className="tab-count">{detail.schedule.length}</span>
                </button>
                <button
                  type="button"
                  className={`tab-btn ${tab === 'offerten' ? 'active' : ''}`}
                  onClick={() => setTab('offerten')}
                >
                  {/* Der Name ist lang; auf dem Handy kuerzt ihn das CSS auf
                      "Auftragsbest. & Nachtr." statt umzubrechen. */}
                  <span className="tab-lang">Auftragsbestätigungen &amp; Nachträge</span>
                  <span className="tab-kurz">Aufträge &amp; Nachträge</span>{' '}
                  <span className="tab-count">{offerten}</span>
                </button>
                <button
                  type="button"
                  className={`tab-btn ${tab === 'dokumente' ? 'active' : ''}`}
                  onClick={() => setTab('dokumente')}
                >
                  Dokumente <span className="tab-count">{dokumente}</span>
                </button>
                <button
                  type="button"
                  className={`tab-btn ${tab === 'dateien' ? 'active' : ''}`}
                  onClick={() => setTab('dateien')}
                >
                  Dateien <span className="tab-count">{detail.files.length}</span>
                </button>
                {/* Zeiterfassung sieht nur, wer sie auch benutzen darf.
                    Wer pauschal offeriert hat, geht sie nichts an - und ein
                    Register, das beim Anklicken "nicht freigegeben" sagt, ist
                    schlechter als keines. */}
                {zeitSichtbar && (
                  <button
                    type="button"
                    className={`tab-btn ${tab === 'zeiterfassung' ? 'active' : ''}`}
                    onClick={() => setTab('zeiterfassung')}
                  >
                    Zeiterfassung
                  </button>
                )}
                {zugangSichtbar && (
                  <button
                    type="button"
                    className={`tab-btn ${tab === 'zugaenge' ? 'active' : ''}`}
                    onClick={() => setTab('zugaenge')}
                  >
                    Passwörter &amp; Zugänge
                  </button>
                )}
                <button
                  type="button"
                  className={`tab-btn ${tab === 'aktivitaet' ? 'active' : ''}`}
                  onClick={() => setTab('aktivitaet')}
                >
                  Aktivität <span className="tab-count">{detail.activity.length}</span>
                </button>
              </div>

              {tab === 'lieferanten' && isAdmin && (
                <SuppliersTab
                  detail={detail}
                  reload={reload}
                  onMessage={setMessage}
                />
              )}
              {tab === 'todos' && (
                <TodosTab
                  hervorheben={hervorheben}
                  onHervorgehoben={() => setHervorheben(null)}
                  session={session}
                  detail={detail}
                  reload={reload}
                  onOpenFile={setViewerFileId}
                />
              )}
              {tab === 'terminplan' && (
                <ScheduleTab
                  detail={detail}
                  session={session}
                  isAdmin={isAdmin}
                  reload={reload}
                />
              )}
              {tab === 'offerten' && (
                <OffersTab
                  detail={detail}
                  session={session}
                  isAdmin={isAdmin}
                  reload={reload}
                  onOpenFile={setViewerFileId}
                />
              )}
              {tab === 'dokumente' && (
                <DocumentsTab
                  detail={detail}
                  session={session}
                  isAdmin={isAdmin}
                  reload={reload}
                  onOpenFile={setViewerFileId}
                />
              )}
              {tab === 'dateien' && (
                <FilesTab
                  detail={detail}
                  session={session}
                  isAdmin={isAdmin}
                  reload={reload}
                  onOpenFile={setViewerFileId}
                />
              )}
              {tab === 'kontakte' && (
                <ProjectInfoTab detail={detail} isAdmin={isAdmin} reload={reload} />
              )}
              {tab === 'zeiterfassung' && zeitSichtbar && (
                <TimeTab
                  detail={detail}
                  session={session}
                  isAdmin={isAdmin}
                  reload={reload}
                />
              )}
              {tab === 'zugaenge' && zugangSichtbar && (
                <AccessTab
                  detail={detail}
                  session={session}
                  isAdmin={isAdmin}
                  reload={reload}
                />
              )}
              {tab === 'aktivitaet' && (
                <ActivityTab
                  detail={detail}
                  isAdmin={isAdmin}
                  reload={reload}
                  onMessage={setMessage}
                />
              )}
            </>
          )}

          {/* Ganz unten, nach allem anderen: Wer bis hierhin scrollt, sieht,
              von wem die App stammt. Steht im Inhaltsbereich und nicht im
              Aussenrahmen, damit sie mitscrollt statt zu kleben – eine
              Fusszeile, die immer im Bild steht, nimmt der Baustelle Platz
              weg, den sie für die Arbeit braucht. */}
          <footer className="app-fuss">
            {APP_HERKUNFT} {APP_RECHTE}
          </footer>
        </div>
      </div>

      {showProfile && (
        <ProfileModal
          session={session}
          avatarUrl={avatarUrl}
          onAvatarChange={(url) => {
            setAvatarUrl(url);
            // Damit das neue Bild auch in Listen erscheint, in denen es vorkommt.
            void reload();
          }}
          onClose={() => setShowProfile(false)}
        />
      )}

      {zeigePapierkorb && (
        <TrashModal onClose={() => setZeigePapierkorb(false)} onChanged={reload} />
      )}

      {zeigeSpeicher && (
        <StorageModal
          onClose={() => {
            setZeigeSpeicher(false);
            setSpeicherStand((n) => n + 1);
          }}
        />
      )}

      {zeigeSuche && (
        <SearchModal
          onClose={() => setZeigeSuche(false)}
          onOeffnen={(id, ziel) => {
            if (id) openFromNotification(id, ziel);
            else if (activeId) openFromNotification(activeId, ziel);
          }}
        />
      )}

      {zeigeNachrichten && (
        <MailTemplatesModal onClose={() => setZeigeNachrichten(false)} />
      )}

      {zeigeKontakte && (
        <ContactsModal onClose={() => setZeigeKontakte(false)} onChanged={reload} />
      )}

      {message && <MessageModal draft={message} onClose={() => setMessage(null)} />}
      {/* Ohne geladenes Projekt gibt es auch keine Datei zum Öffnen – die
          Bedingung hält zugleich den Typ sauber. */}
      {viewerFileId && detail && (
        <FileViewer
          fileId={viewerFileId}
          detail={detail}
          session={session}
          isAdmin={isAdmin}
          reload={reload}
          onClose={() => setViewerFileId(null)}
        />
      )}
    </div>
  );
}
