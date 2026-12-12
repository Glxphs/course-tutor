import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, enc, followJob, JobEvent, startAndFollow, updateJob } from '../lib/api';
import { emptyDoc, exportPNGs, InkDoc, isEmptyDoc } from '../lib/ink';
import { activeDoc, answerParts, Answers, Draft, inlineDefault, partMode, preferredMode, reviewAnswer, sheetTemplate } from '../lib/answers';
import { HintArea } from './HintArea';
import { useLocation } from 'react-router-dom';
import { PanelRightClose, PanelRightOpen, RotateCcw, X as Dismiss } from 'lucide-react';
import { usesSplitDraft } from '../lib/answers';
import { Circle, CircleCheck, CircleDashed, ArrowDownToLine } from 'lucide-react';
import { readDraft, writeDraft } from '../lib/drafts';
import { nextHintLevel, hintLevels as levels } from '../lib/hintLevels.js';
import { ModePicker, PartAnswers, PartFeedback, PartGrade } from './PartAnswers';
import { InkCanvas, InkHandle } from './InkCanvas';
import { ErrorBox, JobStatus, MathMarkdown } from './Common';
import { Icon } from './Icon';
import { ArrowRight, BookOpen, ClipboardPenLine, MessagesSquare, NotebookPen, PanelLeft, SendHorizontal, ListChecks, ClipboardCheck } from 'lucide-react';
import { QuickQuiz, Quiz, prepareQuizzesByDefault } from './QuickQuiz';
import { SectionCheck, SectionOverview, useSectionChecks } from './SectionChecks';
import { StudyPanel, TutorialReader, useStudyTools } from './StudyTools';
import { AnswerCheckDialog, Challenge, GradeReview, type MissingAnswer, TranscriptionDialog } from './GradeReview';
import { ScanText } from 'lucide-react';
import { Library, StickyNote } from 'lucide-react';
import { useShortcuts } from '../lib/shortcuts';
import { getFocus } from '../lib/tutorFocus';
import { DraftPage } from './DraftPage';

const tabs = [
  { id: 'reading', name: 'Read', icon: BookOpen },
  { id: 'quiz', name: 'Check', icon: ListChecks },
  { id: 'exercise', name: 'Exercise', icon: ClipboardPenLine },
  { id: 'review', name: 'Feedback', icon: ClipboardCheck },
] as const;
type LessonTab = typeof tabs[number]['id'];

export type Grade = {
  challenge?: Challenge; transcriptionReviewed?: boolean;
  attemptId?: string; parts?: PartGrade[];
  transcriptionMd: string; schemeSource: 'official' | 'prepared' | 'ai'; solutionMd: string;
  criteria: { point: string; awarded: number; max: number; comment: string }[];
  marksAwarded: number; maxMarks: number; feedbackMd: string; misconceptions: string[]; masteryEstimate: number; hintsUsed?: number;
};
type Hint = { hintMd:string; observedWork:string; stage?:string; partIndex?:number; partLabel?:string; at?:string };
type PendingChat = {jobId:string; message:string; hintAt?:string};
type HintRequest = {jobId:string; partIndex?:number; work?:'image'|'text'|'none'};
type FailedHint = HintRequest & {kind?:string; message?:string};
type FailedGrade = {jobId:string; kind:string; pages:number; reviewed:boolean};
export type PublicItem = {
  ref: string; type: 'L' | 'B' | 'G'; title?: string; chapterId: string; subtopicIds: string[]; promptMd: string; marks: number | null;
  figures: { docId: string; page: number; saved?: boolean }[]; difficulty?: number; mode?: string; answerTemplateSvg?: string; templateStatus?: 'pending' | 'ready';
  hintsGiven: Hint[]; chat: { role: 'user' | 'assistant'; text: string; hintAt?:string }[]; attempts: number; lastGrade: Grade | null;
  pendingChat?: PendingChat;
  pendingHint?: HintRequest;
  failedHint?: FailedHint;
  pendingGrade?: string;
  failedGrade?: FailedGrade;
};

type Props = {
  courseId: string;
  itemRef: string;
  item?: PublicItem;              // pass when already loaded
  before?: ReactNode;             // e.g. the tutorial
  tutorial?: string;
  heading?: ReactNode;
  allowHints?: boolean;
  questionNumber?: number;
  flushRef?: React.MutableRefObject<(() => Promise<void>) | null>;
  marking?: boolean;
  deferred?: boolean;
  exam?: boolean;
  onWaiting?: (waiting: boolean) => void;
  showChat?: boolean;
  onGraded?: (g: Grade) => void;
  footer?: (g: Grade | null) => ReactNode;
};

function useSplit() {
  const [left, setLeft] = useState(() => { try { return Number(localStorage.getItem('split')) || 52; } catch { return 52; } });
  const drag = (e: React.PointerEvent) => {
    const el = (e.currentTarget.parentElement as HTMLElement);
    const rect = el.getBoundingClientRect();
    const move = (ev: PointerEvent) => { const v = Math.max(28, Math.min(72, ((ev.clientX - rect.left) / rect.width) * 100)); setLeft(v); try { localStorage.setItem('split', String(Math.round(v))); } catch { /* ignore */ } };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); document.body.classList.remove('dragging'); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
    document.body.classList.add('dragging');
  };
  return { left, drag };
}

import { StudyMenu } from './StudyMenu';
import { generatedPrompt } from '../lib/generatedPrompt';

export function WorkArea({ courseId, itemRef, item: given, before, tutorial, heading, allowHints = true, showChat = false, onGraded, footer, flushRef, marking, deferred, onWaiting, exam, questionNumber }: Props) {
  const base = `/api/courses/${courseId}/items/${enc(itemRef)}`;
  const route = useLocation();
  const [rawItem, setItem] = useState<PublicItem | null>(given || null);
  // Existing local servers can still return the original saved prompt.
  const item = useMemo(() => rawItem && rawItem.type !== 'B' ? {...rawItem,promptMd:generatedPrompt(rawItem.promptMd,rawItem.marks)} : rawItem,[rawItem]);
  const template = useMemo(() => item?.answerTemplateSvg || sheetTemplate(item?.promptMd || ''), [item?.answerTemplateSvg, item?.promptMd]);
  const [draft, setDraft] = useState<InkDoc>();
  const [answers, setAnswers] = useState<Answers>();
  const latest = useRef<Draft>(emptyDoc());
  const inline = !!answers && answers.mode !== 'sheet';
  const [busy, setBusy] = useState<null | 'hint' | 'grade' | 'transcribe'>(null);
  const [hintLevels,setHintLevels] = useState<Record<number,string>>({});
  const [hintTarget,setHintTarget] = useState<number>();
  const [hintSheet,setHintSheet] = useState<{ref:string; index:number; image:string}>();
  const [answerCheck,setAnswerCheck]=useState<{checkingWriting:boolean; missing:MissingAnswer[]}>();
  const legacySplit = usesSplitDraft(answers);
  const parts=useMemo(()=>item ? answerParts(item.promptMd,item.answerTemplateSvg,legacySplit) : [],[item?.promptMd,item?.answerTemplateSvg,legacySplit]);
  const partStatus=useMemo(()=>{
    const states: ('empty'|'partial'|'answered')[]=[];
    if (inline && draft && answers && parts.length>1) reviewAnswer({...draft,answers},parts,states);
    return states;
  },[draft,answers,inline,parts]);
  const perPart=parts.length>1 && !exam && (allowHints || item?.hintsGiven.some(h=>h.partIndex !== undefined));
  const [transcript,setTranscript] = useState<{ initial:string; images:string[]; strokes:InkDoc } | null>(null);
  const [events, setEvents] = useState<JobEvent[]>([]);
  const [lastAction, setLastAction] = useState<'grade' | 'hint'>('grade');
  const [error, setError] = useState<{ message: string; kind?: string; retry?: () => void } | null>(null);
  const [grade, setGrade] = useState<Grade | null>(given?.lastGrade || null);
  const [showSolution, setShowSolution] = useState(false);
  const ink = useRef<InkHandle>(null);
  const saveTimer = useRef<number | undefined>(undefined);
  const dirty = useRef(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const { left, drag } = useSplit();
  const feedbackRef = useRef<HTMLDivElement>(null);
  const [tplState, setTplState] = useState<'idle' | 'working' | 'failed'>('idle');
  const [tab, setTab] = useState<LessonTab>(before ? 'reading' : 'exercise');
  const [quiz, setQuiz] = useState<Quiz>();
  const reading = tab !== 'exercise';
  const [chatting, setChatting] = useState(!!before && showChat);
  const [mobileTools, setMobileTools] = useState(false);
  const tutorInput = useRef<HTMLTextAreaElement>(null);
  const hintDraftKey = `tutor-hint:${courseId}:${itemRef}`;
  const [attachedAt,setAttachedAt] = useState<string | undefined>(()=>{
    try { return sessionStorage.getItem(hintDraftKey) || undefined; } catch { return undefined; }
  });
  const attach = (at?:string) => {
    setAttachedAt(at);
    try {
      if (at) sessionStorage.setItem(hintDraftKey,at);
      else sessionStorage.removeItem(hintDraftKey);
    } catch { /* Keep the selection in memory. */ }
  };
  const [collapsed,setCollapsed]=useState(()=>{
    try { return localStorage.getItem('tutor-collapsed')==='yes'; } catch { return false; }
  });
  // While answering part by part, the answers need the room: the tutor stays closed until asked for.
  const writing = inline && tab === 'exercise';
  const [exerciseTools,setExerciseTools]=useState(false);
  const togglePanel=(hide:boolean)=>{
    if (writing) { setExerciseTools(!hide); return; }
    setCollapsed(hide);
    try { localStorage.setItem('tutor-collapsed',hide?'yes':'no'); } catch { /* Session only. */ }
  };
  const revealTools=()=>{
    if (window.matchMedia('(min-width: 861px)').matches) togglePanel(false);
    setMobileTools(true);
  };
  const library = useStudyTools(courseId, before ? itemRef.slice(2) : '', revealTools);
  const [readingMode,setReadingMode]=useState('Standard');
  const [autoQuizzes,setAutoQuizzes]=useState(prepareQuizzesByDefault);
  const checks=useSectionChecks(courseId,itemRef.slice(2),readingMode,autoQuizzes,before ? library.data.variants[readingMode]?.markdown || tutorial : undefined);
  // Outside a full-sheet exercise the page beside the tutor is a draft page, never marked.
  const drafting = inline || reading;
  const [pagePicked,setPagePicked]=useState(false);
  const tutorOpen = !library.panel && (chatting || (inline && !pagePicked));
  const pageName = drafting ? 'Draft page' : 'Answer page';
  const pendingGrade = item?.ref === itemRef && !deferred ? item.pendingGrade : undefined;
  const pendingHint = item?.ref === itemRef && !exam && allowHints ? item.pendingHint : undefined;
  const failedHint = item?.ref === itemRef && !exam && allowHints ? item.failedHint : undefined;
  const locked = !!marking || !!pendingGrade || busy === 'grade' || busy === 'transcribe' || !!transcript || !!answerCheck;
  // Once accepted by the server, a hint can finish while the student works elsewhere.
  const waiting = !!busy && !(busy === 'hint' && pendingHint);
  useEffect(() => { onWaiting?.(waiting); return () => onWaiting?.(false); }, [waiting, onWaiting]);
  const leftPane = useRef<HTMLElement>(null);
  const positions = useRef<Record<LessonTab, number>>({ reading: 0, quiz: 0, exercise: 0, review: 0 });
  const changeLesson = (target: LessonTab) => {
    if (target !== tab && leftPane.current) {
      const pane = leftPane.current;
      positions.current[tab] = pane.scrollTop;
      requestAnimationFrame(() => { pane.scrollTop = positions.current[target]; });
    }
    setTab(target);
    library.setPanel('');
    setChatting(target !== 'exercise' && showChat);
    setMobileTools(false);
  };
  // 1-4 move between the lesson steps; ignored while typing, writing or drawing.
  useShortcuts(Object.fromEntries(tabs.map((t, i) => [String(i + 1), () => {
    changeLesson(t.id);
    document.getElementById(`${t.id}-tab`)?.focus({ preventScroll: true });
  }])), !!before);
  // What the student has on screen, sent with each tutor message (lessons only).
  const viewing = () => {
    if (!before) return undefined;
    const piece = tab === 'reading' ? checks.pieces[checks.current] : undefined;
    return { step: tabs.find(t => t.id === tab)?.name, mode: tab === 'reading' ? readingMode : undefined,
      part: piece && { number: checks.current + 1, total: checks.pieces.length, title: piece.title, text: piece.body },
      question: tab === 'reading' ? (checks.opened >= 0 ? getFocus('check') : undefined) : tab === 'quiz' ? getFocus('quiz') : undefined };
  };
  const showTool = (chat: boolean) => {
    library.setPanel('');
    setChatting(chat); setPagePicked(!chat);
    revealTools();
  };
  const revealExercise = () => {
    if (reading) changeLesson('exercise');
    setMobileTools(false);
    requestAnimationFrame(() => leftPane.current?.querySelector('#exercise .jobstatus:not(.finished)')?.scrollIntoView({ block: 'start' }));
  };

  // Past-paper questions get their printed answer space (empty table, axes…) on first open.
  useEffect(() => {
    if (!item || item.ref !== itemRef || item.templateStatus !== 'pending') { setTplState('idle'); return; }
    let live = true;
    setTplState('working');
    startAndFollow<{ answerTemplateSvg: string }>(api.post(`${base}/template`, {}), () => {})
      .then((r) => { if (live) { setItem((it) => it && { ...it, answerTemplateSvg: r.answerTemplateSvg, templateStatus: 'ready' }); setTplState('idle'); } })
      .catch(() => live && setTplState('failed'));
    return () => { live = false; };
  }, [item?.ref, item?.templateStatus]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let live = true;
    setDraft(undefined); setGrade(given?.lastGrade || null); setError(null); setShowSolution(false);
    (given ? Promise.resolve(given) : api.get<PublicItem>(base)).then((it) => { if (live) { setItem(it); setGrade(it.lastGrade); } }).catch((e) => live && setError(e));
    setAnswers(undefined);
    readDraft(base).then(d => {
      if (!live) return;
      const { answers: saved, ...sheet } = d || emptyDoc() as Draft;
      const state = saved || { mode: isEmptyDoc(sheet) ? preferredMode() : 'sheet', typed: {}, pads: {} };
      latest.current = { ...sheet, answers: state };
      setDraft(sheet); setAnswers(state);
    }).catch(() => live && setError({ message: 'Could not load your answers. Reload to try again.', retry: () => location.reload() }));
    return () => { live = false; };
  }, [itemRef]); // eslint-disable-line react-hooks/exhaustive-deps

  const flush = useCallback(async () => {
    clearTimeout(saveTimer.current);
    if (!dirty.current) return;
    dirty.current = false;
    const snapshot = latest.current;
    try {
      await writeDraft(base, snapshot);
      setSaveFailed(false);
    } catch (e) {
      if (latest.current === snapshot) { dirty.current = true; setSaveFailed(true); }
      throw e;
    }
  }, [base]);
  useEffect(() => {
    const save = () => { void flush().catch(() => {}); };
    if (flushRef) flushRef.current = flush;
    window.addEventListener('pagehide', save);
    return () => {
      window.removeEventListener('pagehide', save);
      if (flushRef) flushRef.current = null;
      save();
    };
  }, [flush, flushRef]);

  const saveDraft = (sheet: InkDoc, state = latest.current.answers) => {
    latest.current = { ...sheet, answers: state };
    dirty.current = true;
    clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => flush().catch(() => {}), 500);
  };
  const changeAnswers = (state: Answers) => {
    setAnswers(state);
    saveDraft(latest.current, state);
  };
  const chooseLayout = (perQuestion: boolean) => {
    if (!answers || perQuestion === inline) return;
    const lastInline = inlineDefault(answers);
    const mode = perQuestion ? lastInline : 'sheet';
    try { localStorage.setItem('answer-mode', mode); } catch { /* session only */ }
    changeAnswers({ ...answers, mode, lastInline });
    library.setPanel('');
    setChatting(false); setMobileTools(false);
  };

  useEffect(() => {
    if (!pendingHint) return;
    const controller = new AbortController();
    const {jobId,partIndex} = pendingHint;
    setHintTarget(partIndex);
    setLastAction('hint'); setBusy('hint'); setEvents([]);
    followJob<Hint>(jobId,e=>setEvents(previous=>updateJob(previous,e)),controller.signal).then(result=>{
      if (controller.signal.aborted) return;
      setHintLevels(old=>({...old,[partIndex??-1]:''}));
      setItem(current=>current?.pendingHint?.jobId === jobId ? {
        ...current, pendingHint:undefined, hintsGiven:[...current.hintsGiven,result],
      } : current);
      setBusy(null);
    }).catch(e=>{
      if (controller.signal.aborted) return;
      const failure = e.kind==='bad_request' ? undefined : {...pendingHint,kind:e.kind,message:e.message};
      setItem(current=>current?.pendingHint?.jobId === jobId ? {...current,pendingHint:undefined,failedHint:failure} : current);
      if (!failure) setError({message:e.message,kind:e.kind});
      setBusy(null);
    });
    return () => controller.abort();
  },[pendingHint]);

  const askHint = async (partIndex?:number, selected?:{image?:string}) => {
    if ((!inline && !ink.current) || busy || pendingHint || locked || exam || !allowHints) return;
    const key=partIndex??-1;
    const hintLevel=hintLevels[key]||'';
    setHintTarget(partIndex);
    setLastAction('hint'); setEvents([]); setError(null);
    if (partIndex===undefined) revealExercise();
    try {
      const d = inline ? activeDoc(latest.current,partIndex) : ink.current!.getDoc();
      const mode = inline && answers && partMode(answers,partIndex ?? 0);
      const text = (mode==='type' || mode==='code' || mode==='math') && !d.tables?.length && d.strokes.every(s => s.tool === 'text')
        ? d.strokes.map(s => s.text).join('\n') : '';
      const scale = Math.min(1, 12000 / d.height);
      const work = selected ?? (isEmptyDoc(d) ? {} : text && text.length <= 16000 ? {workText:text}
        : {image:inline ? exportPNGs(d,scale,d.height)[0] : ink.current!.exportPNGs(scale,d.height)[0]});
      if (!inline && !selected && partIndex !== undefined && 'image' in work && work.image) {
        setHintSheet({ref:itemRef,index:partIndex,image:work.image});
        return;
      }
      setBusy('hint');
      const {jobId} = await api.post<{jobId:string}>(`${base}/hint`, { ...work, partIndex, level: hintLevel === '' ? undefined : Number(hintLevel) });
      const pending:HintRequest={jobId,partIndex,work:'image' in work && work.image ? 'image' : 'workText' in work && work.workText ? 'text' : 'none'};
      setItem(it=>it?.ref===itemRef ? {...it,failedHint:undefined,pendingHint:pending} : it);
    } catch (e: any) {
      setError({ message: e.message, kind: e.kind, retry: ()=>askHint(partIndex,selected) });
      setBusy(null);
    }
  };

  const readWriting = async () => {
    const strokes = inline ? activeDoc(latest.current) : ink.current?.getDoc();
    if (!strokes || isEmptyDoc(strokes)) { setError({message:'Add your handwriting first.'}); revealExercise(); return; }
    setBusy('transcribe'); setEvents([]); setError(null); revealExercise();
    try {
      const images = inline ? exportPNGs(strokes) : ink.current!.exportPNGs();
      const result = await startAndFollow<{transcriptionMd:string}>(api.post(`${base}/transcribe`, { images }), e => setEvents(x => updateJob(x,e)));
      setTranscript({ images, strokes, initial:result.transcriptionMd });
    } catch (e:any) { setError({ message:e.message, kind:e.kind, retry:readWriting }); }
    finally { setBusy(null); setEvents([]); }
  };
  const failedGrade = item?.ref===itemRef && !deferred && !exam ? item.failedGrade : undefined;
  const recoveryRef = useRef<HTMLDivElement>(null);
  const recoverGrade = async (dismiss:boolean,providerOnce?:string) => {
    if (!failedGrade || locked || busy || pendingGrade) return;
    setLastAction('grade'); setError(null); setBusy('grade'); setEvents([]);
    try {
      await flush();
      const body=dismiss ? {dismissJobId:failedGrade.jobId} : {retryJobId:failedGrade.jobId,providerOnce};
      const {jobId}=await api.post<{jobId?:string}>(`${base}/submit`,body);
      setItem(it=>it?.ref===itemRef ? {...it,failedGrade:undefined,pendingGrade:jobId} : it);
      if (!jobId) setBusy(null);
    } catch (e:any) {
      if (e.kind==='expired') setItem(it=>it && {...it,failedGrade:undefined});
      setError({message:e.message,kind:e.kind}); setBusy(null);
    }
  };
  useEffect(() => {
    if (!pendingGrade) return;
    const controller = new AbortController();
    setLastAction('grade'); setBusy('grade'); setEvents([]); setError(null);
    followJob<Grade>(pendingGrade, e=>setEvents(x=>updateJob(x,e)),controller.signal).then(g=>{
      if (controller.signal.aborted) return;
      setGrade(g); setShowSolution(false);
      setItem(it=>it?.pendingGrade===pendingGrade ? {...it,pendingGrade:undefined,attempts:it.attempts+1,lastGrade:g} : it);
      setBusy(null);
      onGraded?.(g);
      if (before) {
        positions.current.review = 0;
        if (leftPane.current?.querySelector('#exercise:not([hidden])')) changeLesson('review');
      } else requestAnimationFrame(()=>feedbackRef.current?.scrollIntoView({behavior:'smooth',block:'start'}));
    },async e=>{
      if (controller.signal.aborted) return;
      const current=await api.get<PublicItem>(base).catch(()=>null);
      if (controller.signal.aborted) return;
      const failed=current?.failedGrade?.jobId===pendingGrade ? current.failedGrade : undefined;
      setItem(it=>it?.pendingGrade===pendingGrade ? {...it,pendingGrade:undefined,failedGrade:failed} : it);
      if (!failed) setError({message:e.message,kind:e.kind});
      else requestAnimationFrame(()=>recoveryRef.current?.scrollIntoView({block:'nearest'}));
      setBusy(null);
    });
    return ()=>controller.abort();
  },[pendingGrade]);

  const submit = async (approved?: { images:string[]; strokes:InkDoc; transcription:string }) => {
    const d = approved?.strokes ?? (inline ? activeDoc(latest.current) : ink.current?.getDoc());
    if (!d) return;
    setLastAction('grade'); setBusy('grade'); setEvents([]); setError(null);
    revealExercise();
    try {
      const images = approved?.images ?? (inline ? exportPNGs(d) : ink.current!.exportPNGs());
      const labels = parts.map(p => p.label);
      await flush();
      const {jobId} = await api.post<{jobId:string}>(`${base}/submit`, { images, strokes:d, labels, transcription:approved?.transcription, expectedAttempts:item?.attempts });
      setItem(it=>it?.ref===itemRef ? {...it,failedGrade:undefined,pendingGrade:jobId} : it);
    } catch (e: any) {
      setError({ message:e.message, kind:e.kind, retry:()=>submit(approved) });
      setBusy(null);
    }
  };

  const single = inline && !showChat;
  const canCollapse=showChat && (tutorOpen || !!library.panel);
  const hideTools=canCollapse && (writing ? !exerciseTools : collapsed);
  const checkBeforeSending=(checkingWriting:boolean)=>{
    if (locked || busy || deferred || !item || !draft) return;
    const statuses: ('empty'|'partial'|'answered')[]=[];
    const review=reviewAnswer(inline?latest.current:ink.current?.getDoc()??null,parts,statuses);
    if (checkingWriting && !review.started) {
      setLastAction('grade');
      setError({message:'Add your handwriting first.'});
      revealExercise();
      return;
    }
    if (!review.started || review.missing.length) {
      const missing:MissingAnswer[]=[];
      statuses.forEach((status,index)=>{
        if (status==='answered') return;
        const label=parts[index].label;
        const summary=review.missing[missing.length];
        const detail=status==='empty'?'Unanswered':summary?.slice(label.length).trim().replace(/^\((.*)\)$/,'$1') || 'Incomplete';
        missing.push({index,label,detail});
      });
      setAnswerCheck({checkingWriting,missing});
      return;
    }
    void (checkingWriting?readWriting():submit());
  };
  const unfinished=partStatus.findIndex(state=>state!=='answered');
  const jumpToPart=(index:number)=>{
    const target=leftPane.current?.querySelector<HTMLElement>(`#exercise [data-part="${index}"]`);
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:'start'});
  };
  const openedTask = useRef<string | undefined>(undefined);
  useEffect(()=>{
    if (item?.ref !== itemRef || !draft || openedTask.current === route.key) return;
    const query = new URLSearchParams(route.search);
    const inSession = questionNumber !== undefined && query.get('question')===String(questionNumber);
    if (!before && !inSession) return;
    const target = inSession ? (query.get('tab')==='review' ? 'review' : 'exercise') : tabs.find(t=>t.id === query.get('tab'))?.id;
    if (!target) return;
    const value = query.get('part');
    const part = value && /^[1-9]\d*$/.test(value) ? Number(value)-1 : -1;
    if (before) changeLesson(target);
    else setMobileTools(false);
    const frame = requestAnimationFrame(()=>{
      openedTask.current = route.key;
      if (target === 'exercise' && Number.isInteger(part) && parts[part] && parts.length>1) jumpToPart(part);
      else if (inSession && target==='review') {
        feedbackRef.current?.focus({preventScroll:true});
        feedbackRef.current?.scrollIntoView({block:'start'});
      }
      else if (before) document.getElementById(`${target}-tab`)?.focus({preventScroll:true});
    });
    return ()=>cancelAnimationFrame(frame);
  },[route.key,route.search,item?.ref,itemRef,!!draft,questionNumber]);
  const hintHistory = (index?:number) => item?.hintsGiven.filter(h => h.partIndex === index && (index === undefined || h.partLabel === parts[index].label)) || [];
  const hintPicker = (index?:number) => {
    const key=index??-1;
    const suffix=index===undefined?'':` for ${parts[index].label}`;
    const next = levels[nextHintLevel(hintHistory(index))];
    return <div className='hint-picker'>
      <select aria-label={`Hint level${suffix}`} disabled={!!busy || locked} value={hintLevels[key]||''} onChange={e => setHintLevels(old=>({...old,[key]:e.target.value}))}>
        <option value=''>Next: {next}</option>{levels.map((name,i) => <option key={name} value={i}>{name}</option>)}
      </select>
      <button type='button' className='btn' onClick={()=>askHint(index)} title={`Get hint${suffix}`} aria-label={`Get hint${suffix}`} disabled={!!busy || locked || !item || !draft}><Icon name='bulb' size={16} />{suffix && 'Hint'}</button>
    </div>;
  };
  const hintCards=(index?:number)=>{
    const history = hintHistory(index);
    if (!history.length) return null;
    const cards = history.map((h,i)=>(
    <div key={i} className='hint-card'>
      <div className='eyebrow'><Icon name='bulb' size={14} /> {h.partLabel && `${h.partLabel} · `}Hint {i+1}{h.stage && ` · ${h.stage}`}</div>
      <MathMarkdown text={h.hintMd} courseId={courseId} />
      {h.observedWork && <div className='muted small'>Your work: {h.observedWork}</div>}
      {showChat && allowHints && !exam && h.at && <button type='button' className='linkbtn hint-followup'
        aria-label={`Ask tutor about hint ${i+1}${h.partLabel ? ` for ${h.partLabel}` : ''}`}
        onClick={()=>{
          attach(h.at); showTool(true);
          requestAnimationFrame(()=>tutorInput.current?.focus());
        }}><MessagesSquare size={15}/>Ask tutor</button>}
    </div>
    ));
    return <>{cards.length > 1 && <details className='earlier-hints' key={cards.length}>
      <summary>{cards.length - 1} earlier {cards.length === 2 ? 'hint' : 'hints'}</summary>
      {cards.slice(0,-1)}
    </details>}{cards.at(-1)}</>;
  };
  const hintRecovery = (index?:number) => {
    if (!failedHint || failedHint.partIndex!==index) return null;
    const update = async (dismiss:boolean,providerOnce?:string) => {
      if (locked || busy || pendingHint) return;
      setError(null); setHintTarget(index); setLastAction('hint'); setEvents([]); setBusy('hint');
      try {
        const body=dismiss ? {dismissJobId:failedHint.jobId} : {retryJobId:failedHint.jobId,providerOnce};
        const {jobId}=await api.post<{jobId:string}>(`${base}/hint`,body);
        const pending=dismiss ? undefined : {jobId,partIndex:index,work:failedHint.work};
        setItem(it=>it?.ref===itemRef ? {...it,failedHint:undefined,pendingHint:pending} : it);
        if (dismiss) setBusy(null);
      } catch (e:any) {
        setError({message:e.message,kind:e.kind}); setBusy(null);
        if (e.status===409 || e.kind==='expired') setItem(it=>it && {...it,failedHint:undefined});
      }
    };
    return <HintRecovery key={failedHint.jobId} failure={failedHint} disabled={!!busy || locked} update={update}/>;
  };
  const partHints=(index:number)=><div className='part-hints' aria-live='polite'>
    {hintCards(index)}
    {hintRecovery(index)}
    {allowHints && hintPicker(index)}
    {hintTarget===index && busy==='hint' && <JobStatus events={events} courseId={courseId} label={`Preparing hint for ${parts[index].label}…`} />}
    {hintTarget===index && lastAction==='hint' && <ErrorBox error={error} onRetry={error?.retry}/>}
  </div>;
  const actions = <div className="answer-actions">
    {allowHints && !exam && !perPart && hintPicker()}
    <span className="spacer" />
    {saveFailed && <button className="linkbtn" onClick={() => flush().catch(() => {})}>Save failed. Retry</button>}
    {!deferred && <><button className='iconbtn' title='Check handwriting before marking' aria-label='Check handwriting before marking' disabled={!!busy || locked || !item || !draft} onClick={()=>checkBeforeSending(true)}><ScanText size={19} /></button>
    <button className='btn primary' onClick={() => checkBeforeSending(false)} disabled={!!busy || locked || !item || !draft}><Icon name='check' size={16} /> {grade ? 'Resubmit' : 'Submit answer'}</button></>}
  </div>;

  return (
    <div className={`split study ${mobileTools ? 'show-tools' : ''} ${hideTools ? 'tutor-collapsed' : ''}`} style={{ gridTemplateColumns: single || hideTools ? 'minmax(0, 1fr)' : `minmax(0, ${left}%) 8px minmax(0, 1fr)` }}>
      {hintSheet && hintSheet.ref === itemRef && perPart && <HintArea image={hintSheet.image} label={parts[hintSheet.index].label}
        cancel={()=>setHintSheet(undefined)} confirm={image=>{
          setHintSheet(undefined);
          void askHint(hintSheet.index,{image});
        }} />}
      {answerCheck && <AnswerCheckDialog {...answerCheck} cancel={()=>setAnswerCheck(undefined)} jump={index=>{
        setAnswerCheck(undefined);
        requestAnimationFrame(()=>jumpToPart(index));
      }} proceed={()=>{
        setAnswerCheck(undefined);
        void (answerCheck.checkingWriting?readWriting():submit());
      }}/>}
      {transcript && <TranscriptionDialog images={transcript.images} initial={transcript.initial} cancel={() => setTranscript(null)} confirm={text => {
        setTranscript(null); void submit({ images:transcript.images, strokes:transcript.strokes, transcription:text });
      }} />}
      <div className="study-column">
        <div className="study-heading">
        {before && <div className="study-tabs" role="tablist" aria-label="Lesson" onKeyDown={e => {
          if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
          e.preventDefault();
          const i = tabs.findIndex(t => t.id === tab);
          const next = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
          changeLesson(tabs[next].id);
          e.currentTarget.querySelectorAll('button')[next].focus();
        }}>
          {tabs.map((t, i) => <button key={t.id} id={`${t.id}-tab`} role='tab' aria-selected={tab === t.id} aria-controls={t.id} tabIndex={tab === t.id ? 0 : -1} title={`${t.name} (${i + 1})`} onClick={() => changeLesson(t.id)}><span className='step-num' aria-hidden>{i + 1}</span>{t.name}</button>)}
        </div>}
        <StudyMenu key={`${courseId}:${itemRef}`} courseId={courseId} itemRef={itemRef}/>
        {canCollapse && <button className='iconbtn tutor-toggle' type='button' aria-controls='study-tools' aria-expanded={!hideTools}
          title={hideTools ? 'Show tutor panel' : 'Hide tutor panel'} aria-label={hideTools ? 'Show tutor panel' : 'Hide tutor panel'} onClick={()=>togglePanel(!hideTools)}>
          {hideTools ? <><PanelRightOpen size={18}/>Tutor</> : <PanelRightClose size={18}/>}
        </button>}
        </div>
      {!reading && parts.length>1 && answers && <nav className='part-nav' aria-label='Exercise parts'>
        <span className='part-count'>{inline ? `${partStatus.filter(s=>s==='answered').length}/${parts.length} answered` : `${parts.length} parts`}</span>
        <div className='part-links'>{parts.map(({label},i)=>{
          const state=partStatus[i];
          const Status=state==='answered'?CircleCheck:state==='partial'?CircleDashed:Circle;
          const name=`Go to ${label}${state ? `, ${state==='empty'?'unanswered':state}`:''}`;
          return <button type='button' key={i} title={name} aria-label={name} data-status={state} onClick={()=>jumpToPart(i)}>
            {state && <Status size={14} aria-hidden/>}{label}
          </button>;
        })}</div>
        {unfinished>=0 && <button type='button' className='iconbtn' title={`First unfinished part: ${parts[unfinished].label}`} aria-label='Go to first unfinished part' onClick={()=>jumpToPart(unfinished)}><ArrowDownToLine size={17}/></button>}
      </nav>}
      <section ref={leftPane} className="pane pane-left" aria-label="Lesson and question">
        {before && heading && tab==='exercise'
          ? <details className='exercise-context'><summary>Lesson details</summary>{heading}</details>
          : heading}
        {before && <div hidden={tab !== 'reading'} role='tabpanel' id='reading' aria-labelledby='reading-tab'>
          <h2 className='sr-only'>Lesson reading</h2>
          {before}
          {tutorial && <TutorialReader checks={checks} tools={library} mode={readingMode} setMode={setReadingMode} finish={()=>changeLesson('quiz')} check={index=><SectionCheck checks={checks} index={index}/>}/>}
        </div>}
        {before && <div hidden={tab !== 'quiz'} role='tabpanel' id='quiz' aria-labelledby='quiz-tab'>
          <SectionOverview checks={checks} visit={(index,start)=>{changeLesson('reading');checks.visit(index,start);}}/>
          <h2 className='cumulative-label'>Full lesson <span className='small muted'>Optional</span></h2>
          <QuickQuiz courseId={courseId} subId={itemRef.slice(2)} auto={autoQuizzes} setAuto={setAutoQuizzes} onChange={setQuiz} proceed={() => changeLesson('exercise')} />
        </div>}
        <div hidden={reading} role={before ? 'tabpanel' : undefined} id='exercise' aria-labelledby={before ? 'exercise-tab' : undefined}>
        {item && (
          <div className="question-card">
            <div className="question-head">
              <span className="eyebrow">{item.type === 'L' ? 'Exercise' : item.type === 'B' ? 'Past-paper question' : 'Practice question'}</span>
              {item.title && <span className="muted small">{item.title}</span>}
              <span className="spacer" />
              {item.marks != null && <span className="chip">{item.marks} marks</span>}
              {item.difficulty != null && <span className="chip" title="Difficulty relative to this course's exam (3 = typical)">Level {item.difficulty}/5</span>}
            </div>
            {answers && <ModePicker inline={inline} choose={chooseLayout} disabled={!!busy || locked} />}
            {inline && answers ? <PartAnswers parts={parts} courseId={courseId} answers={answers} change={changeAnswers} disabled={locked} results={grade?.parts} exam={exam} hints={perPart?partHints:undefined} />
              : parts.length>1 ? <div className='part-answers'>{parts.map((part,i)=><section key={i} tabIndex={-1} data-part={i} aria-label={`Question ${part.label}`}><MathMarkdown text={part.prompt} courseId={courseId}/>{perPart && partHints(i)}</section>)}</div>
              : <MathMarkdown text={item.promptMd} courseId={courseId} />}
            {item.figures?.length > 0 && (
              <details className="figures" open>
                <summary>Figure{item.figures.length > 1 ? 's' : ''} from the original paper</summary>
                {item.figures.map((f,i) => <img key={`${f.docId}-${f.page}`} className="page-figure" loading="lazy" alt={`Original page ${f.page}`} src={f.saved ? `${base}/figures/${i}` : `/api/courses/${courseId}/docs/${f.docId}/pages/${f.page}.png`} />)}
              </details>
            )}
          </div>
        )}
        {!item && !error && <div className="skeleton" style={{ height: 140 }} />}

        {failedGrade && <div ref={recoveryRef}><GradeRecovery key={failedGrade.jobId} failure={failedGrade} disabled={!!busy || locked} update={recoverGrade}/></div>}
        {hintCards()}
        {hintRecovery()}

        {busy && !(busy==='hint' && hintTarget!==undefined) && <JobStatus events={events} courseId={courseId} label={busy === 'hint' ? 'Looking at your work for a hint…' : busy === 'transcribe' ? 'Reading handwriting…' : 'Marking your answer…'} />}
        {!(lastAction==='hint' && hintTarget!==undefined) && <ErrorBox error={error} onRetry={error?.retry} />}
        </div>
        <div hidden={!!before && tab !== 'review'} id='review' role={before ? 'tabpanel' : undefined} aria-labelledby={before ? 'review-tab' : undefined}>
        {before && <>
          <div className='row quiz-review'><strong>Check</strong><span className='spacer' />
            {quiz && <span>{quiz.questions.filter(q => q.feedback?.right).length} correct · {quiz.questions.filter(q => q.feedback).length}/{quiz.questions.length} answered</span>}
            <button className='linkbtn' onClick={() => changeLesson('quiz')}>{quiz ? 'View check' : 'Start check'}</button>
          </div>
          <div className='row'><h2>Exercise</h2><span className='spacer' /><button className='linkbtn' onClick={() => changeLesson('exercise')}>{grade ? 'Edit my answer' : 'Go to exercise'}</button></div>
          {busy === 'grade' ? <JobStatus events={events} courseId={courseId} label='Marking your answer…' /> : !grade && <p className='muted'>No submission yet.</p>}
        </>}
        {grade && busy !== 'grade' && (
          <div className="feedback" ref={feedbackRef} tabIndex={-1} aria-label="Marking feedback">
            {!busy && lastAction === 'grade' && events.at(-1)?.type === 'done' && <JobStatus events={events} label="Answer marked" />}
            <div className="score-row">
              <div className={`score ${grade.marksAwarded / (grade.maxMarks || 1) >= 0.7 ? 'good' : grade.marksAwarded / (grade.maxMarks || 1) >= 0.4 ? 'mid' : 'low'}`}>
                {fmt(grade.marksAwarded)}<span>/{fmt(grade.maxMarks)}</span>
              </div>
              <div>
                <div className="eyebrow">Marked</div>
                <div className="muted small">{grade.schemeSource === 'official' ? 'Using your uploaded mark scheme' : grade.schemeSource === 'ai' ? 'No mark scheme uploaded: AI-written scheme' : 'Using the prepared model solution'}{grade.hintsUsed ? ` · ${grade.hintsUsed} hint${grade.hintsUsed > 1 ? 's' : ''} used` : ''}</div>
              </div>
            </div>
            <MathMarkdown text={grade.feedbackMd} courseId={courseId} />
            {(before || !inline) && grade.parts?.map(p => <PartFeedback key={p.index} result={p} courseId={courseId} />)}
            {grade.criteria?.length > 0 && (
              <table className="criteria">
                <thead><tr><th>Marking point</th><th>Marks</th><th>Comment</th></tr></thead>
                <tbody>
                  {grade.criteria.map((c, i) => (
                    <tr key={i} className={c.awarded >= c.max ? 'ok' : c.awarded > 0 ? 'part' : 'miss'}>
                      <td><MathMarkdown text={c.point} courseId={courseId} /></td>
                      <td className="num">{fmt(c.awarded)}/{fmt(c.max)}</td>
                      <td><MathMarkdown text={c.comment} courseId={courseId} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {grade.misconceptions?.length > 0 && <div className="misconceptions">{grade.misconceptions.map((m) => <span key={m} className="chip warn">{m}</span>)}</div>}
            <details>
              <summary>{grade.transcriptionReviewed ? 'Your approved transcription' : 'How your answer was read'}</summary>
              <MathMarkdown text={grade.transcriptionMd} courseId={courseId} />
            </details>
            {grade.attemptId && <GradeReview key={grade.attemptId} course={courseId} attempt={grade.attemptId} score={grade.marksAwarded} max={grade.maxMarks} review={grade.challenge} onReviewed={reviewed => {
              setGrade(reviewed); setItem(it => it && { ...it,lastGrade:reviewed }); onGraded?.(reviewed);
            }} />}
            {!marking && !showSolution && grade.marksAwarded < grade.maxMarks && <button className='btn' onClick={() => {
              setGrade(null); changeLesson('exercise'); setEvents([]);
              requestAnimationFrame(() => leftPane.current?.scrollTo({top:0}));
            }}>Try a correction</button>}
            <button className='btn ghost' onClick={async () => {
              try {
                if (!showSolution && grade.attemptId) await api.post(`/api/courses/${courseId}/evidence/${grade.attemptId}/view`);
                setShowSolution(s => !s);
              } catch (e: any) { setError(e); }
            }}>{showSolution ? 'Hide' : 'Show'} model solution</button>
            {showSolution && <div className="solution"><MathMarkdown text={grade.solutionMd} courseId={courseId} /></div>}
          </div>
        )}
        {footer?.(grade)}
        </div>
      </section>
      {inline && !reading && actions}
      <div className="mobile-tools study-tabs" hidden={single}>
        {showChat && <button onClick={() => showTool(true)}><MessagesSquare />Tutor</button>}
        {before && <><button onClick={() => library.show('Sources')}>Sources</button><button onClick={() => library.show('Notes')}>Notes</button></>}
        <button onClick={() => showTool(false)}><NotebookPen />{pageName}</button>
      </div>
      </div>

      <div hidden={single} className="divider" onPointerDown={drag} role="separator" aria-orientation="vertical" aria-label="Resize panels" />

      <div id='study-tools' className="study-column tools-column" hidden={single}>
        <div className="study-tabs" role="group" aria-label="Study tools">
          <button className="mobile-back" title="Back to study material" onClick={() => setMobileTools(false)}><PanelLeft />Back</button>
          {showChat && <button aria-pressed={tutorOpen} onClick={() => showTool(true)}><MessagesSquare />Tutor</button>}
          {before && <><button aria-pressed={library.panel === 'Sources'} onClick={() => library.show('Sources')}><Library />Sources</button>
          <button aria-pressed={library.panel === 'Notes'} onClick={() => library.show('Notes')}><StickyNote />Notes</button></>}
          <button aria-pressed={!tutorOpen && !library.panel} onClick={() => showTool(false)}><NotebookPen />{pageName}</button>
        </div>
        {before && <StudyPanel tools={library} />}
        {showChat && item?.ref === itemRef && <div className='tutor-pane' hidden={!tutorOpen}><ChatPanel key={`${courseId}:${itemRef}`} courseId={courseId} itemRef={itemRef} initial={item.chat} pending={item.pendingChat}
          hints={item.hintsGiven} attachedAt={attachedAt} detach={()=>attach()} inputRef={tutorInput} viewing={viewing}
          onSave={before ? text => library.save(text,'Explanation') : undefined} /></div>}
      <section className='pane pane-right' aria-label={pageName} hidden={tutorOpen || !!library.panel}>
        {drafting && <DraftPage courseId={courseId} itemRef={itemRef} />}
        <div className='answer-page' hidden={drafting}>{draft !== undefined ? <InkCanvas key={itemRef} ref={ink} initial={draft} onChange={saveDraft} disabled={locked} template={item?.ref === itemRef ? template : ''} templateNote={tplState === 'working' ? 'Preparing the answer space for this question (tables, diagrams)… you can start writing.' : tplState === 'failed' ? 'Could not prepare an answer space; the blank page works too.' : undefined} /> : <div className="skeleton" style={{ flex: 1 }} />}</div>
        {!drafting && actions}
      </section>
      </div>
    </div>
  );
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

function GradeRecovery({failure,disabled,update}:{failure:FailedGrade;disabled:boolean;update:(dismiss:boolean,provider?:string)=>void}) {
  const [provider,setProvider]=useState('');
  const pages=`${failure.pages} ${failure.pages===1 ? 'page' : 'pages'}`;
  return <section className='chat-retry hint-retry' aria-label='Grading recovery'>
    <ErrorBox error={{kind:failure.kind,message:'Your submission was not marked.'}}/>
    <div className='row'>
      {failure.kind!=='local_limit' && <select aria-label='Provider for this grade only' disabled={disabled} value={provider} onChange={e=>setProvider(e.target.value)}>
        <option value=''>Configured provider</option><option value='claude'>Claude Code</option><option value='codex'>Codex</option><option value='antigravity'>Antigravity</option>
        <option value='api'>Direct API</option>
      </select>}
      <button type='button' className='btn' disabled={disabled} onClick={()=>update(false,provider || undefined)}><RotateCcw size={15}/>Retry grading</button>
      <button type='button' className='iconbtn' title='Dismiss saved submission' aria-label='Dismiss saved submission' disabled={disabled} onClick={()=>update(true)}><Dismiss size={17}/></button>
    </div>
    <p className='small muted'>Retry sends the original {pages}{failure.reviewed && ' and approved transcription'} to the {provider ? 'selected' : 'configured'} provider. Later edits stay in your draft.</p>
  </section>;
}

function HintRecovery({failure,disabled,update}:{failure:FailedHint;disabled:boolean;update:(dismiss:boolean,provider?:string)=>void}) {
  const [provider,setProvider]=useState('');
  const work=failure.work==='image' ? 'original image' : failure.work==='text' ? 'original typed answer' : '';
  return <div className='chat-retry hint-retry'>
    <ErrorBox error={{kind:failure.kind,message:failure.message || 'The hint could not be prepared.'}}/>
    <div className='row'>
      {failure.kind!=='local_limit' && <select aria-label='Provider for this hint only' disabled={disabled} value={provider} onChange={e=>setProvider(e.target.value)}>
        <option value=''>Configured provider</option><option value='claude'>Claude Code</option><option value='codex'>Codex</option><option value='antigravity'>Antigravity</option>
        <option value='api'>Direct API</option>
      </select>}
      <button type='button' className='btn' disabled={disabled} onClick={()=>update(false,provider || undefined)}><RotateCcw size={15}/>Retry hint</button>
      <button type='button' className='iconbtn' title='Dismiss failed hint' aria-label='Dismiss failed hint' disabled={disabled} onClick={()=>update(true)}><Dismiss size={17}/></button>
    </div>
    <p className='small muted'>Retry sends the question{work && ` and your ${work}`} to the {provider ? 'selected' : 'configured'} provider.</p>
  </div>;
}

type ChatProps = {
  viewing?: () => object | undefined;
  courseId:string; itemRef:string; initial:PublicItem['chat']; pending?:PendingChat; onSave?:(text:string)=>void;
  hints?:Hint[]; attachedAt?:string; detach?:()=>void; inputRef?:React.RefObject<HTMLTextAreaElement | null>;
};
export function ChatPanel({ courseId, itemRef, initial, pending, onSave, hints=[], attachedAt, detach, inputRef, viewing }: ChatProps) {
  const draftKey = `tutor-draft:${courseId}:${itemRef}`;
  const recoveryKey = `tutor-retry:${courseId}:${itemRef}`;
  type Recovery = { question:string; count:number; message:string; kind?:string; hintAt?:string };
  const [retry,setRetry] = useState<Recovery | null>(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(recoveryKey) || 'null');
      return saved?.count === initial.length && typeof saved.question === 'string' && !pending ? saved : null;
    } catch { return null; }
  });
  const [provider,setProvider] = useState('');
  const remember = (value:Recovery | null) => {
    try {
      if (value) sessionStorage.setItem(recoveryKey,JSON.stringify(value));
      else sessionStorage.removeItem(recoveryKey);
    } catch { /* Continue in memory. */ }
  };
  const [msgs, setMsgs] = useState<(typeof initial[number] & { activity?: JobEvent[] })[]>(initial || []);
  const [text, setText] = useState(() => {
    try { return sessionStorage.getItem(draftKey) || ''; } catch { return ''; }
  });
  const [reply, setReply] = useState<PendingChat | undefined>(pending);
  const busy = !!reply;
  useEffect(() => {
    try {
      if (text) sessionStorage.setItem(draftKey,text);
      else sessionStorage.removeItem(draftKey);
    } catch { /* Keep editing in memory when storage is disabled. */ }
  },[draftKey,text]);
  const [events, setEvents] = useState<JobEvent[]>([]);
  const messages = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    const box = messages.current;
    if (box && follow.current) box.scrollTop = box.scrollHeight;
  }, [msgs, events, busy, retry]);
  const failed = (e: any, message: string, hintAt?:string) => {
    const failure = {question:message,count:msgs.length,message:e.message,kind:e.kind,hintAt};
    remember(failure);
    setRetry(failure);
    setReply(undefined);
  };
  useEffect(() => {
    if (!reply?.jobId) return;
    const controller = new AbortController();
    let activity: JobEvent[] = [];
    followJob<{answer:string}>(reply.jobId,e => {
      activity = updateJob(activity,e);
      setEvents(activity);
    },controller.signal).then(r => {
      if (controller.signal.aborted) return;
      remember(null);
      setProvider('');
      setMsgs(x => [...x,{role:'user',text:reply.message,hintAt:reply.hintAt},{role:'assistant',text:r.answer,activity}]);
      setReply(undefined);
    }).catch(e => { if (!controller.signal.aborted) failed(e,reply.message,reply.hintAt); });
    return () => controller.abort();
  },[reply]);

  const send = async (q = text, retrying = false) => {
    const m = q.trim();
    if (!m || busy || (retry && !retrying)) return;
    const hintAt = retrying ? retry?.hintAt : attachedAt;
    remember({question:m,count:msgs.length,message:'The previous reply was interrupted.',hintAt});
    setReply({jobId:'',message:m,hintAt});
    if (hintAt && !retrying) detach?.();
    if (!retrying && q === text) setText('');
    setEvents([]); setRetry(null);
    follow.current = true;
    try {
      const {jobId} = await api.post(`/api/courses/${courseId}/items/${enc(itemRef)}/chat`, {message:m,hintAt,providerOnce:retrying && provider || undefined,viewing:viewing?.()});
      setReply({jobId,message:m,hintAt});
    } catch (e: any) { failed(e,m,hintAt); }
  };

  const quote = (at?:string) => {
    if (!at) return null;
    const hint = hints.find(h=>h.at===at);
    if (!hint) return <span className='muted small'>Hint unavailable</span>;
    const number = hints.filter(h=>h.partIndex===hint.partIndex && h.partLabel===hint.partLabel).indexOf(hint)+1;
    return <details className='chat-quote'>
      <summary>{hint.partLabel && `${hint.partLabel} · `}Hint {number}{hint.stage && ` · ${hint.stage}`}</summary>
      <MathMarkdown text={hint.hintMd} courseId={courseId}/>
    </details>;
  };

  return (
    <div className="chat">
          <div className="chat-msgs" ref={messages} onScroll={({ currentTarget: box }) => {
            follow.current = box.scrollHeight - box.clientHeight - box.scrollTop < 40;
          }}>
            {!msgs.length && !busy && !retry && !attachedAt && <div className="chat-welcome">
              <MessagesSquare size={30} />
              <h2>What would you like to explore?</h2>
              {['Explain the main idea', 'Show me a worked example', 'Quiz me on this topic'].map(q =>
                <button type="button" key={q} onClick={() => send(q)}>{q}<ArrowRight size={16} /></button>)}
            </div>}
            {msgs.map((m, i) => (
              <div key={i} className={`msg ${m.role}`}>{quote(m.hintAt)}{m.activity && <JobStatus label='Reply generated' events={m.activity} />}{m.role === 'assistant' ? <><MathMarkdown text={m.text} courseId={courseId} />{onSave && <button className='linkbtn' onClick={() => onSave(m.text)}>Save explanation</button>}</> : <div className='prose'>{m.text}</div>}</div>
            ))}
            {reply && <><div className='msg user'>{quote(reply.hintAt)}<div className='prose'>{reply.message}</div></div><JobStatus events={events} courseId={courseId} streamChat label="Preparing a reply…" /></>}
            {retry && <>
              <div className='msg user'>{quote(retry.hintAt)}<div className='prose'>{retry.question}</div></div>
              <div className='chat-retry'>
                <ErrorBox error={retry} />
                <div className='row'>
                  {retry.kind !== 'local_limit' && <select aria-label='Provider for this reply only' value={provider} onChange={e=>setProvider(e.target.value)}>
                    <option value=''>Configured provider</option><option value='claude'>Claude Code</option><option value='codex'>Codex</option><option value='antigravity'>Antigravity</option>
                    <option value='api'>Direct API</option>
                  </select>}
                  <button type='button' className='btn' onClick={()=>send(retry.question,true)}><RotateCcw size={15}/>Retry reply</button>
                  <button type='button' className='iconbtn' aria-label='Dismiss failed question' title='Dismiss failed question' onClick={()=>{remember(null);setProvider('');setRetry(null);}}><Dismiss size={17}/></button>
                </div>
                {provider && <p className='small muted'>This reply shares the lesson and recent conversation with the selected provider.</p>}
              </div>
            </>}
          </div>
          <form className="chat-input" onSubmit={(e) => { e.preventDefault(); send(); }}>
            {attachedAt && <div className='chat-attachment'>
              {quote(attachedAt)}
              <button type='button' className='iconbtn' title='Remove hint' aria-label='Remove hint' onClick={()=>{detach?.();inputRef?.current?.focus();}}><Dismiss size={16}/></button>
            </div>}
            <textarea ref={inputRef} value={text} onChange={(e) => setText(e.target.value)} maxLength={4000} placeholder={attachedAt ? 'Ask about this hint…' : busy ? 'Draft a follow-up…' : 'Ask a question…'} rows={2}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} aria-label="Question for the tutor" />
            <button className="btn primary" disabled={busy || !!retry || !text.trim()} aria-label="Send" title="Send"><SendHorizontal size={19} /></button>
          </form>
    </div>
  );
}
