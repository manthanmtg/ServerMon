import { Module, ModuleContext } from '@/types/module';

export const wahaModule: Module = {
  id: 'waha-instances',
  name: 'WAHA Instances',
  version: '1.0.0',
  description:
    'Manage WAHA (WhatsApp HTTP API) Docker instances, WhatsApp sessions, and dashboards.',
  routes: [
    {
      path: '/waha',
      component: 'WahaPage',
      name: 'WAHA',
    },
  ],
  init: (ctx: ModuleContext) => {
    ctx.logger.info('Initializing WAHA instances module');
  },
  start: (ctx: ModuleContext) => {
    ctx.logger.info('WAHA instances module started');
  },
  stop: (ctx: ModuleContext) => {
    ctx.logger.info('WAHA instances module stopped');
  },
};
