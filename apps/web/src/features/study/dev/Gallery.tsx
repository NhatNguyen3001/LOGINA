import { createLazyRoute } from '@tanstack/react-router';
import { Pause } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useStudyText } from '../i18n';
import { Button } from '@/components/ui/button';
import { StudyLayout } from '../layout/StudyLayout';
import { AboutScreen, CompleteScreen, DebriefScreen, PrivacyScreen } from '../screens/end';
import { FormAScreen, FormBScreen, InstructionsScreen, LandingScreen, NotEligibleScreen } from '../screens/entry';
import { ExitDialogScreen, SystemScreen } from '../screens/system';
import { EvaluationScreen, PausedScreen, PendingScreen, Q1Screen, Q4Screen, Q5Screen, ReconsiderationScreen } from '../screens/task';
import { bus, code, contact, debrief, evaluation, feedback, formA, formB, q1, q4, q4Chart, q5, withdrawal } from './samples';

type Preview = { view: ReactNode; question?: number; time?: boolean; footer?: boolean };

const previews = {
  S01: { view: <LandingScreen title="[THỬ NGHIỆM] Thông tin về nghiên cứu" body="[THỬ NGHIỆM] Đây là văn bản giả dùng để kiểm thử. Nghiên cứu thật sẽ dùng văn bản đã được hội đồng đạo đức phê duyệt." contact={contact} minimum={10} maximum={20} limit={3} /> },
  S02: { view: <NotEligibleScreen /> },
  S03: { view: <FormAScreen {...formA} /> },
  S04: { view: <InstructionsScreen code={code} />, footer: false },
  S05: { view: <Q1Screen {...q1} initialConfidence={3} save="saved" />, question: 1 },
  S06: { view: <Q4Screen {...q4} save="saving" />, question: 2 },
  S07: { view: <Q5Screen {...q5} initialConfidence={4} save="saved" />, question: 3 },
  S08: { view: <PendingScreen prompt={q1.prompt} answer={q1.options[0]?.label} />, question: 1 },
  S08b: { view: <PendingScreen prompt={q1.prompt} answer={q1.options[0]?.label} failed canSkip />, question: 1 },
  S09: { view: <ReconsiderationScreen kind="Q1" {...q1} feedback={feedback} />, question: 1 },
  S09b: { view: <ReconsiderationScreen kind="Q4" {...q4Chart} feedback="[THỬ NGHIỆM] Cột C trông cao hơn cột B." initialConfidence={2} save="saved" />, question: 4 },
  S09c: { view: <ReconsiderationScreen kind="Q5" {...q5} feedback="[THỬ NGHIỆM] Hãy đọc lại đoạn văn để kiểm tra tên thủ phủ." />, question: 3 },
  S10: { view: <EvaluationScreen {...evaluation} save="saved" />, question: 1 },
  S11: { view: <PausedScreen code={code} time="2 giờ 41 phút" />, footer: false },
  S12: { view: <><h1>{bus.prompt}</h1><SystemScreen state="loading" /></>, question: 2 },
  S13: { view: <DebriefScreen {...debrief} expired /> },
  S14: { view: <FormBScreen {...formB} /> },
  S15: { view: <CompleteScreen code={code} withdrawal={withdrawal} /> },
  S15b: { view: <CompleteScreen blocked contact={contact} /> },
  S16: { view: <AboutScreen title="[THỬ NGHIỆM] Về nghiên cứu này" body="[THỬ NGHIỆM] Văn bản giả mô tả mục đích, người thực hiện và cách dữ liệu được xử lý." contact={contact} /> },
  S17: { view: <PrivacyScreen /> },
  S18a: { view: <><SystemScreen state="offline" savedTime="09:41" /><Q1Screen {...bus} save="unsaved" /></>, question: 5, time: true },
  S18b: { view: <SystemScreen state="otherTab" />, question: 2 },
  S18c: { view: <><h1>{q1.prompt}</h1><SystemScreen state="loading" /><SystemScreen state="conflict" /></>, question: 1 },
  S18d: { view: <SystemScreen state="identity" /> },
  S18e: { view: <SystemScreen state="closed" /> },
  S18f: { view: <SystemScreen state="error" />, footer: false },
  S18g: { view: <SystemScreen state="loading" standalone />, question: 3 },
  S18h: { view: <SystemScreen state="notFound" /> },
} satisfies Record<string, Preview>;

type Screen = keyof typeof previews;

function isScreen(value: string | null): value is Screen {
  return value !== null && Object.hasOwn(previews, value);
}

function Gallery() {
  const studyText = useStudyText();
  const [screen, setScreen] = useState<Screen>(() => {
    const requested = new URLSearchParams(window.location.search).get('screen');
    return isScreen(requested) ? requested : 'S01';
  });
  const { view, question, time, footer = question === undefined }: Preview = previews[screen];
  return (
    <>
      <aside className="study-gallery" aria-label={studyText('study.gallery.title')}>
        <label>
          {studyText('study.gallery.screen')}
          <select value={screen} onChange={({ target }) => { if (isScreen(target.value)) setScreen(target.value); }}>
            {Object.keys(previews).map((id) => <option key={id}>{id}</option>)}
          </select>
        </label>
      </aside>
      <StudyLayout
        key={screen}
        footer={footer}
        progress={question === undefined ? undefined : <>{studyText('study.common.progress', { current: question, total: 6 })}{time && <small>{studyText('study.gallery.time')}</small>}</>}
        pause={question === undefined ? undefined : <Button size="sm" variant="secondary"><Pause aria-hidden />{studyText('study.common.pause')}</Button>}
        exit={question === undefined ? undefined : <ExitDialogScreen initialOpen={screen === 'S12'} />}
      >
        <div className="study-preview" data-screen={screen}>{view}</div>
      </StudyLayout>
    </>
  );
}

export const Route = createLazyRoute('/study/_gallery')({ component: Gallery });
