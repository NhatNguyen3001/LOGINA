import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import './styles/app.css';
import './features/study/study.css';
import { studyI18n, studyI18nReady } from './features/study/i18n';
import { createStudyRouter } from './features/study/router';
import { createStudyAuth } from './features/study/api/auth';
import { StudyEntryProvider } from './features/study/api/guard';
import { createHttpStudyApi } from './features/study/api/http';
import { StudyApiProvider } from './features/study/api/provider';

await studyI18nReady;
const auth = createStudyAuth();
const useFake = import.meta.env.DEV && import.meta.env.VITE_STUDY_FAKE_API === 'true';
const api = import.meta.env.DEV && useFake
  ? (await import('./features/study/api/fake')).createFakeStudyApi(new URLSearchParams(location.search).get('scenario') ?? 'happy', localStorage)
  : createHttpStudyApi(auth.getToken);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nextProvider i18n={studyI18n}>
      <QueryClientProvider client={new QueryClient()}>
        <StudyApiProvider api={api} renewToken={useFake ? undefined : auth.renewToken}>
          <StudyEntryProvider><RouterProvider router={createStudyRouter()} /></StudyEntryProvider>
        </StudyApiProvider>
      </QueryClientProvider>
    </I18nextProvider>
  </StrictMode>,
);
