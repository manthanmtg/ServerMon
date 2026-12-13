import type { Module } from '@/types/module';
export const llmModule: Module = {
  id: 'llm',
  name: 'LLM',
  version: '1.0.0',
  description: 'Manage inference hosts, models and authenticated endpoints.',
  routes: [{ name: 'LLM', path: '/llm', component: 'LLMPage' }],
  widgets: [{ id: 'llm-overview', name: 'LLM', component: 'LLMWidget' }],
};
