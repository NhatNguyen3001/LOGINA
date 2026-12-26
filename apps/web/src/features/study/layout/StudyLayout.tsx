import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useStudyText } from '../i18n';
import { useStudyConflict } from '../api/provider';
import { StatusNote } from './components';

export function StudyLayout({ children, progress, pause, exit, footer = true }: {
  children: ReactNode;
  progress?: ReactNode;
  pause?: ReactNode;
  exit?: ReactNode;
  footer?: boolean;
}) {
  const studyText = useStudyText();
  const conflict = useStudyConflict();
  return (
    <div className="study-root">
      <header className="study-top" data-task={Boolean(progress)}>
        <div className="study-brand"><img src="/favicon.svg" alt="" /><span>{studyText('study.common.title')}</span></div>
        {progress && <div className="study-progress">{progress}</div>}
        {pause}
        {exit}
      </header>
      <main className="study-main">
        {conflict.visible && <StatusNote announce>{studyText('study.state.conflict')}</StatusNote>}
        {children}
      </main>
      {footer && (
        <footer className="study-footer">
          <Link to="/study/about">{studyText('study.common.about')}</Link>
          <Link to="/privacy">{studyText('study.common.privacy')}</Link>
        </footer>
      )}
    </div>
  );
}
