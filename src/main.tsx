import { Component, StrictMode, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ArtView } from './ArtView.tsx';
import { BlueprintView } from './BlueprintView.tsx';
import { DataView } from './DataView.tsx';
import { Backups, Details, Export, Game, Play, Start, Translate, playHere, type PlayStart } from './Dialogs.tsx';
import { FestivalView } from './FestivalView.tsx';
import { PeopleView } from './PeopleView.tsx';
import { QuestView } from './QuestView.tsx';
import { SceneView } from './SceneView.tsx';
import { WorldView } from './WorldView.tsx';
import { S, canRedo, canUndo, flush, notify, openProject, readStatus, redo, reopen, toast, touch, undo, unsaved, useStore, type Season, type View } from './store.ts';
import { Ask } from './ui.tsx';
import './styles.css';

const VIEWS: [View, string, () => ReactNode][] = [['world', 'World', () => <WorldView />], ['data', 'Items and data', () => <DataView />], ['people', 'People', () => <PeopleView />], ['quests', 'Quests', () => <QuestView />], ['scenes', 'Cutscenes', () => <SceneView />], ['festivals', 'Festivals', () => <FestivalView />], ['blueprints', 'Blueprints', () => <BlueprintView />], ['art', 'Art', () => <ArtView />]];
type Window = 'export' | 'mod' | 'play' | 'backups' | 'translate' | 'game';

/** Keeps one broken screen from taking the whole editor, and any unsaved work, down with it. */
class Safe extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() { return this.state.error ? <div className="empty"><div><p>Something on this screen went wrong: {this.state.error.message}</p><p className="note">Your work is still here. Try again, or press Undo first.</p><button className="primary" onClick={() => this.setState({ error: null })}>Try again</button></div></div> : this.props.children; }
}
function App() {
  useStore(); const [ready, setReady] = useState(false), [dialog, setDialog] = useState<Window | null>(null), [from, setFrom] = useState<PlayStart | undefined>(), close = () => setDialog(null);
  useEffect(() => { void readStatus().catch(() => {}); void (async () => { const last = localStorage.getItem('project'); if (last) await openProject(last).catch(() => localStorage.removeItem('project')); setReady(true); })(); }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's' && S.project) { e.preventDefault(); void flush().then(() => toast('Saved. The editor also saves by itself as you work.'), err => toast((err as Error).message)); return; } if (!(e.metaKey || e.ctrlKey) || !/^[zy]$/i.test(e.key) || /INPUT|TEXTAREA/.test((e.target as HTMLElement).tagName) || document.querySelector('dialog[open]') || !S.project) return; e.preventDefault(); if (e.shiftKey || /y/i.test(e.key)) redo(); else undo(); };
    const leave = (e: BeforeUnloadEvent) => { if (S.project && unsaved()) { void flush().catch(() => {}); e.preventDefault(); } }, play = () => { setFrom(undefined); setDialog('play'); };
    addEventListener('keydown', key); addEventListener('beforeunload', leave); addEventListener('open-play', play); return () => { removeEventListener('keydown', key); removeEventListener('beforeunload', leave); removeEventListener('open-play', play); };
  }, []);
  if (!ready) return <div className="empty">Loading the valley…</div>; if (!S.project) return <><Start />{S.toast && <div className="toast" role="status">{S.toast}</div>}{S.ask && <Ask />}</>;
  const running = S.run && /starting|ready/.test(S.run.state), playing = running && S.run!.mode === 'play';
  return <div className="app"><header className="top"><button className="mod" title="Mod details" onClick={() => setDialog('mod')}>{S.project.name}</button><nav>{VIEWS.map(([v, n]) => <button key={v} className={S.view === v ? 'on' : ''} disabled={!!S.pick} onClick={() => { S.view = v; notify(); }}>{n}</button>)}</nav>
    <div className="right"><span className={'save ' + S.save} role="status" title={S.saveError}>{S.save === 'saved' ? 'Saved' : S.save === 'saving' ? 'Saving…' : 'Not saved'}</span>{S.save === 'error' && !S.conflict && <button onClick={() => void flush().catch(() => {})}>Try again</button>}<button disabled={!canUndo()} onClick={undo}>Undo</button><button disabled={!canRedo()} onClick={redo}>Redo</button><select aria-label="Season" value={S.season} onChange={e => { S.season = e.target.value as Season; notify(); }}><option value="spring">Spring</option><option value="summer">Summer</option><option value="fall">Fall</option><option value="winter">Winter</option></select><button className={playing ? 'live' : ''} disabled={!!S.pick} onClick={() => { setFrom(playHere()); setDialog('play'); }}>{playing ? 'Playing' : 'Play'}</button><button className="primary" onClick={() => setDialog('export')}>Make mod</button></div></header>
    <div className="screen">{(S.save === 'error' || S.notes.length > 0 || S.project.unchecked) && <div className="banner" role="alert">{S.project.unchecked && <p>This mod came from a file and has its own C# in it, which can do anything on your computer once the mod runs. Read it under Blueprints, and allow it only if you trust whoever wrote it. Until then, Play and Make mod won't work.<button onClick={() => { S.view = 'blueprints'; notify(); }}>Show blueprints</button><button onClick={() => { delete S.project!.unchecked; touch(); }}>Allow this C#</button></p>}{S.save === 'error' && <p>{S.saveError}{S.conflict && <button onClick={() => void reopen()}>Open the newest version</button>}</p>}{S.notes.map(n => <p key={n}>{n}</p>)}{S.notes.length > 0 && <button onClick={() => { S.notes = []; notify(); }}>OK</button>}</div>}
      <Safe key={S.view}>{VIEWS.find(([v]) => v === S.view)![2]()}</Safe></div>
    {dialog === 'export' && <Export close={close} />}{dialog === 'mod' && <Details close={close} go={setDialog} />}{dialog === 'play' && <Play close={close} start={from} />}{dialog === 'backups' && <Backups id={S.project.id} close={close} />}{dialog === 'translate' && <Translate close={close} />}{dialog === 'game' && <Game close={close} />}{S.ask && <Ask />}{S.toast && <div className="toast" role="status">{S.toast}</div>}</div>;
}
const box = document.getElementById('root')! as HTMLElement & { app?: ReturnType<typeof createRoot> };
(box.app ??= createRoot(box)).render(<StrictMode><App /></StrictMode>);
