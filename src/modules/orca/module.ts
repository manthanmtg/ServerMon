import type { Module } from '@/types/module';
export const orcaModule: Module = {
  id: 'orca',
  name: 'Orca',
  version: '1.0.0',
  description: 'Manage the local Orca service and open its paired workspace.',
  routes: [{ name: 'Orca', path: '/orca', component: 'OrcaPage' }],
  widgets: [{ id: 'orca-overview', name: 'Orca', component: 'OrcaWidget' }],
};
