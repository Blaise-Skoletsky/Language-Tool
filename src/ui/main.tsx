import '@fontsource-variable/gabarito';
import '@fontsource-variable/atkinson-hyperlegible-next';
import './style.css';
import { createRoot } from 'react-dom/client';
import { Safe } from './about.tsx';
import { App } from './app.tsx';

createRoot(document.getElementById('root')!).render(<Safe><App /></Safe>);
