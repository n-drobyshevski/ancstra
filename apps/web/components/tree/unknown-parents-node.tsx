'use client';

import { memo } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { useTranslations } from 'next-intl';

import { cn } from '@/lib/utils';

type UnknownParentsNodeType = Node<{
  familyId: string;
  siblingIds: string[];
  names: string[];
  /** Some of them have parents through another family. */
  someParentsKnown?: boolean;
  dimmed?: boolean;
  /** Set when the user may add parents; the canvas opens the menu on click. */
  editable?: boolean;
}, 'unknownParents'>;

/** Marker above siblings whose parents are unknown. The dashed outline says
 *  "missing", unlike a person card. */
function UnknownParentsNodeComponent({ data }: NodeProps<UnknownParentsNodeType>) {
  const t = useTranslations('tree.unknownParents');
  const text = t(data.someParentsKnown ? 'siblings' : 'label');
  const pill = 'block max-w-full truncate rounded-full border border-dashed border-muted-foreground bg-background px-2.5 text-[11px] leading-5 text-muted-foreground';
  return (
    <div className={cn('flex h-full w-full items-center justify-center', data.dimmed && 'opacity-30')}>
      {data.editable ? (
        <button
          type="button"
          aria-haspopup="menu"
          aria-label={t('addFor', { label: text, names: data.names.join(', ') })}
          className={cn(pill, 'nopan cursor-pointer transition-colors hover:border-primary hover:text-foreground focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring')}
        >
          {text}
        </button>
      ) : (
        <span className={pill}>{text}</span>
      )}
      <Handle type="source" position={Position.Bottom} isConnectable={false} className="!pointer-events-none !opacity-0" />
    </div>
  );
}

export const UnknownParentsNode = memo(UnknownParentsNodeComponent);
