import { Module } from '@/types/module';

export const browserModule: Module = {
  id: 'browser',
  name: 'Browser',
  version: '1.0.0',
  description: 'Browse the web from the server using a temporary Chromium session.',
  routes: [{ path: '/browser', component: 'BrowserPage', name: 'Browser' }],
};
