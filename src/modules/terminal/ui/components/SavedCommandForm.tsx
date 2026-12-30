'use client';

import React from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';

export interface CommandForm {
  name: string;
  command: string;
  description: string;
  category: string;
}

export interface SavedCommandFormProps {
  form: CommandForm;
  isEditing: boolean;
  saving: boolean;
  onChange: (next: CommandForm) => void;
  onCancel: () => void;
  onSave: () => void;
}

export function SavedCommandForm({
  form,
  isEditing,
  saving,
  onChange,
  onCancel,
  onSave,
}: SavedCommandFormProps) {
  return (
    <div className="p-4 border-b border-border bg-secondary/20 animate-fade-in">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-medium text-foreground">
          {isEditing ? 'Edit Command' : 'New Command'}
        </h3>
        <button
          onClick={onCancel}
          className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      <div className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">Name</label>
            <input
              type="text"
              placeholder="e.g. Restart Nginx"
              value={form.name}
              onChange={(e) => onChange({ ...form, name: e.target.value })}
              className="w-full h-9 px-3 rounded-lg border border-input bg-background text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-2 focus:ring-ring/40"
              maxLength={100}
            />
          </div>
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">Category</label>
            <input
              type="text"
              placeholder="e.g. Nginx, Docker"
              value={form.category}
              onChange={(e) => onChange({ ...form, category: e.target.value })}
              className="w-full h-9 px-3 rounded-lg border border-input bg-background text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-2 focus:ring-ring/40"
              maxLength={50}
            />
          </div>
        </div>
        <div>
          <label className="text-xs text-muted-foreground mb-1 block">Command</label>
          <textarea
            placeholder="e.g. sudo systemctl restart nginx"
            value={form.command}
            onChange={(e) => onChange({ ...form, command: e.target.value })}
            className="w-full h-20 px-3 py-2 rounded-lg border border-input bg-background text-sm text-foreground font-mono placeholder:text-muted-foreground outline-none focus:ring-2 focus:ring-ring/40 resize-none"
            maxLength={2000}
          />
        </div>
        <div>
          <label className="text-xs text-muted-foreground mb-1 block">
            Description <span className="opacity-50">(optional)</span>
          </label>
          <input
            type="text"
            placeholder="Short description of what this does"
            value={form.description}
            onChange={(e) => onChange({ ...form, description: e.target.value })}
            className="w-full h-9 px-3 rounded-lg border border-input bg-background text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-2 focus:ring-ring/40"
            maxLength={500}
          />
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" size="sm" onClick={onCancel}>
            Cancel
          </Button>
          <Button size="sm" onClick={onSave} loading={saving}>
            {isEditing ? 'Update' : 'Save'}
          </Button>
        </div>
      </div>
    </div>
  );
}
