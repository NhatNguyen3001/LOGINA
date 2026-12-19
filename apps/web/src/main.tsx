if (import.meta.env.VITE_APP_MODE === 'study') void import('./study-main');
else void import('./education-main');
