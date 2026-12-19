import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import './styles/app.css';
import './features/study/study.css';
import { studyI18n, studyI18nReady } from './features/study/i18n';
import { createStudyRouter } from './features/study/router';

await studyI18nReady;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nextProvider i18n={studyI18n}>
      <QueryClientProvider client={new QueryClient()}>
        <RouterProvider router={createStudyRouter()} />
      </QueryClientProvider>
    </I18nextProvider>
  </StrictMode>,
);
