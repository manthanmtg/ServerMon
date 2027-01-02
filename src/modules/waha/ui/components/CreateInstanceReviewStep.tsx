'use client';

export interface CreateInstanceReviewStepProps {
  name: string;
  port: string;
  bindAll: boolean;
  image: string;
  submitError?: string;
  fieldErrors?: Record<string, string[]>;
}

export default function CreateInstanceReviewStep({
  name,
  port,
  bindAll,
  image,
  submitError,
  fieldErrors,
}: CreateInstanceReviewStepProps) {
  return (
    <div className="space-y-2 text-sm">
      {submitError && (
        <p role="alert" className="text-xs text-destructive">
          {submitError}
        </p>
      )}
      {fieldErrors &&
        Object.entries(fieldErrors).map(([field, messages]) => (
          <p key={field} role="alert" className="text-xs text-destructive">
            {field}: {messages.join(', ')}
          </p>
        ))}
      <div className="flex justify-between border-b border-border pb-2">
        <span className="text-muted-foreground">Mode</span>
        <span>Deploy new container</span>
      </div>
      <div className="flex justify-between border-b border-border pb-2">
        <span className="text-muted-foreground">Name</span>
        <span>{name}</span>
      </div>
      <div className="flex justify-between border-b border-border pb-2">
        <span className="text-muted-foreground">Host port</span>
        <span className="font-mono">{port}</span>
      </div>
      <div className="flex justify-between border-b border-border pb-2">
        <span className="text-muted-foreground">Bind address</span>
        <span className="font-mono">{bindAll ? '0.0.0.0' : '127.0.0.1'}</span>
      </div>
      <div className="flex justify-between">
        <span className="text-muted-foreground">Image</span>
        <span className="font-mono">{image}</span>
      </div>
    </div>
  );
}
