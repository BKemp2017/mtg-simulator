// Starts the app.
import '@fontsource-variable/archivo/wdth.css';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App.tsx';
import './ui/style.css';
import './ui/phone.css';

createRoot(document.getElementById('root')!).render(<App />);
