import { motion } from 'framer-motion';
import { Check } from 'lucide-react';

export type IngressStep = 1 | 2 | 3 | 4;

export function IngressStepIndicator({ step }: { step: IngressStep }) {
  const labels = ['Hub URL', 'Nginx', 'TLS', 'DNS'];
  return (
    <ol className="flex flex-wrap gap-2 mt-2" aria-label="wizard steps">
      {labels.map((l, i) => (
        <li
          key={l}
          className="flex items-center gap-1 text-xs"
          aria-current={i + 1 === step ? 'step' : undefined}
        >
          <motion.span
            animate={{ scale: i + 1 === step ? 1.04 : 1 }}
            transition={{ type: 'spring', stiffness: 260, damping: 20 }}
            whileHover={{ scale: 1.01 }}
            whileTap={{ scale: 0.99 }}
            className={`h-5 w-5 rounded-full flex items-center justify-center text-[10px] ${
              i + 1 <= step
                ? 'bg-primary text-primary-foreground'
                : 'bg-muted text-muted-foreground'
            }`}
          >
            {i + 1 < step ? <Check className="h-3 w-3" /> : i + 1}
          </motion.span>
          <span
            className={i + 1 === step ? 'font-medium text-foreground' : 'text-muted-foreground'}
          >
            {l}
          </span>
        </li>
      ))}
    </ol>
  );
}
